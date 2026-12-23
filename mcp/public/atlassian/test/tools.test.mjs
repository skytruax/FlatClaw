import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { JiraApiClient } from "../build/jira-client.js";
import writes from "./writes.json" with { type: "json" };

const issue = { issue_key: "TEST-1" }, project = { project_key: "TEST" }, search = { jql: "project = TEST" };
const fields = { ...project, issue_type_id: "1" }, page = { page_id: "1" }, attachment = { attachment_id: "7" };
const reads = {
  get_issue: issue, search_issues: search, list_transitions: issue, approximate_issue_count: search,
  get_issue_type_fields: fields, list_issue_links: issue, list_link_types: {}, list_comments: issue,
  get_project: project, list_projects: {}, list_project_components: project, list_project_issue_types: project,
  list_project_statuses: project, list_project_versions: project, myself: {}, search_users: { query: "test" },
  list_assignable_users: issue, lookup_user_by_email: { email: "test@example.org" },
  list_issue_attachments: issue, get_attachment_metadata: attachment, download_attachment: attachment,
  jira_batch_get_changelogs: { issue_ids_or_keys: "TEST-1" }, jira_get_agile_boards: {}, jira_get_all_projects: {},
  jira_get_board_issues: { board_id: "1", ...search }, jira_get_create_fields: fields,
  jira_get_field_options: { field_id: "customfield_1", values_only: true }, jira_get_issue: { ...issue, use_display_names: true },
  jira_get_issue_dates: { ...issue, include_status_summary: true }, jira_get_issue_images: issue, jira_get_issue_watchers: issue,
  jira_get_link_types: {}, jira_get_project_components: project, jira_get_project_issue_types: project,
  jira_get_project_issues: project, jira_get_project_versions: project, jira_get_sprint_issues: { sprint_id: "1" },
  jira_get_sprints_from_board: { board_id: "1" }, jira_get_transitions: issue, jira_get_user_profile: { user_identifier: "me" },
  jira_get_worklog: issue, jira_search: search, jira_search_assignable_users: { ...issue, query: "test" }, jira_search_fields: {},
  jira_search_projects: { query: "test" }, confluence_get_attachments: { content_id: "1" }, confluence_get_comments: page,
  confluence_get_labels: page, confluence_get_page: page, confluence_get_page_children: { parent_id: "1" },
  confluence_get_page_diff: { ...page, from_version: 1, to_version: 2 }, confluence_get_page_history: { ...page, version: 1 },
  confluence_get_page_images: { content_id: "1" }, confluence_get_space_page_tree: { space_key: "TEST" },
  confluence_search: { query: "test" }, confluence_search_user: { query: "test" },
};

test("invalid OAuth snapshots never fall back to Basic or send credentials to a provider", async t => {
  const valid = { ok: true, auth: "oauth", binding: "f".repeat(64), workspace_url: "https://example.atlassian.net",
    cloud_id: "11223344-a1b2-3b33-c444-def123456789", access_token: "synthetic-token" };
  let data, requests = 0;
  t.mock.method(globalThis, "fetch", async input => {
    if (input !== "https://portal.example/api/internal/jira-token") requests++;
    return Response.json(data);
  });
  for (const override of [
    { email: "a@example.org", api_token: "not-authorized" }, { refresh_token: "never-forward" }, { cloud_id: "../example" },
    { workspace_url: "https://example.atlassian.net@other.example" }, { access_token: "unsafe\nheader" }, { binding: null },
  ]) {
    data = { ...valid, ...override };
    const c = new JiraApiClient("https://portal.example", "synthetic-cap");
    await assert.rejects(c.get("/rest/api/3/myself"));
  }
  assert.equal(requests, 0);
});

for (const auth of ["form", "oauth"]) test(`compiled stdio server with offline ${auth} bridge`, async t => {
  const client = new Client({ name: "offline", version: "1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ["test/offline.mjs"],
    env: { TEST_JIRA_AUTH: auth, CAPABILITY_TOKEN: "synthetic-cap", PORTAL_BASE_URL: "https://portal.example", JIRA_APPROVAL_TOOLS: "", JIRA_MCP_MODE: "catalog" } }));
  t.after(() => client.close());
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name).sort(), [...Object.keys(reads), ...Object.keys(writes), "jira_help", "jira_describe"].sort());
  assert.doesNotMatch(JSON.stringify(tools), /local_path|content_file|out_path|attachments_base64/);
  const call = (name, args) => client.callTool({ name, arguments: args });
  for (const [name, args] of Object.entries(reads)) await t.test(name, async () => {
    const r = await call(name, args);
    assert.ok(!r.isError, JSON.stringify(r));
    assert.doesNotMatch(JSON.stringify(r), /PENDING_HUMAN_APPROVAL|synthetic-/);
    const data = JSON.parse(r.content[0].text);
    if (name.endsWith("_images")) assert.equal(r.content[1].mimeType, "image/png");
    if (name === "jira_get_issue_dates") assert.equal(data.status_duration_ms.Open, 86400000);
    if (name === "jira_get_field_options") assert.deepEqual(data, ["Example"]);
    if (name === "jira_get_issue") assert.equal(data.fields.Points, 42);
    if (name === "confluence_get_page_diff") assert.match(data.diff, /-<p>First/);
    if (name === "confluence_get_space_page_tree") assert.equal(data.pages[1].depth, 1);
    if (name === "jira_get_board_issues") assert.equal(data.path, "/rest/agile/1.0/board/1/issue");
    if (auth === "oauth" && name === "confluence_get_labels") assert.equal(data.results[0].name, "test");
    if (auth === "oauth" && name === "confluence_get_page_children") assert.deepEqual(data.results, [{ id: "1", type: "page" }]);
    if (auth === "oauth" && name === "confluence_get_comments") assert.deepEqual(data.results.map(r => r.id), ["5", "6", "7"]);
  });
  await t.test("all writes compose concurrently, despite empty approval env", async () => {
    await Promise.all(Object.entries(writes).map(async ([name, [args]]) => {
      const r = await call(name, args);
      assert.ok(!r.isError, `${name}: ${JSON.stringify(r)}`);
      const envelope = JSON.parse(r.content[0].text);
      assert.equal(envelope.approval.service, "jira");
      assert.equal(envelope.approval.kind, name);
      assert.equal(envelope.composedRequest.tool, name);
      assert.equal(envelope.composedRequest.workspace, "https://example.atlassian.net");
      assert.equal(envelope.composedRequest.binding, "a".repeat(64));
      if (auth === "oauth" && name === "confluence_reply_to_comment") assert.equal(envelope.composedRequest.args.inline, true);
      assert.equal(envelope.status, "PENDING_HUMAN_APPROVAL");
      assert.equal(envelope.executed, false);
      assert.doesNotMatch(JSON.stringify(r), /synthetic-|Authorization|Bearer/);
    }));
  });
  await t.test("issue creation reviews canonical fields and refuses conflicting or malformed inputs", async () => {
    for (const name of ["create_issue", "jira_create_issue"]) {
      const args = { project_key: " test ", issue_type: 10022, summary: " Example " };
      const result = await call(name, { ...args, priority_name: "High", labels: "one, two", components: ["API", { id: 31 }],
        assignee: "accountid:acct", parent_key: "TEST-7", additional_fields: { fixVersions: ["2026", { id: "4" }], customfield_1: 0 } });
      assert.ok(!result.isError);
      assert.deepEqual(JSON.parse(result.content[0].text).composedRequest.args, {
        project_key: "TEST", issue_type: "10022", fields: { summary: "Example", priority: { name: "High" }, labels: ["one", "two"],
          components: [{ name: "API" }, { id: "31" }], assignee: { accountId: "acct" }, parent: { key: "TEST-7" },
          fixVersions: [{ name: "2026" }, { id: "4" }], customfield_1: 0 },
      });
      for (const change of [
        { project_key: "123" }, { issue_type: " " }, { issue_type: 1.5 }, { issue_type: "9".repeat(25) }, { summary: "a\nb" },
        { labels: ["two words"] }, { components: "api,,ops" }, { priority: "Low", priority_name: "High" },
        { parent_key: "0" }, { parent_key: "TEST-0" }, { components: Array(101).fill("API").join(",") },
        { assignee: "accountid:acct", assignee_account_id: null }, { parent_key: "TEST-7", additional_fields: { parent: "TEST-9" } },
        { additional_fields: '{"project":{"key":"OTHER"}}' }, { additional_fields: { issuetype: { id: "2" } } },
        { additional_fields: { summary: "private-marker" } }, { additional_fields: { priority: { id: "1", name: "High" } } },
        { additional_fields: { description: { type: "doc", content: [] } } }, { additional_fields: { customfield_1: { url: "private-marker" } } },
      ]) {
        const bad = await call(name, { ...args, ...change });
        assert.equal(bad.isError, true, name);
        assert.doesNotMatch(JSON.stringify(bad), /private-marker|PENDING_HUMAN_APPROVAL/);
      }
    }
  });
  await t.test("deny proxies, hostile IDs, uploads, redirects, credential echoes, oversized responses and forged approvals", async () => {
    for (const [name, args] of [
      ["jira_request", {}], ["jira_call", {}], ["attach_file_to_issue", {}], ["download_attachment", { ...attachment, out_path: "unsafe" }],
      ["jira_get_board_issues", { ...search, board_id: "../123" }], ["jira_get_issue", { issue_key: "https://other.example" }],
      ["confluence_get_page", { page_id: "https://other.example/wiki/pages/1" }], ["jira_add_comment", { ...issue, body: "text", attachments: [] }],
      ["jira_update_issue", { ...issue, fields: { attachments: "unsafe" } }], ["confluence_create_page", { ...writes.confluence_create_page[0], content_file: "unsafe" }],
      ["confluence_add_comment", { ...page, body: '<img src="https://other.example">' }], ["confluence_update_page_section", { ...page, heading_text: "Doc", new_content: "test" }],
      ...[400, 401, 402, 403, 404, 405].map(code => ["jira_get_issue", { issue_key: `TEST-${code}` }]),
    ]) {
      const r = await call(name, args);
      assert.equal(r.isError, true, name);
      assert.doesNotMatch(JSON.stringify(r), /private-marker|synthetic-token|PENDING_HUMAN_APPROVAL/);
    }
  });
});
