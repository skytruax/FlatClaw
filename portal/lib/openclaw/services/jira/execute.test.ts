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
  t.mock.method(globalThis, "fetch", async (url: string | URL, init: RequestInit) => {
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
    await execute(run);
    assert.equal(dispatched.length, before + 1);
    const call = dispatched.at(-1)!;
    assert.equal(call.method, method);
    assert.equal(call.url.pathname, path);
    if (kind === "jira_add_watcher") assert.equal(JSON.parse(call.body), "acct");
    if (kind === "jira_add_comment") assert.equal(JSON.parse(call.body).public, false);
    if (kind === "jira_update_issue") assert.equal(JSON.parse(call.body).fields.description.type, "doc");
    if (kind === "confluence_update_page_section") {
      assert.equal(JSON.parse(call.body).version.number, 5);
      assert.equal(JSON.parse(call.body).body.value, "<h2>Intro</h2><p>New</p>\n<ac:layout><h2>Keep</h2></ac:layout>");
    }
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
