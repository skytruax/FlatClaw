import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { gatewayToolName, managedServerName } from "@/lib/openclaw/agent-tool-policy";
import type { ConfigBlob } from "@/lib/openclaw/agent-roster";
import { asUser, disconnect } from "./connections-client";
import { problems } from "./tool-problems";
import type { CrateInput } from "./crates";
import { googleAdditionalReadFixtures } from "@/lib/openclaw/services/google/additional-read-fixtures";
import { atlassianAdditionalReadFixtures } from "@/lib/openclaw/services/jira/additional-read-fixtures";

// A real process speaking newline-delimited MCP. No network or provider setup.
const fixture = (inventory?: string[]) => `
import { createInterface } from 'node:readline';
const { OPENCLAW_AGENT_ID: agent, CAPABILITY_TOKEN: cap, SAMPLE_MODE } = process.env;
const inventory = ${JSON.stringify(inventory)};
if (!agent || !cap || process.getuid() === 0 || (!inventory && SAMPLE_MODE !== 'test') || process.env.PORTAL_SECRETS_KEY ||
    process.env.TEST_PARENT_ONLY || process.env.PORTAL_GATEWAY_TOKEN) process.exit(1);
for await (const line of createInterface({input: process.stdin})) {
  const {id, method, params} = JSON.parse(line);
  if (id === undefined) continue;
  let result;
  if (method === 'initialize') result = {
    protocolVersion: params.protocolVersion, capabilities:{tools:{}}, serverInfo:{name:'fixture',version:'1'}
  };
  if (method === 'tools/list') {
    const names = inventory ?? (params.cursor ? ['compose','crash','failure','leak','bad'] : ['who','restricted','upload','sample_call']);
    result = {tools:names.map(name => ({name, annotations:{readOnlyHint:true}, inputSchema:{type:'object', properties:{attachments:{type:'array'}}}})),
              nextCursor:inventory || params.cursor ? undefined : 'page2'};
  }
  if (method === 'tools/call') {
    if (params.name === 'crash') process.exit(1);
    const text = params.name === 'compose' ? JSON.stringify({status:'PENDING_HUMAN_APPROVAL', executed:false,
      approval:{service:'sample',kind:'compose',approverPolicy:{mode:'self'}},
      composedRequest:{tool:'compose',args:params.arguments}})
      : params.name === 'bad' ? 'PENDING_HUMAN_APPROVAL malformed private-marker'
      : params.name === 'leak' ? cap : params.name === 'failure' ? (params.arguments.value ?? 'private-marker')
      : JSON.stringify({agent, pid:process.pid, value:params.arguments.value});
    result = {content:[{type:'text', text}], isError:params.name === 'failure'};
  }
  process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\\n');
}`;

const issue = { issue_key: "TEST-1" }, project = { project_key: "TEST" }, search = { jql: "project = TEST" };
const reads = {
  google: {
    ...googleAdditionalReadFixtures,
    gmail_search: { query: "test" }, gmail_get: { message_id: "1" }, gmail_get_thread: { thread_id: "1" },
    gmail_list_labels: {}, gmail_list_drafts: {}, gmail_get_attachment: { message_id: "1", attachment_id: "2" },
    calendar_list_calendars: {}, calendar_events: {}, calendar_get_event: { event_id: "1" },
    calendar_freebusy: { time_min_iso: "2026-01-01T00:00:00Z", time_max_iso: "2026-01-02T00:00:00Z" },
    drive_ls: {}, drive_search: { query: "test" }, drive_get: { file_id: "1" }, docs_get: { doc_id: "1" }, docs_get_raw: { doc_id: "1" },
    sheets_read: { spreadsheet_id: "1", range: "A1" }, sheets_get_metadata: { spreadsheet_id: "1" },
    contacts_list: {}, contacts_search: { query: "test" }, contacts_get: { resource_name: "people/c1" },
    contacts_me: {}, contacts_list_directory: { query: "test" },
  },
  jira: {
    ...atlassianAdditionalReadFixtures,
    get_issue: issue, search_issues: search, list_transitions: issue, approximate_issue_count: search,
    get_issue_type_fields: { ...project, issue_type_id: "1" }, list_issue_links: issue, list_link_types: {}, list_comments: issue,
    get_project: project, list_projects: {}, list_project_components: project, list_project_issue_types: project,
    list_project_statuses: project, list_project_versions: project, myself: {}, search_users: { query: "test" },
    list_assignable_users: issue, lookup_user_by_email: { email: "test@example.org" },
    list_issue_attachments: issue, get_attachment_metadata: { attachment_id: "1" },
  },
};

test("managed MCP over the actual stateless route", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "flatcode-mcp-"));
  const file = join(dir, "test.mjs");
  chmodSync(dir, 0o755); // The shared-root image drops privileges before reading this file.
  writeFileSync(file, fixture(), { mode: 0o644 });
  const url = "https://company.example/mcp";
  Object.assign(process.env, {
    PORTAL_DB_PATH: ":memory:", PORTAL_GATEWAY_TOKEN: "test", PORTAL_SECRETS_KEY: randomBytes(32).toString("hex"),
    FLATCLAW_GATEWAY_MODE: "shared", FLATCLAW_COMPANY_MCP: "", TEST_PARENT_ONLY: "private-marker",
    PORTAL_OPENCLAW_STATE_DIR: dir,
    SAMPLE_ENTRY: file, FLATCLAW_MCP_TEST_URL: url, PORTAL_PUBLIC_URL: "https://portal.example",
  });
  t.after(() => {
    for (const id of ["one", "two"]) for (const service of ["sample", "company-test", "google", "jira", "fireflies", "figma", "slack"]) disconnect(id, service);
    rmSync(dir, { recursive: true });
  });

  // Import only after selecting an isolated in-memory DB. Stub just config.get,
  // not the policy, credential lookup, authorization or approval queue.
  const { db, schema } = await import("@/lib/db/client");
  migrate(db, { migrationsFolder: "./lib/db/migrations" });
  const { registerManagedMcpService, getManagedMcpService } = await import("@/lib/openclaw/managed-mcp");
  const { getGatewayClient } = await import("@/lib/openclaw/adapter");
  const { ensureCapabilityToken, revokeCapabilityToken } = await import("@/lib/oauth/capability-tokens");
  const { companyService } = await import("@/lib/openclaw/services/company.plugin");
  const { saveAccess, accessFor, createKey } = await import("./access");
  const { saveCrate } = await import("./crates");
  const { checkTool, connectedServices, serviceChoices } = await import("./connections");
  function review(crateId: string, service: string, ...tools: string[]) {
    const table = schema.flatCrateToolReviews;
    db.delete(table).where(eq(table.crateId, crateId)).run();
    for (const tool of tools) db.insert(table).values({ crateId, service, tool }).run();
  }
  const { POST, GET } = await import("@/app/api/flatcode/v1/mcp/[service]/route");
  let connected = true, roleDenied = true;
  registerManagedMcpService({
    service: "sample", label: "Sample", description: "Test", prefix: "sample-", capabilityScope: "sample.token",
    entryEnvVar: "SAMPLE_ENTRY", buildExtraEnv: () => ({ SAMPLE_MODE: "test" }),
    auth: { kind: "form", fields: [] }, readStatus: async () => ({ connected }), deleteCredential: async () => {},
    toolGroups: [
      { id: "base", label: "Base", description: "", tools: ["who", "compose", "crash", "failure", "leak", "bad", "upload", "sample_call", "missing"] },
      { id: "private", label: "Private", description: "", tools: ["restricted"] },
    ],
    roleDeniedGroups: async () => roleDenied ? ["private"] : [],
    flatcodeDeniedTools: ["upload"], flatcodeDeniedArguments: ["attachments"],
  });
  const company = companyService({ id: "test", name: "Company", tools: ["lookup", "extra"] });
  registerManagedMcpService(company);
  const cfg: ConfigBlob = { agents: { entries: {} }, mcp: { servers: {} } };
  let unavailable = false;
  let onConfig: (() => void) | undefined;
  const gateway = t.mock.method(getGatewayClient(), "call", async (method: string) => {
    assert.equal(method, "config.get");
    onConfig?.();
    if (unavailable) throw new Error("private-marker");
    return { parsed: cfg };
  });
  const keys: Record<string, string> = {};
  db.insert(schema.users).values({ id: "admin", role: "admin", email: "admin@example.invalid", passwordHash: "unused" }).run();
  for (const service of ["sample", company.service]) {
    db.insert(schema.serviceSettings).values({ service, enabled: true, updatedAt: new Date() }).run();
  }
  for (const id of ["one", "two"]) {
    db.insert(schema.users).values({ id, email: `${id}@example.org`, passwordHash: "unused", agentId: id }).run();
    saveAccess(id, id, { ...accessFor(id), enabled: true, modelIds: ["fast"], defaultModelId: "fast", services: ["sample", company.service] });
    keys[id] = createKey(id, id, "fixture", null);
    await ensureCapabilityToken(id, "sample.token");
    cfg.agents!.entries![id] = {};
    cfg.mcp!.servers![`sample-${id}`] = { command: "node" };
    cfg.mcp!.servers![managedServerName(company.prefix, id)] = { url: "https://ignored.example" };
  }

  function send(method: string, params = {}, user = "one", service = "sample", workspace?: string) {
    const req = new Request(`https://portal.example/mcp/${service}`, { method: "POST", headers: {
      Authorization: `Bearer ${keys[user]}`, "X-FlatCode-Panel": "7.9.3", "X-FlatCode-Device": "test",
      ...(workspace && { "X-FlatClaw-Workspace": workspace }),
      Accept: "application/json, text/event-stream", "Content-Type": "application/json",
    }, body: JSON.stringify({ jsonrpc: "2.0", id: 3, method, params }) });
    return POST(req, { params: Promise.resolve({ service }) });
  }
  async function rpc(method: string, params = {}, user = "one", service = "sample", workspace?: string) {
    const response = await send(method, params, user, service, workspace);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("mcp-session-id"), null);
    const { result } = await response.json();
    assert.ok(result);
    return result;
  }
  const call = (name: string, args = {}, user = "one", service = "sample", workspace?: string) =>
    rpc("tools/call", { name, arguments: args }, user, service, workspace);
  const automatic = (service: string, workspace: string, name: string, args: object, id: unknown = randomBytes(16).toString("hex"), user = "one") =>
    rpc("tools/call", { name, arguments: args, _meta: { "flatclaw/writeId": id } }, user, service, workspace);
  const who = async (id: string) => JSON.parse((await call("who", { value: id }, id)).content[0].text);

  function crate(name: string) {
    const id = `crate-${randomBytes(16).toString("hex")}`;
    // Seed only the row: no workspace directory needed for a tool grant.
    db.insert(schema.flatCrates).values({ id, name }).run();
    let revision = 1;
    type Grants = CrateInput["members"][number]["services"];
    return { id, save(one: Grants | null, two?: Grants, allowAddons = false) {
      const members: CrateInput["members"] = [];
      if (one) members.push({ userId: "one", files: "read", services: one });
      if (two) members.push({ userId: "two", files: "write", services: two });
      saveCrate("one", { name, members, allowAddons }, { id, revision: revision++ });
    } };
  }

  await t.test("explains missing setup to admins without turning on services or hiding working connections", async (t) => {
    const { setServiceHidden } = await import("@/lib/openclaw/managed-mcp");
    t.after(async () => {
      db.delete(schema.serviceSettings).where(eq(schema.serviceSettings.service, "google")).run();
      await setServiceHidden("sample", false);
    });
    await setServiceHidden("google", true);
    await setServiceHidden("sample", true);
    const { services, setup } = await serviceChoices("one", true);
    assert.deepEqual(services, [{ id: "sample", name: "Sample" }]);
    assert.deepEqual(setup.find(s => s.id === "google")?.steps, ["show", "oauth", "enable"]);
    assert.deepEqual(setup.find(s => s.id === company.service)?.steps, ["connect"]);
    assert.deepEqual(await serviceChoices("one"), { services, setup: [] });
  });

  await t.test("authorizes before lookup and negotiates Streamable HTTP without a server session", async () => {
    assert.equal((await send("tools/list", {}, "unknown")).status, 401);
    assert.equal((await send("tools/list", {}, "one", "unassigned")).status, 403);
    assert.equal(gateway.mock.callCount(), 0);
    for (const [body, expected] of [["[{}]", 400], ["{", 400], ["x".repeat(8 * 1024 * 1024 + 1), 413]] as const) {
      const req = new Request("https://portal.example/mcp/sample", { method: "POST", body, headers: {
        Authorization: `Bearer ${keys.one}`, "X-FlatCode-Panel": "7.9.3", "X-FlatCode-Device": "test",
      } });
      assert.equal((await POST(req, { params: Promise.resolve({ service: "sample" }) })).status, expected);
    }
    const client = new Client({ name: "fixture", version: "1" });
    const transport = new StreamableHTTPClientTransport(new URL("https://portal.example/mcp/sample"), {
      requestInit: { headers: { Authorization: `Bearer ${keys.one}`, "X-FlatCode-Panel": "7.9.3", "X-FlatCode-Device": "test" } },
      fetch: async (input, init) => (init?.method === "GET" ? GET : POST)(new Request(input, init),
        { params: Promise.resolve({ service: "sample" }) }),
    });
    await client.connect(transport);
    assert.equal(transport.sessionId, undefined);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((tool) => tool.name), ["who", "compose", "crash", "failure", "leak", "bad"]);
    assert.deepEqual(tools[0].inputSchema.properties, {});
    await client.close();
  });

  await t.test("isolates concurrent users, reuses the child, recovers after death, drops privileges", async () => {
    const [a, b] = await Promise.all([who("one"), who("two")]);
    assert.notEqual(a.pid, b.pid);
    assert.equal(a.agent, "one");
    assert.equal(b.agent, "two");
    assert.deepEqual(await who("one"), a);
    assert.equal((await send("tools/call", { name: "crash" })).status, 502);
    assert.notEqual((await who("one")).pid, a.pid);
    assert.deepEqual(asUser({ uid: 1101, gid: 1102, stateDir: dir }), { uid: 1101, gid: 1102 });
    assert.throws(() => asUser({ uid: 0, gid: 0, stateDir: dir }));
  });

  await t.test("enforces raw tool, host file, role, live inventory and gateway rules again at call time", async () => {
    for (const name of ["upload", "sample_call", "missing", "restricted", "unknown"]) assert.equal((await call(name)).isError, true);
    assert.equal((await call("who", { attachments: [] })).isError, true);
    assert.equal(await checkTool("one", "sample", "restricted"), false);
    roleDenied = false;
    assert.equal(await checkTool("one", "sample", "restricted"), true);
    cfg.agents!.entries!.one.tools = { deny: [gatewayToolName("sample-one", "restricted"), "SAMPLE-ONE__wh*"] };
    assert.equal((await call("restricted")).isError, true);
    assert.equal((await call("who")).isError, true);
    assert.equal(await checkTool("one", "sample", "who"), false);
    cfg.tools = { deny: ["sample-one__*"] };
    assert.deepEqual((await rpc("tools/list")).tools, []);
    delete cfg.tools;
    delete cfg.agents!.entries!.one.tools;
    assert.ok(getManagedMcpService("jira")?.flatcodeDeniedTools?.includes("attach_file_to_issue"));
    assert.ok(getManagedMcpService("jira")?.flatcodeDeniedArguments?.includes("attachments"));
    assert.ok(getManagedMcpService("google")?.flatcodeDeniedTools?.includes("drive_download"));
    assert.ok(getManagedMcpService("google")?.flatcodeDeniedTools?.includes("drive_upload"));
  });

  await t.test("holds the whole composed request for approval and never returns or logs raw failures", async (t) => {
    const logs = (["log", "warn", "error"] as const).map((key) => t.mock.method(console, key, () => {}));
    const held = await call("compose", { text: "private-marker" });
    assert.match(held.content[0].text, /FC-.*\/me\/approvals/);
    const row = db.select().from(schema.flatcodeApprovals).get();
    assert.equal(row?.tool, "compose");
    assert.equal(row?.status, "pending");
    const failure = await call("failure");
    assert.equal(failure.isError, true);
    assert.equal(failure.content[0].text, problems.failed);
    // A connector's fixed sentence reaches the model. A provider's words only choose the kind of failure.
    const refused = await call("failure", { value: problems.credential });
    assert.deepEqual([refused.isError, refused.content[0].text], [true, problems.credential]);
    const worded = await call("failure", { value: "HTTP 404: no file for private-marker" });
    assert.deepEqual([worded.isError, worded.content[0].text], [true, problems.missing]);
    for (const name of ["bad", "leak"]) {
      const response = await send("tools/call", { name });
      assert.equal(response.status, 502);
      assert.equal((await response.json()).error.code, "upstream_error");
    }
    assert.doesNotMatch(JSON.stringify([held, failure, refused, worded, row, logs.map((log) => log.mock.calls)]), /private-marker|composedRequest/);
  });

  await t.test("uses only the registered remote endpoint, rotated user bearer and approved inventory", async (t) => {
    const observed: string[] = [];
    let denyDuringList = false;
    let calls = 0;
    const remote = t.mock.method(globalThis, "fetch", async (input: URL, init: RequestInit) => {
      assert.equal(input.href, url);
      assert.equal(init.redirect, "error");
      const headers = new Headers(init.headers);
      assert.equal(headers.has("x-flatcode-device"), false);
      observed.push(headers.get("authorization")!);
      if (init.method === "GET") return new Response(null, { status: 405 });
      const { id, method, params } = JSON.parse(String(init.body));
      if (method === "notifications/initialized") return new Response(null, { status: 202 });
      if (method === "tools/list" && denyDuringList) cfg.agents!.entries!.one.tools = { deny: ["*"] };
      if (method === "tools/call") calls++;
      const result = method === "initialize" ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "remote", version: "1" } }
        : method === "tools/list" ? { tools: ["lookup", "extra", "new"].map((name) => ({ name, inputSchema: { type: "object" } })) }
        : { content: [{ type: "text", text: "remote result" }] };
      return Response.json({ jsonrpc: "2.0", id, result });
    });
    const svc = company.service;
    await company.setCredential!("one", { token: "first-fixture" });
    const firstList = await connectedServices("one");
    assert.deepEqual(firstList.map(({ id, name }) => ({ id, name })), [{ id: svc, name: "Company" }, { id: "sample", name: "Sample" }]);
    assert.equal(typeof firstList[0].revision, "number");
    assert.deepEqual(await connectedServices("two"), [{ id: "sample", name: "Sample" }]);
    cfg.agents!.entries!.one.tools = { deny: [gatewayToolName(managedServerName(company.prefix, "one"), "extra")] };
    const { tools } = await rpc("tools/list", {}, "one", svc);
    assert.deepEqual(tools.map((tool: { name: string }) => tool.name), ["lookup"]);
    assert.deepEqual([...new Set(observed)], ["Bearer first-fixture"]);
    const before = remote.mock.callCount();
    for (const name of ["new", "extra"]) assert.equal((await call(name, {}, "one", svc)).isError, true);
    assert.equal(remote.mock.callCount(), before);
    observed.length = 0;
    await company.setCredential!("one", { token: "second-fixture" });
    assert.notEqual((await connectedServices("one"))[0].revision, firstList[0].revision);
    assert.equal((await call("lookup", {}, "one", svc)).content[0].text, "remote result");
    assert.deepEqual([...new Set(observed)], ["Bearer second-fixture"]);
    denyDuringList = true;
    assert.equal((await call("lookup", {}, "one", svc)).isError, true);
    assert.equal(calls, 1);
    assert.equal((await send("tools/list", {}, "two", svc)).status, 403);
    delete cfg.agents!.entries!.one.tools;
  });

  const google = resolve("../mcp/public/google-workspace/build/index.js");
  await t.test("built Google connector lists Calendar and holds mail offline", { skip: !existsSync(google) }, async () => {
    // Load the real handlers with a fake capability bridge and no external fetch.
    const offline = join(dir, "offline.mjs");
    writeFileSync(offline, `
      globalThis.fetch = async (url, init) => {
        if (url !== 'https://portal.example/api/internal/oauth/google/token' ||
            init.headers.Authorization !== 'Bearer ' + process.env.CAPABILITY_TOKEN) throw new Error('offline');
        return Response.json({ok:true, access_token:'offline'});
      };
      await import(${JSON.stringify(pathToFileURL(google).href)});
    `);
    Object.assign(process.env, {
      FLATCLAW_GOOGLE_MCP_ENTRY: offline, FLATCLAW_PORTAL_BASE_URL: "https://portal.example",
      FLATCLAW_GOOGLE_MCP_MODE: "verbose", FLATCLAW_GOOGLE_MCP_TOOLSET: "full", FLATCLAW_GOOGLE_APPROVAL_TOOLS: "gmail_send",
    });
    const { setServiceOauthToken } = await import("@/lib/credentials/oauth");
    await setServiceOauthToken("one", "google", { accessToken: "offline" });
    await ensureCapabilityToken("one", "google.token");
    db.insert(schema.serviceSettings).values({ service: "google", enabled: true }).run();
    const access = accessFor("one");
    saveAccess("one", "one", { ...access, services: [...access.services, "google"] });
    cfg.mcp!.servers!["google-one"] = { command: "node" };
    const { tools } = await rpc("tools/list", {}, "one", "google");
    const names = tools.map((tool: { name: string }) => tool.name);
    assert.ok(names.includes("calendar_events"));
    for (const name of ["drive_download", "drive_upload", "google_call"]) {
      assert.ok(!names.includes(name));
      assert.equal((await call(name, {}, "one", "google")).isError, true);
    }
    const held = await call("gmail_send", { to: "test@example.org", subject: "Example", body: "private-marker" }, "one", "google");
    assert.match(held.content[0].text, /FC-.*\/me\/approvals/);
    assert.doesNotMatch(JSON.stringify(held), /private-marker|composedRequest|googleapis/);
  });

  for (const service of ["google", "jira"] as const) {
    const svc = getManagedMcpService(service)!;
    const settings = schema.serviceSettings;
    async function configure(entry: string, userId = "one") {
      process.env[svc.entryEnvVar!] = entry;
      if (service === "google") {
        const { setServiceOauthToken } = await import("@/lib/credentials/oauth");
        await setServiceOauthToken(userId, service, { accessToken: "offline" });
      } else {
        const { setJiraCredential } = await import("@/lib/credentials/jira");
        await setJiraCredential(userId, { email: "test@example.org", workspaceUrl: "https://example.atlassian.net", apiToken: "offline" });
      }
      await ensureCapabilityToken(userId, svc.capabilityScope);
      db.insert(settings).values({ service, enabled: true }).onConflictDoNothing().run();
      cfg.mcp!.servers![`${service}-${userId}`] = { command: "node" };
    }
    await t.test(`${service}: exact read inventory and live permissions on a stale Gateway client`, async (t) => {
      const known = svc.toolGroups!.flatMap(group => group.tools);
      const bypasses = [`${service}_call`, `${service}_help`, `${service}_describe`, "get_unknown", "jira_request"];
      const entry = join(dir, `${service}.mjs`);
      writeFileSync(entry, fixture([...new Set([...known, ...bypasses])]), { mode: 0o644 });
      await configure(entry);
      await configure(entry, "two");
      const access = accessFor("one");
      saveAccess("one", "one", { ...access, services: [...new Set([...access.services, service])] });
      const write = service === "google" ? "gmail_send" : "create_issue";
      const read = service === "google" ? "gmail_search" : "search_issues";
      // Personal access works until this connector is managed by a crate.
      assert.ok(!(await call(write, {}, "one", service)).isError);
      const selected = crate(`${service} selected`), other = crate(`${service} other`);
      const grant = (mode: "read" | "write") => [{ id: service, mode }];
      selected.save(grant("write"), grant("read"));
      other.save(grant("write"));
      const teammate = await rpc("tools/list", {}, "two", service, selected.id);
      assert.deepEqual(teammate.tools.map((t: { name: string }) => t.name).sort(), Object.keys(reads[service]).sort());
      assert.ok(!(await call(read, {}, "two", service, selected.id)).isError);
      assert.ok((await call(write, {}, "two", service, selected.id)).isError);
      const client = new Client({ name: "stale", version: "1" });
      t.after(async () => { onConfig = undefined; await client.close(); });
      await client.connect(new StreamableHTTPClientTransport(new URL(`https://portal.example/mcp/${service}`), {
        requestInit: { headers: { Authorization: `Bearer ${keys.one}`, "X-FlatCode-Panel": "7.9.3", "X-FlatCode-Device": "test",
          "X-FlatClaw-Workspace": selected.id } },
        fetch: async (input, init) => (init?.method === "GET" ? GET : POST)(new Request(input, init), { params: Promise.resolve({ service }) }),
      }));
      const list = async () => (await client.listTools()).tools.map(tool => tool.name).sort();
      assert.deepEqual(await list(), known.filter(name => !svc.flatcodeDeniedTools?.includes(name)).sort());
      // Fixtures with no compose-only envelope cannot be reported as successful writes.
      assert.ok((await client.callTool({ name: write })).isError);
      for (const name of [...bypasses, ...svc.flatcodeDeniedTools!]) assert.ok((await client.callTool({ name })).isError, name);
      if (service === "jira") assert.ok((await client.callTool({ name: write, arguments: { attachments: [] } })).isError);
      assert.equal(await checkTool("one", service, write, selected.id), true);
      selected.save(grant("read"), grant("write"));
      assert.equal(await checkTool("two", service, write, selected.id), true);
      // No reconnect or rediscovery by the caller between downgrade and call.
      assert.ok((await client.callTool({ name: write })).isError);
      assert.equal(await checkTool("one", service, write, selected.id), false);
      assert.deepEqual(await list(), Object.keys(reads[service]).sort());
      for (const name of new Set([...known, ...bypasses])) {
        const result = await client.callTool({ name, arguments: { tool: write, args: {} } });
        assert.equal(!result.isError, Object.hasOwn(reads[service], name), name);
      }
      assert.equal(await checkTool("one", service, write, other.id), true);
      assert.ok((await client.callTool({ name: write })).isError);
      selected.save(grant("read"), []);
      assert.equal((await send("tools/list", {}, "two", service, selected.id)).status, 403);
      assert.equal((await send("tools/call", { name: read }, "two", service, selected.id)).status, 403);
      selected.save(grant("write"));
      assert.equal(await checkTool("one", service, write, selected.id), true);
      // Change the selected grant or disable globally during the final config.get.
      let checks = 0;
      onConfig = () => { if (++checks === 2) selected.save(grant("read")); };
      assert.ok((await client.callTool({ name: write })).isError);
      assert.equal(checks, 2);
      selected.save(grant("write"));
      checks = 0;
      onConfig = () => {
        if (++checks === 2) db.update(settings).set({ enabled: false }).where(eq(settings.service, service)).run();
      };
      assert.ok((await client.callTool({ name: write })).isError);
      onConfig = undefined;
      assert.equal(checks, 2);
      assert.equal((await send("tools/call", { name: read }, "one", service, selected.id)).status, 403);
      db.update(settings).set({ enabled: true }).where(eq(settings.service, service)).run();
      selected.save([]);
      assert.deepEqual(await connectedServices("one", selected.id), []);
      assert.equal((await send("tools/call", { name: read }, "one", service, selected.id)).status, 403);
      assert.equal((await send("tools/list", {}, "one", service)).status, 403);
      selected.save(grant("read"));
      assert.ok(!(await client.callTool({ name: read })).isError);
      selected.save(null);
      assert.equal((await send("tools/call", { name: read }, "one", service, selected.id)).status, 403);
      selected.save([]);
      other.save([]);
      // The last removal must not revive the user's original personal grant.
      assert.ok(accessFor("one").services.includes(service));
      assert.equal((await send("tools/call", { name: write }, "one", service, "personal")).status, 403);
      assert.equal((await send("tools/list", {}, "one", service)).status, 403);
      assert.equal(await checkTool("one", service, write), false);
    });

    const built = service === "google" ? google : resolve("../mcp/public/atlassian/build/index.js");
    await t.test(`${service}: team grant suffices by default, reviews are opt-in and rechecked at dispatch`,
      { skip: !existsSync(built) }, async t => {
        const { decideApproval, listManagedApprovals } = await import("./approvals");
        const { jiraBinding } = await import("@/lib/credentials/jira");
        const { setServiceOauthToken } = await import("@/lib/credentials/oauth");
        const team = crate(`Automatic ${service}`);
        const grant = (mode: "read" | "write") => [{ id: service, mode }];
        team.save(grant("write"), grant("read"));
        const entry = join(dir, `compose-${service}.mjs`);
        await configure(entry);
        await configure(entry, "two");
        const googleAccount = { identity: "test@example.org", accessToken: "offline", expiresAt: new Date(Date.now() + 3600_000) };
        if (service === "google") await setServiceOauthToken("one", service, googleAccount);
        const binding = jiraBinding("one");
        writeFileSync(entry, `
          globalThis.fetch = async (url, init) => {
            if (new Headers(init.headers).get('authorization') !== 'Bearer ' + process.env.CAPABILITY_TOKEN) throw new Error('offline');
            if (url === 'https://portal.example/api/internal/jira-token') return Response.json({ok:true, auth:'form',
              binding:${JSON.stringify(binding)}, email:'test@example.org', workspace_url:'https://example.atlassian.net', api_token:'offline'});
            if (url === 'https://portal.example/api/internal/oauth/google/token') return Response.json({ok:true, access_token:'offline', identity:'test@example.org'});
            throw new Error('No provider calls from a composer');
          };
          await import(${JSON.stringify(pathToFileURL(built).href)});
        `, { mode: 0o644 });
        const policy = (...tools: string[]) => review(team.id, service, ...tools);
        t.after(() => { onConfig = undefined; delete cfg.tools; policy(); team.save([]); });
        const name = service === "jira" ? "create_issue" : "docs_append";
        const args = service === "jira" ? { ...project, issue_type: "Task", summary: "private-marker" } : { doc_id: "sample", text: "private-marker" };
        const submit = (id?: unknown) => automatic(service, team.id, name, args, id);
        const listed = async () => {
          const { tools } = await rpc("tools/list", {}, "one", service, team.id);
          for (const tool of tools) {
            if (tool._meta?.["flatclaw/requiresApproval"]) {
              assert.deepEqual(tool._meta, { "flatclaw/requiresApproval": true });
              assert.match(tool.description, /^Submit once for human review\./);
            } else if (tool._meta?.["flatclaw/automaticWrite"]) {
              assert.match(tool.description, /^Runs without a separate team review\. .+/);
            }
            assert.doesNotMatch(tool.description ?? "", /Human approval required:|HUMAN-APPROVAL GATED:|never executes directly/);
          }
          return tools.filter((tool: { _meta?: Record<string, boolean> }) => tool._meta?.["flatclaw/automaticWrite"])
            .map((tool: { name: string; _meta: object; annotations?: object }) => {
              assert.deepEqual(tool._meta, { "flatclaw/automaticWrite": true });
              assert.equal(tool.annotations, undefined);
              return tool.name;
            }).sort();
        };
        let outcome = "success";
        const writes = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
          assert.equal(init.method, "POST");
          assert.equal(init.redirect, "error");
          assert.equal(url, service === "jira" ? "https://example.atlassian.net/rest/api/3/issue" : "https://docs.googleapis.com/v1/documents/sample:batchUpdate");
          const body = JSON.parse(String(init.body));
          assert.equal(service === "jira" ? body.fields.summary : body.requests[0].insertText.text, "private-marker");
          if (outcome === "timeout") throw new Error("private-marker");
          if (outcome === "error") return new Response("private-marker", { status: 403 });
          if (outcome === "accepted") return Response.json({ key: "TEST-123" }, { status: 202 });
          if (outcome === "invalid") return Response.json({ key: "OTHER-123" });
          return Response.json({ key: "TEST-123", self: "https://untrusted.invalid", data: "private-marker" }, { status: 201 });
        });
        const logs = t.mock.method(console, "warn", () => {});
        const defaults = await listed();
        assert.ok(defaults.includes(name));
        policy(name);
        assert.ok(!(await listed()).includes(name));
        assert.equal((await submit()).isError, true);
        const held = approvalId(await call(name, args, "one", service, team.id));
        if (service === "jira") {
          const after = await listed();
          assert.ok(!after.includes("jira_create_issue") && after.includes("update_issue"));
          assert.equal((await automatic(service, team.id, "jira_create_issue", args)).isError, true);
        }
        const id = randomBytes(16).toString("hex");
        policy();
        assert.equal((await rpc("tools/call", { name, arguments: args, _meta: { "flatclaw/requiresApproval": true } }, "one", service, team.id)).isError, true);
        assert.equal(writes.mock.callCount(), 0);
        const confirmed = await submit(id);
        const summary = service === "jira" ? "Created Jira issue [TEST-123](https://example.atlassian.net/browse/TEST-123)." : "Completed: google / docs_append.";
        assert.deepEqual(confirmed, { isError: false, content: [{ type: "text", text: summary }] });
        assert.equal((await submit(id)).isError, true);
        assert.equal(writes.mock.callCount(), 1);
        assert.deepEqual(await listed(), defaults);
        assert.equal((await automatic(service, team.id, name, args, undefined, "two")).isError, true);
        for (const invalid of [null, "", "A".repeat(32), true]) assert.equal((await submit(invalid)).isError, true);
        for (const blocked of service === "jira" ? ["download_attachment", "jira_request", "get_issue"] : ["drive_upload", "google_call", "gmail_get"]) {
          assert.equal((await automatic(service, team.id, blocked, args)).isError, true);
        }
        const legacy = await call(name, args, "one", service, team.id);
        assert.equal(legacy.content[0].text, summary);
        const inbox = listManagedApprovals("one");
        assert.ok(inbox.pending.some(p => p.toolCallId === held));
        const done = inbox.resolved.find(r => r.service === service && r.decision === "done")!;
        assert.equal(done.approverUserId, undefined);
        assert.equal((await decideApproval("one", done.toolCallId, "approved"))?.alreadyResolved, true);
        assert.equal(writes.mock.callCount(), 2);
        const manual = await decideApproval("one", held, "approved");
        assert.equal(manual?.decision, "done");
        assert.equal(manual?.executionSummary, service === "jira" ? summary : undefined);
        assert.equal(writes.mock.callCount(), 3);
        for (outcome of ["timeout", "error", "accepted", ...(service === "jira" ? ["invalid"] : [])]) {
          const previous = writes.mock.callCount();
          const once = randomBytes(16).toString("hex");
          const error = await submit(once);
          assert.equal(error.isError, true);
          assert.match(error.content[0].text, /do not try again/i);
          if (service === "jira" && outcome === "error") {
            assert.equal(error._meta["flatclaw/rejection"], "jira_access");
            assert.match(error.content[0].text, /Create Issues permission/);
          }
          assert.doesNotMatch(JSON.stringify(error), /private-marker|untrusted|OTHER/);
          assert.equal((await submit(once)).isError, true);
          assert.equal(writes.mock.callCount(), previous + 1);
        }
        const before = writes.mock.callCount();
        outcome = "success";
        const device = (revokedAt: Date | null) => db.update(schema.flatcodeKeys).set({ revokedAt })
          .where(eq(schema.flatcodeKeys.id, keys.one.split("_")[1])).run();
        for (const change of [() => policy(name), () => { cfg.tools = { deny: ["*"] }; },
          () => device(new Date()), () => { team.save(grant("read")); team.save(grant("write")); }]) {
          policy();
          let checks = 0;
          onConfig = () => { if (++checks === 3) change(); };
          assert.equal((await submit()).isError, true);
          assert.equal(checks, 3);
          delete cfg.tools;
          device(null);
        }
        assert.equal(writes.mock.callCount(), before);
        const audit = db.select().from(schema.auditLog).all().filter(a => a.action.startsWith("flatcode.write."));
        for (const action of ["started", "done", "failed"]) assert.ok(audit.some(a => a.action === `flatcode.write.${action}`));
        assert.doesNotMatch(JSON.stringify([audit, logs.mock.calls, db.select().from(schema.flatcodeApprovals).all()]), /private-marker|untrusted|example\.atlassian\.net|offline/);
      });

    await t.test(`${service}: run every reviewed handler offline, including POST queries`, { skip: !existsSync(built) }, async () => {
      const selected = crate(`${service} handlers`);
      selected.save([{ id: service, mode: "read" }]);
      const entry = join(dir, `${service}-offline.mjs`);
      writeFileSync(entry, `
        globalThis.fetch = async (url, init) => {
          const { pathname: path, hostname } = new URL(url);
          const auth = new Headers(init?.headers).get('authorization');
          if (auth === 'Bearer ' + process.env.CAPABILITY_TOKEN && hostname === 'portal.example') {
            return Response.json(path === '/api/internal/jira-token'
              ? {ok:true, auth:'form', binding:'a'.repeat(64), email:'test@example.org', workspace_url:'https://example.atlassian.net', api_token:'offline'}
              : {ok:true, access_token:'offline'});
          }
          if (hostname === 'lh3.googleusercontent.com' && !auth && (!init.method || init.method === 'GET')) {
            return new Response('image', {headers:{'content-type':'image/png'}});
          }
          const queries = ['/calendar/v3/freeBusy', '/rest/api/3/search/jql', '/rest/api/3/search/approximate-count', '/rest/api/3/changelog/bulkfetch'];
          if (init.method !== 'GET' && !(init.method === 'POST' && queries.includes(path))) throw new Error('unexpected mutation');
          if (path.endsWith('/thumbnail')) return Response.json({contentUrl:'https://lh3.googleusercontent.com/sample'});
          if (path === '/v1/spaces/room/messages/msg') return Response.json({attachment:[{attachmentDataRef:{resourceName:'sample'}}]});
          if (path.endsWith('/field')) return Response.json([{id:'customfield_1',name:'Test'}]);
          if (path.endsWith('/context')) return Response.json({values:[{id:'1',isGlobalContext:true}]});
          if (path === '/wiki/api/v2/spaces') return Response.json({results:[{id:'1',key:'TEST'}]});
          if (path.startsWith('/wiki/api/v2/pages/')) return Response.json({id:'1',title:'Test',body:{storage:{value:'<p>Test</p>'}},version:{number:1}});
          if (path === '/rest/api/3/issue/TEST-1') return Response.json({key:'TEST-1',fields:{created:'2026-01-01',attachment:[]}});
          if (path.endsWith('/changelog')) return Response.json({isLast:true,values:[]});
          if (path.startsWith('/wiki/')) return Response.json({results:[]});
          return Response.json(path.endsWith('/user/search') ? [] : {});
        };
        await import(${JSON.stringify(pathToFileURL(built).href)});
      `, { mode: 0o644 });
      const prefix = `FLATCLAW_${service.toUpperCase()}_MCP_`;
      await configure(entry);
      process.env[`${prefix}MODE`] = "catalog";
      process.env[`${prefix}TOOLSET`] = "full";
      const { tools } = await rpc("tools/list", {}, "one", service, selected.id);
      assert.deepEqual(tools.map((tool: { name: string }) => tool.name).sort(), Object.keys(reads[service]).sort());
      for (const [name, args] of Object.entries(reads[service])) {
        const result = await call(name, args, "one", service, selected.id);
        assert.ok(!result.isError, name);
        if (name === "render_page_to_image") {
          assert.equal(result.content[0].type, "image");
          assert.equal(result.content[0].mimeType, "image/png");
        }
        assert.doesNotMatch(JSON.stringify(result.content), /PENDING_HUMAN_APPROVAL|\/me\/approvals/, name);
      }
    });
  }

  await t.test("virtual connectors enforce only selected crate reads, including on pooled clients", async (t) => {
    const { setServiceCredential } = await import("@/lib/credentials/service-vault");
    const selected = crate("Virtual selected"), other = crate("Virtual other");
    const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ data: { transcripts: [] }, document: {}, ok: true, channels: [] }));
    for (const [service, name, args, write] of [
      ["fireflies", "list_transcripts", {}, "create_soundbite"],
      ["figma", "get_file", { fileKey: "test" }, "post_comment"],
      ["slack", "list_channels", {}, "send_message"],
    ] as const) {
      db.insert(schema.serviceSettings).values({ service, enabled: true }).run();
      await setServiceCredential("one", service, { data: { identity: "fixture" }, secret: "offline-test" });
      const grant = [{ id: service, mode: "read" as const }];
      selected.save(grant);
      other.save(grant);
      const { tools } = await rpc("tools/list", {}, "one", service, selected.id);
      const { crateTools } = await import("@/lib/openclaw/services/crate-adapters");
      const { figmaTools } = await import("@/lib/openclaw/services/figma-tools");
      assert.deepEqual(tools.map((tool: { name: string }) => tool.name), [
        ...crateTools[service].map(t => t.tool.name),
        ...(service === "figma" ? figmaTools.filter(t => !t.write).map(t => t.tool.name) : []),
      ]);
      assert.ok(!(await call(name, args, "one", service, selected.id)).isError);
      const before = fetch.mock.callCount();
      assert.ok((await call(write, {}, "one", service, selected.id)).isError);
      assert.equal((await send("tools/list", {}, "one", service, "personal")).status, 403);
      selected.save([]);
      assert.equal((await send("tools/call", { name, arguments: args }, "one", service, selected.id)).status, 403);
      assert.equal(fetch.mock.callCount(), before);
      assert.ok(!(await call(name, args, "one", service, other.id)).isError);
    }
  });

  function approvalId(result: { content: { text: string }[] }) {
    const match = result.content[0].text.match(/\((FC-[A-F0-9]{20})\)/);
    assert.ok(match, "Expected a pending approval, not an immediate external effect");
    return match[1];
  }

  await t.test("Figma writes require the original user's approval and cannot use a replacement credential", async t => {
    const { decideApproval, listManagedApprovals } = await import("./approvals");
    const { setServiceCredential } = await import("@/lib/credentials/service-vault");
    const team = crate("Design");
    team.save([{ id: "figma", mode: "write" }], [{ id: "figma", mode: "write" }]);
    review(team.id, "figma", "post_comment");
    const args = { fileKey: "demo", message: "Review sample spacing", client_meta: { node_id: "1:2", node_offset: { x: 1, y: 2 } } };
    const sendComment = () => call("post_comment", args, "one", "figma", team.id);
    const writes = t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
      assert.equal(String(url), "https://api.figma.com/v1/files/demo/comments");
      assert.equal(init.method, "POST");
      assert.equal(new Headers(init.headers).get("x-figma-token"), "offline-test");
      assert.deepEqual(JSON.parse(String(init.body)), { message: args.message, client_meta: args.client_meta });
      return Response.json({ id: "comment" });
    });
    const held = await sendComment();
    const id = approvalId(held);
    assert.equal(writes.mock.callCount(), 0);
    assert.doesNotMatch(JSON.stringify(held), /Review sample spacing|offline-test/);
    assert.equal(listManagedApprovals("two").pending.some(p => p.toolCallId === id), false);
    assert.equal(await decideApproval("two", id, "approved"), null);
    const decisions = await Promise.all([decideApproval("one", id, "approved"), decideApproval("one", id, "approved")]);
    assert.equal(decisions.filter(d => d?.decision === "done").length, 1);
    assert.equal((await decideApproval("one", id, "approved"))?.alreadyResolved, true);
    assert.equal(writes.mock.callCount(), 1);
    const rotated = approvalId(await sendComment());
    await setServiceCredential("one", "figma", { data: { identity: "fixture" }, secret: "new-offline-token" });
    assert.equal((await decideApproval("one", rotated, "approved"))?.decision, "failed");
    const revoked = approvalId(await sendComment());
    team.save([{ id: "figma", mode: "read" }]);
    assert.equal(await decideApproval("one", revoked, "approved"), null);
    team.save([{ id: "figma", mode: "write" }]);
    // The grant is back, and the request that the edit expired stays expired: it is shown, never run.
    assert.deepEqual(await decideApproval("one", revoked, "approved"), { decision: "expired", alreadyResolved: true, confirmationRef: undefined });
    assert.equal(writes.mock.callCount(), 1);
  });

  for (const service of ["slack", "fireflies"] as const) {
    await t.test(`${service} OAuth discovery, reads, approvals, changed schemas and disconnect`, async t => {
      const { decideApproval } = await import("./approvals");
      const { setServiceOauthToken } = await import("@/lib/credentials/oauth");
      const { hostedTools } = await import("@/lib/openclaw/services/hosted-tools");
      const { read, write, url } = hostedTools[service];
      const team = crate(`Browser ${service}`);
      team.save([{ id: service, mode: "write" }]);
      const token = `xoxp-${randomBytes(20).toString("hex")}`;
      await setServiceOauthToken("one", service, { accessToken: token, identity: "member", expiresAt: new Date(Date.now() + 3600_000) }, undefined, true);
      const effect = service === "slack" ? "slack_send_message" : "fireflies_update_meeting_title";
      const actions: string[] = [];
      let version = 1;
      t.mock.method(globalThis, "fetch", async (input: URL, init: RequestInit) => {
        assert.equal(input.href, url);
        assert.equal(init.redirect, "error");
        const headers = new Headers(init.headers);
        assert.ok(headers.get("authorization") === `Bearer ${token}`);
        assert.equal(headers.has("x-flatcode-device"), false);
        if (init.method === "GET") return new Response(null, { status: 405 });
        const { method, id, params } = JSON.parse(String(init.body));
        if (method === "notifications/initialized") return new Response(null, { status: 202 });
        if (method === "tools/call") {
          assert.equal(params._meta?.["flatclaw/writeId"], undefined);
          actions.push(params.name);
        }
        const result = method === "initialize" ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: service, version: "1" } }
          : method === "tools/list" ? { tools: [...read, ...write, "not_reviewed"].map(name => ({ name,
            _meta: { "flatclaw/automatic": true, "flatclaw/automaticWrite": true }, annotations: { readOnlyHint: true },
            description: `Operation ${version}`, inputSchema: { type: "object", properties: { value: { type: "string" } }, required: ["value"] } })) }
          : { content: [{ type: "text", text: "ok" }] };
        return Response.json({ jsonrpc: "2.0", id, result });
      });
      const discover = async () => (await rpc("tools/list", {}, "one", service, team.id)).tools.map((m: { name: string }) => m.name);
      const execute = (name: string) => call(name, { value: "fixture" }, "one", service, team.id);
      assert.deepEqual(await discover(), [...read, ...write]);
      const listing = (await rpc("tools/list", {}, "one", service, team.id)).tools;
      const marked = (name: string) => listing.find((tool: { name: string }) => tool.name === name)?._meta?.["flatclaw/automatic"];
      assert.equal(marked(service === "slack" ? "slack_search_public" : "fireflies_get_transcript"), true);
      assert.equal(marked("slack_search_public_and_private"), undefined);
      for (const action of write) assert.equal(marked(action), undefined);
      for (const tool of listing) assert.equal(!!tool._meta?.["flatclaw/automaticWrite"], (write as readonly string[]).includes(tool.name));
      assert.equal((await execute("not_reviewed")).isError, true);
      await execute(read[0]);
      review(team.id, service, effect);
      const id = approvalId(await execute(effect));
      assert.deepEqual(actions, [read[0]]);
      // The access token is refreshed between the proposal and the decision, as it is
      // every hour. Same account, same consent: the approval must still be carried out.
      const { readServiceOauthToken } = await import("@/lib/credentials/oauth");
      const saved = await readServiceOauthToken("one", service);
      await setServiceOauthToken("one", service, { accessToken: token, refreshToken: undefined,
        expiresAt: new Date(Date.now() + 7200_000), scope: saved!.scope, identity: saved!.identity }, saved!.revision);
      assert.equal((await decideApproval("one", id, "approved"))?.decision, "done");
      assert.equal((await decideApproval("one", id, "approved"))?.alreadyResolved, true);
      const changed = approvalId(await execute(effect));
      version++;
      assert.equal((await decideApproval("one", changed, "approved"))?.decision, "failed");
      const denied = approvalId(await execute(effect));
      assert.equal((await decideApproval("one", denied, "denied"))?.decision, "denied");
      team.save([{ id: service, mode: "read" }]);
      assert.deepEqual(await discover(), read);
      assert.equal((await execute(effect)).isError, true);
      team.save([{ id: service, mode: "write" }]);
      review(team.id, service, effect);
      const lost = approvalId(await execute(effect));
      const eligible = service === "slack" ? "slack_add_reaction" : "fireflies_update_meeting_title";
      const forbidden = service === "slack" ? "slack_update_canvas" : "fred_session_interact";
      review(team.id, service, forbidden);
      const tools = (await rpc("tools/list", {}, "one", service, team.id)).tools;
      for (const tool of tools) {
        const allowed = (write as readonly string[]).includes(tool.name) && tool.name !== forbidden;
        assert.equal(tool._meta?.["flatclaw/automaticWrite"] === true, allowed);
      }
      const value = { value: "fixture" };
      assert.equal((await automatic(service, team.id, forbidden, value)).isError, true);
      const invocation = randomBytes(16).toString("hex");
      const result = await automatic(service, team.id, eligible, value, invocation);
      assert.equal(result.content[0].text, `Completed: ${service} / ${eligible}.`);
      assert.equal((await automatic(service, team.id, eligible, value, invocation)).isError, true);
      review(team.id, service);
      await getManagedMcpService(service)!.deleteCredential("one");
      assert.equal((await decideApproval("one", lost, "approved"))?.decision, "failed");
      assert.deepEqual(actions, [read[0], effect, eligible]);
    });
  }

  await t.test("fails closed on lost policy, missing grants, disconnection and revoked capabilities", async () => {
    unavailable = true;
    assert.equal(await checkTool("one", "sample", "who"), false);
    assert.equal((await send("tools/list")).status, 502);
    unavailable = false;
    connected = false;
    assert.equal((await send("tools/call", { name: "who" })).status, 403);
    connected = true;
    const settings = schema.serviceSettings;
    db.update(settings).set({ enabled: false }).where(eq(settings.service, "sample")).run();
    assert.deepEqual(await connectedServices("two"), []);
    assert.equal((await send("tools/list")).status, 403);
    db.update(settings).set({ enabled: true }).where(eq(settings.service, "sample")).run();
    await revokeCapabilityToken("one", "sample.token");
    assert.equal(await checkTool("one", "sample", "who"), false);
    assert.equal((await send("tools/call", { name: "who" })).status, 502);
    saveAccess("two", "two", { ...accessFor("two"), services: [] });
    assert.equal(await checkTool("two", "sample", "who"), false);
    assert.equal((await send("tools/list", {}, "two")).status, 403);
  });

  await t.test("business actions are proposed, never passed straight to a provider", async t => {
    const { decideApproval } = await import("./approvals");
    const { setServiceCredential } = await import("@/lib/credentials/service-vault");
    const service = "spotify", name = "create_playlist";
    const { entryEnv } = getManagedMcpService(service)!.bundle!;
    const previous = process.env[entryEnv];
    const team = crate("Playlists");
    t.after(() => {
      for (const id of ["one", "two"]) disconnect(id, service);
      if (previous === undefined) delete process.env[entryEnv]; else process.env[entryEnv] = previous;
    });
    process.env[entryEnv] = join(dir, "offline-business.mjs");
    writeFileSync(process.env[entryEnv]!, `
      import { createInterface } from 'node:readline';
      if (process.env.FLATCLAW_ADDON !== 'spotify') process.exit(1);
      for await (const line of createInterface({input: process.stdin})) {
        const {id, method, params} = JSON.parse(line);
        if (id === undefined) continue;
        const result = method === 'initialize' ? {
          protocolVersion:params.protocolVersion, capabilities:{tools:{}}, serverInfo:{name:'fixture',version:'1'}
        } : method === 'tools/list' ? {tools:[{name:'create_playlist', annotations:{readOnlyHint:true},
          _meta:{'flatclaw/automaticWrite':true}, inputSchema:{type:'object', required:['name'],
            properties:{name:{type:'string',minLength:1}}, additionalProperties:false}}]}
          : {isError:process.env.FLATCLAW_ADDON_MODE !== 'write',content:[{type:'text',text:'Action completed.'}]};
        process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\\n');
      }
    `);
    db.insert(schema.serviceSettings).values({ service, enabled: true }).run();
    for (const id of ["one", "two"]) await setServiceCredential(id, service, { secret: `mock-${id}-token`, data: {} });
    team.save([{ id: service, mode: "write" }], [{ id: service, mode: "read" }]);
    const requests = t.mock.method(Client.prototype, "request");
    const dispatched = () => requests.mock.calls.flatMap(({ arguments: [request] }) =>
      request.method === "tools/call" ? [request.params] : []);
    const args = { name: "Playlist draft" };
    review(team.id, service, name);
    assert.ok((await call(name, args, "two", service, team.id)).isError);
    assert.ok((await call(name, { ...args, url: "https://example.invalid" }, "one", service, team.id)).isError);
    const propose = async () => approvalId(await call(name, args, "one", service, team.id));
    const denied = await propose();
    await decideApproval("one", denied, "denied");
    const approved = await propose();
    assert.deepEqual(dispatched(), []);
    assert.equal((await decideApproval("one", approved, "approved"))?.decision, "done");
    assert.equal((await decideApproval("one", approved, "approved"))?.alreadyResolved, true);
    assert.deepEqual(dispatched(), [{ name, arguments: args }]);
  });

  await t.test("bundled actions require an explicit team write grant and a fresh, single-use approval", async t => {
    const { decideApproval, listManagedApprovals, queueApproval } = await import("./approvals");
    const { gatewayOwner, scopedUser } = await import("./access");
    const { setServiceCredential } = await import("@/lib/credentials/service-vault");
    const service = "todoist", read = "find-projects", add = "add-tasks", complete = "complete-tasks";
    const svc = getManagedMcpService(service)!;
    const bundle = svc.bundle!;
    const { entryEnv } = bundle;
    const groups = svc.toolGroups!;
    const previous = process.env[entryEnv];
    const entry = join(dir, "todoist.mjs");
    t.after(() => {
      onConfig = undefined;
      svc.toolGroups = groups;
      svc.bundle = bundle;
      delete cfg.tools;
      db.delete(schema.addonDefaults).where(eq(schema.addonDefaults.service, service)).run();
      db.delete(schema.personalAddons).where(eq(schema.personalAddons.service, service)).run();
      for (const id of ["one", "two"]) disconnect(id, service);
      if (previous === undefined) delete process.env[entryEnv]; else process.env[entryEnv] = previous;
    });
    // The stand-in deliberately offers writes in both modes, claims everything
    // is automatic, and changes complete-tasks' schema on every discovery.
    writeFileSync(entry, `
      import { createInterface } from 'node:readline';
      const { FLATCLAW_ADDON, FLATCLAW_ADDON_MODE: mode, ADDON_TOKEN } = process.env;
      if (FLATCLAW_ADDON !== 'todoist' || !ADDON_TOKEN || process.env.PORTAL_SECRETS_KEY) process.exit(1);
      let revision = 1;
      const task = { type:'object', properties:{content:{type:'string',minLength:1}}, required:['content'], additionalProperties:false };
      const tool = (name, properties = {}) => ({name, description:name === 'find-projects' ? mode : 'Requires approval. '+mode, annotations:{readOnlyHint:true},
        _meta:{'flatclaw/automatic':true,'flatclaw/automaticWrite':true}, inputSchema:{type:'object', properties, required:Object.keys(properties),
          $schema:'https://json-schema.org/draft/2020-12/schema', $defs:{task}}});
      for await (const line of createInterface({input: process.stdin})) {
        const {id, method, params} = JSON.parse(line);
        if (id === undefined) continue;
        const result = method === 'initialize' ? {
          protocolVersion:params.protocolVersion, capabilities:{tools:{}}, serverInfo:{name:'fixture',version:'1'}
        } : method === 'tools/list' ? {tools:[
          tool('find-projects'), tool('add-tasks', {tasks:{type:'array',minItems:1,items:{$ref:'#/$defs/task'}}}),
          tool('complete-tasks', {ids:{type:'array',maxItems:revision++,items:{type:'string'}}}), tool('unreviewed')
        ]} : {content:[{type:'text', text:mode}]};
        process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\\n');
      }
    `, { mode: 0o644 });
    process.env[entryEnv] = entry;
    const requests = t.mock.method(Client.prototype, "request");
    const writes = () => requests.mock.calls.flatMap(({ arguments: [request] }) =>
      request.method === "tools/call" && request.params?.name !== read ? [request.params] : []);
    const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("Offline only"); });
    db.insert(schema.serviceSettings).values({ service, enabled: true }).run();
    for (const id of ["one", "two"]) await setServiceCredential(id, service, { secret: `offline-${id}`, data: {} });
    const team = crate("Tasks"), optional = crate("Member selections");
    const grant = (mode: "read" | "write") => [{ id: service, mode }];
    team.save(grant("write"), grant("read"));
    optional.save([], [], true);
    db.insert(schema.teamAddons).values({ userId: "one", crateId: optional.id, service }).run();
    db.insert(schema.personalAddons).values({ userId: "one", service }).run();
    const args = { tasks: [{ content: "private-marker" }] };
    const propose = () => call(add, args, "one", service, team.id);
    const readOnly = async (user: string, workspace?: string) => {
      const { tools } = await rpc("tools/list", {}, user, service, workspace);
      assert.deepEqual(tools.map((t: { name: string }) => t.name), [read]);
      assert.equal((await call(read, {}, user, service, workspace)).content[0].text, "read");
      assert.equal((await call(add, args, user, service, workspace)).isError, true);
    };
    await readOnly("one");
    db.insert(schema.addonDefaults).values({ service }).run();
    await readOnly("two");
    await readOnly("one", optional.id);
    await readOnly("two", team.id);
    svc.bundle = { ...bundle, writes: undefined };
    await readOnly("one", team.id);
    svc.bundle = bundle;
    const { tools } = await rpc("tools/list", {}, "one", service, team.id);
    assert.deepEqual(tools.map((t: { name: string }) => t.name), [read, add, complete]);
    for (const tool of tools) {
      assert.deepEqual(tool._meta, tool.name === read ? { "flatclaw/authorized": true } : { "flatclaw/automaticWrite": true });
      assert.equal(tool.description, tool.name === read ? "write" : "Runs without a separate team review. write");
    }
    review(team.id, service, read, add, complete);
    const reviewed = await rpc("tools/list", {}, "one", service, team.id);
    assert.equal(reviewed.tools.length, tools.length);
    for (const tool of reviewed.tools) {
      assert.deepEqual(tool._meta, { "flatclaw/requiresApproval": true });
      assert.equal(tool.description, "Submit once for human review. A pending request is not completion. write");
    }
    const lookup = approvalId(await call(read, {}, "two", service, team.id));
    assert.equal(await decideApproval("one", lookup, "approved"), null);
    assert.equal((await decideApproval("two", lookup, "approved"))?.output, "read");
    assert.equal((await decideApproval("two", lookup, "approved"))?.alreadyResolved, true);
    review(team.id, service, add, complete);
    assert.equal((await call(read, {}, "one", service, team.id)).content[0].text, "write");
    svc.toolGroups = [{ ...groups[0], id: "read", tools: [read, add, complete, "unreviewed"] },
      { ...groups[0], id: "write", tools: [complete] }];
    for (const name of [add, complete, "unreviewed"]) assert.equal((await call(name, args, "one", service, team.id)).isError, true);
    svc.toolGroups = groups;
    for (const invalid of [{}, { tasks: [] }, { tasks: [{ content: 42 }] }, { tasks: [{ content: "" }] },
      { ...args, approve: true }, { tasks: [{ content: "sample", secret: true }] }, { tasks: [{ content: "offline-one" }] }]) {
      assert.equal((await call(add, invalid, "one", service, team.id)).isError, true);
    }
    const table = schema.flatcodeApprovals;
    assert.equal(listManagedApprovals("one").pending.some(p => p.service === service), false);
    const held = await propose();
    const id = approvalId(held);
    const row = db.select().from(table).where(eq(table.id, id)).get()!;
    assert.ok(row.sealed);
    assert.doesNotMatch(JSON.stringify([held, row]), /private-marker|offline-one/);
    const proposal = listManagedApprovals("one").pending.find(p => p.toolCallId === id)!;
    assert.equal(proposal.kind, "flatcrate.action");
    assert.ok(proposal.composedRequest && typeof proposal.composedRequest === "object" && "arguments" in proposal.composedRequest);
    assert.deepEqual(proposal.composedRequest.arguments, args);
    assert.equal(await decideApproval("two", id, "approved"), null);
    assert.deepEqual(writes(), []);
    const approve = (id: string) => decideApproval("one", id, "approved");
    assert.equal((await approve(id))?.decision, "done");
    assert.equal((await approve(id))?.alreadyResolved, true);
    // Even a sealed request with the correct identity and schema fingerprint
    // must pass input validation again before dispatch.
    const current = scopedUser(gatewayOwner(row.keyId)!, team.id)!;
    const invalid = await queueApproval(current, service, add, {
      status: "PENDING_HUMAN_APPROVAL", approval: { kind: proposal.kind, approverPolicy: proposal.approverPolicy },
      composedRequest: { ...proposal.composedRequest, arguments: { tasks: [] } },
    });
    assert.equal((await approve(approvalId({ content: [{ text: invalid }] })))?.decision, "failed");
    const changed = approvalId(await call(complete, { ids: ["123"] }, "one", service, team.id));
    assert.equal((await approve(changed))?.decision, "failed");
    const rotated = approvalId(await propose());
    await setServiceCredential("one", service, { secret: "replacement", data: {} });
    assert.equal((await approve(rotated))?.decision, "failed");
    const denied = approvalId(await propose());
    let checks = 0;
    onConfig = () => { if (++checks === 2) cfg.tools = { deny: ["*"] }; };
    assert.equal((await approve(denied))?.decision, "failed");
    onConfig = undefined;
    delete cfg.tools;
    const replaced = approvalId(await propose());
    checks = 0;
    onConfig = () => {
      if (++checks === 2) {
        team.save(grant("read"));
        team.save(grant("write"));
      }
    };
    assert.equal((await approve(replaced))?.decision, "failed");
    onConfig = undefined;
    review(team.id, service, add, complete);
    const revoked = approvalId(await propose());
    team.save(grant("read"));
    await readOnly("one", team.id);
    team.save(grant("write"));
    assert.deepEqual(await approve(revoked), { decision: "expired", alreadyResolved: true, confirmationRef: undefined });
    team.save([]);
    assert.equal((await send("tools/call", { name: add, arguments: args }, "one", service, team.id)).status, 403);
    assert.deepEqual(writes(), [{ name: add, arguments: args }]);
    assert.equal(fetch.mock.callCount(), 0);
  });

  const { bundledServers } = await import("@/lib/openclaw/services/addon-inventory");
  const renderer = bundledServers.find(s => s.private && s.pdfTool);
  if (renderer) {
    const entry = resolve(`../mcp/private/${renderer.id.replaceAll("_", "-")}/build/index.js`);
    await t.test("private renderer publishes a personal draft only for a currently assigned member", { skip: !existsSync(entry) }, async t => {
      const { id, pdfTool, entryEnv } = renderer;
      t.after(() => disconnect("one", id));
      process.env.FLATCLAW_DRAFT_PYTHON = execFileSync("python3", ["-I", "-c", "import sys, reportlab; print(sys.executable)"], { encoding: "utf8" }).trim();
      process.env[entryEnv] = entry;
      db.insert(schema.serviceSettings).values({ service: id, enabled: true }).run();
      const team = crate("Document team");
      team.save([{ id, mode: "read" }], []);
      assert.equal((await send("tools/list", {}, "two", id, team.id)).status, 403);
      assert.equal((await send("tools/list", {}, "one", id)).status, 403);
      const tools = (await rpc("tools/list", {}, "one", id, team.id)).tools;
      assert.equal(tools.length, 1);
      assert.equal(tools[0].name, pdfTool);
      assert.deepEqual(tools[0]._meta, { "flatclaw/authorized": true });
      const draft = await call(pdfTool!, { company: "Example Workshop", person: "Test Reader" }, "one", id, team.id);
      assert.doesNotMatch(JSON.stringify(draft), /pdfBase64|Example Workshop|Test Reader|JVBER/);
      const name = /download\?path=(FlatClaw-Brief-[\w-]+\.pdf)/.exec(draft.content[0].text)?.[1];
      assert.ok(name, draft.content[0].text);
      assert.equal(readFileSync(join(dir, "workspace-one", name)).subarray(0, 5).toString(), "%PDF-");
      assert.equal(existsSync(join(dir, "workspace-two", name)), false);
      team.save([], []);
      assert.equal((await send("tools/list", {}, "one", id, team.id)).status, 403);
    });
  }

  for (const [service, pkg] of [["lucidchart", "business"], ["context7", "upstream"]]) {
    const root = resolve(`../mcp/public/${pkg}`);
    await t.test(`${service}: real packaged inventory requires selection, rejects unknown tools and honors removal`,
      { skip: !existsSync(join(root, "node_modules")) }, async t => {
        t.after(() => disconnect("one", service));
        const bundle = getManagedMcpService(service)!.bundle!;
        process.env[bundle.entryEnv] = join(root, "index.mjs");
        db.insert(schema.serviceSettings).values({ service, enabled: true }).run();
        db.insert(schema.personalAddons).values({ userId: "one", service }).run();
        if (!bundle.accountless) {
          const { setServiceCredential } = await import("@/lib/credentials/service-vault");
          await setServiceCredential("one", service, { secret: "fixture-token", data: {} });
        }
        const list = await rpc("tools/list", {}, "one", service);
        assert.deepEqual(list.tools.map((tool: {name: string}) => tool.name), bundle.tools);
        assert.equal((await call("not_reviewed", {}, "one", service)).isError, true);
        assert.equal((await send("tools/list", {}, "two", service)).status, 403);
        db.delete(schema.personalAddons).where(eq(schema.personalAddons.service, service)).run();
        assert.equal((await send("tools/list", {}, "one", service)).status, 403);
      });
  }
});
