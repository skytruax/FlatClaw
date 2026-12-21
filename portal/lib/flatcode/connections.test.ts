import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
      : params.name === 'leak' ? cap : params.name === 'failure' ? 'private-marker'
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
    SAMPLE_ENTRY: file, FLATCLAW_MCP_TEST_URL: url, PORTAL_PUBLIC_URL: "https://portal.example",
  });
  t.after(() => {
    for (const id of ["one", "two"]) for (const service of ["sample", "company-test", "google", "jira", "fireflies", "figma", "figma_canvas", "slack"]) disconnect(id, service);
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
  const who = async (id: string) => JSON.parse((await call("who", { value: id }, id)).content[0].text);

  function crate(name: string) {
    const id = `crate-${randomBytes(16).toString("hex")}`;
    // Seed only the row: no workspace directory needed for a tool grant.
    db.insert(schema.flatCrates).values({ id, name }).run();
    let revision = 1;
    type Grants = CrateInput["members"][number]["services"];
    return { id, save(one: Grants | null, two?: Grants) {
      const members: CrateInput["members"] = [];
      if (one) members.push({ userId: "one", files: "read", services: one });
      if (two) members.push({ userId: "two", files: "write", services: two });
      saveCrate("one", { name, members }, { id, revision: revision++ });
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
    assert.ok(getManagedMcpService("cpanel")?.flatcodeDeniedTools?.includes("download_directory"));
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
    for (const name of ["bad", "leak"]) {
      const response = await send("tools/call", { name });
      assert.equal(response.status, 502);
      assert.equal((await response.json()).error.code, "upstream_error");
    }
    assert.doesNotMatch(JSON.stringify([held, failure, row, logs.map((log) => log.mock.calls)]), /private-marker|composedRequest/);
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

  const google = resolve("../mcp/public/google/build/index.js");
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
      assert.ok(!(await client.callTool({ name: write })).isError);
      for (const name of [...bypasses, ...svc.flatcodeDeniedTools!]) assert.ok((await client.callTool({ name })).isError, name);
      if (service === "jira") assert.ok((await client.callTool({ name: write, arguments: { attachments: [] } })).isError);
      assert.equal(await checkTool("one", service, write, selected.id), true);
      selected.save(grant("read"), grant("write"));
      assert.ok(!(await call(write, {}, "two", service, selected.id)).isError);
      // No reconnect or rediscovery by the caller between downgrade and call.
      assert.ok((await client.callTool({ name: write })).isError);
      assert.equal(await checkTool("one", service, write, selected.id), false);
      assert.deepEqual(await list(), Object.keys(reads[service]).sort());
      for (const name of new Set([...known, ...bypasses])) {
        const result = await client.callTool({ name, arguments: { tool: write, args: {} } });
        assert.equal(!result.isError, Object.hasOwn(reads[service], name), name);
      }
      assert.ok(!(await call(write, {}, "one", service, other.id)).isError);
      assert.ok((await client.callTool({ name: write })).isError);
      selected.save(grant("read"), []);
      assert.equal((await send("tools/list", {}, "two", service, selected.id)).status, 403);
      assert.equal((await send("tools/call", { name: read }, "two", service, selected.id)).status, 403);
      selected.save(grant("write"));
      assert.ok(!(await client.callTool({ name: write })).isError);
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

    const built = resolve(`../mcp/public/${service}/build/index.js`);
    await t.test(`${service}: run every reviewed handler offline, including POST queries`, { skip: !existsSync(built) }, async () => {
      const selected = crate(`${service} handlers`);
      selected.save([{ id: service, mode: "read" }]);
      const entry = join(dir, `${service}-offline.mjs`);
      writeFileSync(entry, `
        globalThis.fetch = async (url, init) => {
          const { pathname: path, hostname } = new URL(url);
          const auth = new Headers(init?.headers).get('authorization');
          if (auth === 'Bearer ' + process.env.CAPABILITY_TOKEN && hostname === 'portal.example') {
            return Response.json({ok:true, access_token:'offline', email:'test@example.org', workspace_url:'https://example.atlassian.net', api_token:'offline'});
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
    const args = { fileKey: "demo", message: "Review sample spacing" };
    const sendComment = () => call("post_comment", args, "one", "figma", team.id);
    let writes = 0;
    t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
      assert.equal(String(url), "https://api.figma.com/v1/files/demo/comments");
      assert.equal(init.method, "POST");
      assert.equal(new Headers(init.headers).get("x-figma-token"), "offline-test");
      assert.equal(JSON.parse(String(init.body)).message, args.message);
      writes++;
      return Response.json({ id: "comment" });
    });
    const held = await sendComment();
    const id = approvalId(held);
    assert.equal(writes, 0);
    assert.doesNotMatch(JSON.stringify(held), /Review sample spacing|offline-test/);
    assert.equal(listManagedApprovals("two").pending.some(p => p.toolCallId === id), false);
    assert.equal(await decideApproval("two", id, "approved"), null);
    const decisions = await Promise.all([decideApproval("one", id, "approved"), decideApproval("one", id, "approved")]);
    assert.equal(decisions.filter(d => d?.decision === "done").length, 1);
    assert.equal(writes, 1);
    const rotated = approvalId(await sendComment());
    await setServiceCredential("one", "figma", { data: { identity: "fixture" }, secret: "new-offline-token" });
    assert.equal((await decideApproval("one", rotated, "approved"))?.decision, "failed");
    const revoked = approvalId(await sendComment());
    team.save([{ id: "figma", mode: "read" }]);
    assert.equal(await decideApproval("one", revoked, "approved"), null);
    assert.equal(writes, 1);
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
        if (method === "tools/call") actions.push(params.name);
        const result = method === "initialize" ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: service, version: "1" } }
          : method === "tools/list" ? { tools: [...read, ...write, "not_reviewed"].map(name => ({ name,
            _meta: { "flatclaw/automatic": true }, annotations: { readOnlyHint: true },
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
      assert.equal((await execute("not_reviewed")).isError, true);
      await execute(read[0]);
      const id = approvalId(await execute(effect));
      assert.deepEqual(actions, [read[0]]);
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
      const lost = approvalId(await execute(effect));
      await getManagedMcpService(service)!.deleteCredential("one");
      assert.equal((await decideApproval("one", lost, "approved"))?.decision, "failed");
      assert.deepEqual(actions, [read[0], effect]);
    });
  }

  await t.test("Canvas approves one command for the paired document only", async () => {
    const { issueCode, pluginRequest, disconnectCanvas } = await import("@/lib/openclaw/services/figma-canvas/bridge");
    const { decideApproval } = await import("./approvals");
    const service = "figma_canvas", team = crate("Paired design");
    db.insert(schema.serviceSettings).values({ service, enabled: true, hidden: false }).run();
    team.save([{ id: service, mode: "write" }]);
    const plugin = (key: string, body: object) => pluginRequest(`Bearer ${key}`, async () => body);
    const pair = async () => {
      const { code } = issueCode("one", team.id);
      const result = await plugin(code, { op: "pair" });
      assert.ok("token" in result);
      await plugin(result.token, { op: "poll" });
      return result.token;
    };
    const key = await pair();
    const args = { nodeId: "1:2", text: "Example" };
    const propose = async () => approvalId(await call("set_text_content", args, "one", service, team.id));
    const original = await propose();
    assert.deepEqual(await plugin(key, { op: "poll" }), { job: null });
    const replacement = await pair();
    assert.equal((await decideApproval("one", original, "approved"))?.decision, "failed");
    const id = await propose();
    const decision = decideApproval("one", id, "approved");
    let delivered = false;
    for (let i = 0; i < 25; i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
      const packet = await plugin(replacement, { op: "poll" });
      if (!("job" in packet) || !packet.job) continue;
      assert.equal(packet.job.name, "set_text_content");
      assert.deepEqual(packet.job.args, args);
      await plugin(replacement, { op: "result", id: packet.job.id, ok: true, result: { updated: true } });
      delivered = true;
      break;
    }
    assert.equal(delivered, true);
    assert.equal((await decision)?.decision, "done");
    assert.equal((await decideApproval("one", id, "approved"))?.alreadyResolved, true);
    assert.deepEqual(await plugin(replacement, { op: "poll" }), { job: null });
    disconnectCanvas("one");
  });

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
});
