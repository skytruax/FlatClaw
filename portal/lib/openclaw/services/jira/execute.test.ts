import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { atlassianAdditionalReadFixtures } from "./additional-read-fixtures";
import { atlassianAdditionalReads } from "./additional-reads";
import { JiraRejection, jiraReason } from "./rejection";

test("only fixed Jira rejection codes have guidance", () => {
  assert.equal(jiraReason("jira_project"), "Check the Jira project key and your access to that project.");
  assert.equal(jiraReason("jira_type"), "Use an issue type name or ID available in this Jira project.");
  assert.equal(jiraReason("jira_fields"), "Check the required fields and allowed values for this Jira project and issue type.");
  assert.equal(jiraReason("jira_access"), "Check the connected Jira account and its Create Issues permission in this project.");
  assert.equal(jiraReason("jira_limit"), "Jira is limiting requests. Wait for the limit to reset.");
  for (const bad of [null, undefined, "__proto__", "constructor", "toString", "jira_access ", ["jira_type"], { reason: "jira_type" }]) {
    assert.equal(jiraReason(bad), undefined);
  }
});

test("Atlassian managed plugin and approval contract (offline)", async t => {
  process.env.PORTAL_DB_PATH = ":memory:";
  process.env.PORTAL_SECRETS_KEY = randomBytes(32).toString("hex");
  process.env.FLATCLAW_COMPANY_MCP = "";
  const { db, schema } = await import("@/lib/db/client");
  migrate(db, { migrationsFolder: "./lib/db/migrations" });
  const { jiraBinding, setJiraCredential } = await import("@/lib/credentials/jira");
  const { getManagedMcpService } = await import("../../managed-mcp");
  await import("../jira.plugin");
  const svc = getManagedMcpService("jira")!;
  const execute = svc.executeApproval!;
  const workspace = "https://example.atlassian.net";
  const email = "test@example.org";
  const apiToken = randomBytes(20).toString("hex");
  db.insert(schema.users).values({ id: "owner", email, passwordHash: "unused", agentId: "agent" }).run();
  db.insert(schema.serviceSettings).values({ service: "jira", enabled: true }).run();
  await setJiraCredential("owner", { workspaceUrl: workspace, email, apiToken });
  const binding = jiraBinding("owner")!;
  const root = resolve("../mcp/public/atlassian");
  const writes: Record<string, [Record<string, unknown>, string, string]> = JSON.parse(readFileSync(resolve(root, "test/writes.json"), "utf8"));
  const client = new Client({ name: "offline", version: "1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve(root, "test/offline.mjs")],
    env: { TEST_JIRA_BINDING: binding, CAPABILITY_TOKEN: "synthetic-cap", PORTAL_BASE_URL: "https://portal.example", JIRA_MCP_MODE: "off" } }));
  t.after(() => client.close());
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name).sort(), svc.toolGroups!.flatMap(g => g.tools).sort());
  assert.deepEqual(tools.filter(t => !t.annotations?.readOnlyHint).map(t => t.name).sort(), Object.keys(writes).sort());
  const additions = tools.filter(t => t.annotations?.readOnlyHint && /^(?:jira_|confluence_)/.test(t.name)).map(t => t.name).sort();
  assert.deepEqual(additions, [...atlassianAdditionalReads].sort());
  assert.deepEqual(additions, Object.keys(atlassianAdditionalReadFixtures).sort());
  const signed = { requestedByAgentId: "agent", approverUserId: "owner", targetUserId: "owner" };
  const dispatched: { method: string; url: URL; body: string }[] = [];
  let currentVersion = 4;
  let createResponse = () => Response.json({ key: "TEST-123", self: "https://untrusted.invalid" }, { status: 201 });
  const requests = t.mock.method(globalThis, "fetch", async (url: string | URL, init: RequestInit) => {
    assert.equal(new URL(url).origin, workspace);
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    assert.equal(new Headers(init.headers).get("Authorization"), `Basic ${Buffer.from(`${email}:${apiToken}`).toString("base64")}`);
    if (!init.method || init.method === "GET") {
      assert.equal(new URL(url).pathname, "/wiki/api/v2/pages/1");
      return Response.json({ id: "1", title: "Doc", version: { number: currentVersion },
        body: { storage: { value: "<h2>Intro</h2><p>Old</p><ac:layout><h2>Keep</h2></ac:layout>" } } });
    }
    dispatched.push({ method: init.method, url: new URL(url), body: String(init.body ?? "") });
    if (new URL(url).pathname === "/rest/api/3/issue") return createResponse();
    return new Response(null, { status: 204 });
  });
  for (const [kind, [args, method, path]] of Object.entries(writes)) await t.test(kind, async () => {
    const result = await client.callTool({ name: kind, arguments: args });
    assert.ok(!result.isError);
    const { composedRequest } = JSON.parse((result.content as { text: string }[])[0].text);
    const run = { ...signed, kind, composedRequest };
    const before = dispatched.length;
    for (const bad of [
      { ...run, kind: "jira_search" }, { ...run, targetUserId: "other" }, { ...run, requestedByAgentId: "unknown" },
      { ...run, approverUserId: "other" },
      { ...run, composedRequest: { ...composedRequest, binding: undefined } },
      { ...run, composedRequest: { ...composedRequest, binding: "e".repeat(64) } },
      { ...run, composedRequest: { ...composedRequest, workspace: "https://other.atlassian.net" } },
      { ...run, composedRequest: { ...composedRequest, method: "DELETE", url: `${workspace}/rest/api/3/user` } },
      { ...run, composedRequest: { ...composedRequest, args: { ...composedRequest.args, local_path: "unsafe" } } },
    ]) await assert.rejects(execute(bad));
    if (kind === "confluence_update_page_section") {
      currentVersion = 5;
      await assert.rejects(execute(run));
      currentVersion = 4;
      await assert.rejects(execute({ ...run, composedRequest: { ...composedRequest, args: { ...composedRequest.args, end: 999 } } }));
    }
    assert.equal(dispatched.length, before);
    const receipt = await execute(run);
    if (kind === "create_issue" || kind === "jira_create_issue") {
      assert.equal(receipt?.summary, `Created Jira issue [TEST-123](${workspace}/browse/TEST-123).`);
    }
    assert.equal(dispatched.length, before + 1);
    const call = dispatched.at(-1)!;
    assert.equal(call.method, method);
    assert.equal(call.url.pathname, path);
    if (kind === "create_issue" || kind === "jira_create_issue") {
      assert.deepEqual(JSON.parse(call.body).fields.issuetype, { name: args.issue_type });
    }
    if (kind === "jira_add_watcher") assert.equal(JSON.parse(call.body), "acct");
    if (kind === "jira_add_comment") assert.equal(JSON.parse(call.body).public, false);
    if (kind === "jira_update_issue") assert.equal(JSON.parse(call.body).fields.description.type, "doc");
    if (kind === "confluence_update_page_section") {
      assert.equal(JSON.parse(call.body).version.number, 5);
      assert.equal(JSON.parse(call.body).body.value, "<h2>Intro</h2><p>New</p>\n<ac:layout><h2>Keep</h2></ac:layout>");
    }
  });
  const compose = async (kind: string, extra: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name: kind, arguments: { project_key: " test ", issue_type: "10021", summary: " Example ", ...extra } });
    assert.ok(!result.isError);
    const { composedRequest } = JSON.parse((result.content as { text: string }[])[0].text);
    return { ...signed, kind, composedRequest };
  };
  for (const kind of ["create_issue", "jira_create_issue"]) await t.test(`${kind} sends one canonical Cloud request`, async () => {
    const before = requests.mock.callCount();
    const run = await compose(kind, {
      issue_type: kind === "create_issue" ? 10021 : " 10021 ",
      description: "## Plan\r\n\r\nRun **checks** on `main`\r", environment: "a\n\nb", labels: "qa, test",
      due_date: "2026-12-31", assignee_account_id: "id:123", additional_fields: JSON.stringify({
        priority: "High", components: ["API", { id: 34 }], fixVersions: ["2026"], versions: "A, B", parent: "TEST-7", customfield_1: 0,
      }),
    });
    assert.equal((await execute(run))?.summary, `Created Jira issue [TEST-123](${workspace}/browse/TEST-123).`);
    assert.equal(requests.mock.callCount(), before + 1);
    const { method, url, body } = dispatched.at(-1)!;
    assert.equal(method, "POST");
    assert.equal(url.href, `${workspace}/rest/api/3/issue`);
    const blank = { type: "paragraph", content: [] };
    assert.deepEqual(JSON.parse(body), { fields: {
      project: { key: "TEST" }, issuetype: { id: "10021" }, summary: "Example", priority: { name: "High" }, labels: ["qa", "test"],
      components: [{ name: "API" }, { id: "34" }], fixVersions: [{ name: "2026" }], versions: [{ name: "A" }, { name: "B" }],
      parent: { key: "TEST-7" }, assignee: { accountId: "id:123" }, duedate: "2026-12-31", customfield_1: 0,
      description: { version: 1, type: "doc", content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Plan" }] }, blank,
        { type: "paragraph", content: [{ type: "text", text: "Run " }, { type: "text", text: "checks", marks: [{ type: "strong" }] },
          { type: "text", text: " on " }, { type: "text", text: "main", marks: [{ type: "code" }] }] }, blank,
      ] },
      environment: { version: 1, type: "doc", content: [
        { type: "paragraph", content: [{ type: "text", text: "a" }] }, blank, { type: "paragraph", content: [{ type: "text", text: "b" }] },
      ] },
    } });
  });
  await t.test("older proposals with named field shorthand need no lookup or fallback write", async () => {
    const before = requests.mock.callCount();
    const kind = "create_issue";
    const args = { project_key: "test", issue_type: "Service Request", fields: {
      summary: "Example", priority: "Low", parent: { key: "101" }, components: ["Support"], fixVersions: ["2027"],
    } };
    assert.ok(await execute({ ...signed, kind, composedRequest: { tool: kind, workspace, binding, args } }));
    assert.equal(requests.mock.callCount(), before + 1);
    assert.deepEqual(JSON.parse(dispatched.at(-1)!.body).fields, {
      project: { key: "TEST" }, issuetype: { name: "Service Request" }, summary: "Example", priority: { name: "Low" },
      parent: { id: "101" }, components: [{ name: "Support" }], fixVersions: [{ name: "2027" }],
    });
  });
  await t.test("invalid or conflicting approved issue data never reaches Jira", async () => {
    const before = requests.mock.callCount();
    const run = await compose("create_issue");
    const { args } = run.composedRequest;
    for (const [reason, change] of [
      ["jira_project", { project_key: "123" }], ["jira_project", { project_key: "OTHER/.." }], ["jira_type", { issue_type: " " }],
      ["jira_type", { issue_type: 0 }], ["jira_type", { issue_type: "1".repeat(25) }], ["jira_type", { issue_type: { id: "1", name: "Bug" } }],
      ...[{ summary: " " }, { project: { key: "OTHER" } }, { issuetype: { id: "7" } }, { labels: ["two words"] }, { parent: { key: "0" } },
        { description: { type: "doc", content: [] } }, { priority: { id: "1", name: "High" } }, { customfield_1: { url: "private-marker" } }]
        .map(fields => ["jira_fields", { fields: { ...args.fields, ...fields } }] as const),
    ] as const) {
      await assert.rejects(execute({ ...run, composedRequest: { ...run.composedRequest, args: { ...args, ...change } } }),
        e => e instanceof JiraRejection && e.reason === reason);
    }
    const { executeJiraApproval } = await import("./execute");
    await assert.rejects(executeJiraApproval({ ...run, canDispatch: async () => false }), /Invalid Atlassian approval/);
    assert.equal(requests.mock.callCount(), before);
  });
  await t.test("only definitive Jira rejections get a reason; no diagnostic text or second POST", async sub => {
    const original = createResponse;
    sub.after(() => { createResponse = original; });
    const logs = sub.mock.method(console, "warn", () => {});
    const secret = "private-marker";
    for (const [status, reason, errors] of [
      [400, "jira_project", { project: secret }], [400, "jira_type", { issuetype: secret }],
      [422, "jira_fields", { customfield_12345: secret }], [400, "jira_fields", {}],
      [401, "jira_access"], [403, "jira_access"], [429, "jira_limit"],
    ] as const) {
      const before = requests.mock.callCount();
      createResponse = () => errors ? Response.json({ errors, errorMessages: [`issuetype project ${secret}`] }, { status })
        : new Response(secret, { status });
      await assert.rejects(execute(await compose("jira_create_issue")), e => {
        assert.ok(e instanceof JiraRejection);
        assert.equal(e.reason, reason);
        assert.doesNotMatch(JSON.stringify([e, e.stack, e.cause]), /private-marker|customfield_12345/);
        return true;
      });
      assert.equal(requests.mock.callCount(), before + 1);
    }
    for (createResponse of [
      () => { throw Object.assign(new Error(secret), { name: "PRIVATE_MARKER", code: "PRIVATE_MARKER" }); },
      ...[408, 409, 500, 503].map(status => () => Response.json({ errors: { project: secret } }, { status })),
      () => Response.redirect("https://untrusted.invalid", 307), () => new Response(secret, { status: 201 }),
      () => Response.json({ key: "TEST-123" }, { status: 202 }), () => Response.json({ key: "OTHER-1" }),
      () => Response.json({ key: "TEST-1", errors: { issuetype: secret } }), () => Response.json({ key: "TEST-2", data: secret.repeat(5000) }),
      () => Response.json({ key: "TEST-3", errors: {} }, { status: 400 }),
    ]) {
      const before = requests.mock.callCount();
      assert.equal(await execute(await compose("create_issue")), null);
      assert.equal(requests.mock.callCount(), before + 1);
    }
    assert.doesNotMatch(JSON.stringify(logs.mock.calls), /private[-_]marker|untrusted|OTHER|customfield_12345/i);
  });
  await t.test("reject unreviewed fields, unsafe storage, forged targets, disabled service and legacy proxies", async () => {
    const before = dispatched.length;
    const check = (kind: string, args: object) => execute({ ...signed, kind, composedRequest: { tool: kind, workspace, binding, args } });
    await assert.rejects(check("jira_update_issue", { issue_key: "TEST-1", fields: { update: { worklog: [] } } }));
    await assert.rejects(check("jira_update_issue", { issue_key: "TEST-1", fields: { customfield_1: { url: "https://other.example" } } }));
    await assert.rejects(check("confluence_add_comment", { page_id: "1", body: "<script>unsafe</script>" }));
    await assert.rejects(check("jira_add_watcher", { issue_key: "../2", account_id: "x" }));
    await assert.rejects(check("jira_request", {}));
    const legacy = (url: string) => execute({ ...signed, kind: "delete_attachment", composedRequest: {
      tool: "delete_attachment", method: "DELETE", args: { attachment_id: "7" }, url,
    } });
    await assert.rejects(legacy(`${workspace}/rest/api/3/attachment/8`));
    assert.equal(dispatched.length, before);
    await assert.rejects(legacy(`${workspace}/rest/api/3/attachment/7`));
    db.update(schema.serviceSettings).set({ enabled: false }).run();
    await assert.rejects(check("delete_attachment", { attachment_id: "7" }));
    db.update(schema.serviceSettings).set({ enabled: true }).run();
    await setJiraCredential("owner", { workspaceUrl: workspace, email: "other@example.org", apiToken });
    await assert.rejects(check("delete_attachment", { attachment_id: "7" }));
    assert.equal(dispatched.length, before);
  });
});
