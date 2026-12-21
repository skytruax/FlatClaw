// npm run build, then node --test workspace.test.mjs. Set GOOGLE_WORKSPACE_PYTHON
// to the pinned venv's absolute interpreter path to also check its offline list.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { workspaceRead, workspaceRequest } from "./build/workspace.js";

const paging = { page_size: 7, page_token: "next" };
const window = { time_min_iso: "2026-03-01T08:00:00-05:00", time_max_iso: "2026-03-02T13:00:00Z" };
const times = { time_min: window.time_min_iso, time_max: window.time_max_iso };
const sheet = { spreadsheet_id: "sheet1" };
const doc = { document_id: "doc1", tab_id: "t.1" };
const file = { file_id: "file1" };
const taskList = { task_list_id: "list1" };

// Policy ID and public arguments, then the worker handler and arguments if different.
const mappings = [
  ["gmail_search", { query: "in:inbox" }, "search_gmail_messages", { query: "in:inbox", page_size: 20, include_headers: true }],
  ["gmail_search", { query: "is:read", max: 7, page_token: "next", include_spam_trash: false, include_headers: false },
    "search_gmail_messages", { query: "is:read", ...paging, include_headers: false }],
  ["gmail_get", { message_id: "m1", format: "metadata" }, "get_gmail_message_content"],
  ["gmail_get", { message_id: "m1", format: "full" }, "get_gmail_message_content"],
  ["gmail_get_thread", { thread_id: "t1" }, "get_gmail_thread_content"],
  ["gmail_list_labels", {}, "list_gmail_labels"],
  ["get_gmail_messages_content_batch", { message_ids: ["m1", "m2"], format: "full" }],
  ["get_gmail_threads_content_batch", { thread_ids: ["t1"] }],
  ["list_gmail_filters", {}],
  ["calendar_list_calendars", { page_token: "next" }, "list_calendars"],
  ["calendar_get_event", { calendar_id: "primary", event_id: "e1" }, "get_events", { calendar_id: "primary", event_id: "e1", detailed: true }],
  ["calendar_events", { time_min_iso: window.time_min_iso }, "get_events",
    { time_min: window.time_min_iso, time_max: "2026-03-08T13:00:00.000Z", max_results: 100, detailed: true }],
  ["calendar_events", { ...window, calendar_id: "team@example.test", q: "plan", page_token: "next", max: 7, single_events: false },
    "get_events", { ...times, calendar_id: "team@example.test", query: "plan", page_token: "next", max_results: 7, single_events: false, detailed: true }],
  ["calendar_freebusy", { ...window, calendar_ids: ["primary"] }, "query_freebusy", { ...times, calendar_ids: ["primary"] }],
  ["drive_ls", {}, "list_drive_items", { folder_id: "root", corpora: "user", page_size: 100 }],
  ["drive_ls", { drive_id: "shared" }, "list_drive_items", { folder_id: "shared", drive_id: "shared", corpora: "drive", page_size: 100 }],
  ["drive_ls", { drive_id: "shared", folder_id: "child", include_trashed: false, max: 7, page_token: "next", order_by: "name" },
    "list_drive_items", { drive_id: "shared", folder_id: "child", corpora: "drive", ...paging, order_by: "name" }],
  ["drive_search", { query: "a'b\\c", mime_type: "text/plain", q: "starred = true", max: 7, page_token: "next", order_by: "name" },
    "search_drive_files", { query: "trashed = false and fullText contains 'a\\'b\\\\c' and (starred = true) and mimeType = 'text/plain'", ...paging, corpora: "user", order_by: "name" }],
  ["drive_search", { drive_id: "shared" }, "search_drive_files", { query: "trashed = false", drive_id: "shared", corpora: "drive", page_size: 50 }],
  ["list_shared_drives", { query: "name contains 'team'", ...paging }, "list_drive_items", { query: "name contains 'team'", ...paging, resource_type: "shared_drives" }],
  ["get_drive_file_content", file],
  ["get_drive_file_permissions", file],
  ["check_drive_file_public_access", { file_name: "notes", drive_id: "shared" }],
  ["docs_get", { doc_id: "doc1", tab_id: "t.1" }, "get_doc_content", doc],
  ["get_doc_as_markdown", doc, "get_doc_as_markdown", { ...doc, include_comments: false }],
  ["inspect_doc_structure", { ...doc, preview_chars: 0 }, "inspect_doc_structure", { ...doc, preview_chars: 0, detailed: true }],
  ["debug_table_structure", { ...doc, table_index: 0 }],
  ["sheets_get_metadata", sheet, "get_spreadsheet_info"],
  ["sheets_read", { ...sheet, range: "Sheet 1!A1:B3", dimension: "ROWS", value_render: "FORMATTED_VALUE", include_grid_data: false },
    "read_sheet_values", { ...sheet, range_name: "Sheet 1!A1:B3" }],
  ["list_sheet_tables", sheet],
  ["contacts_list", { max: 7, page_token: "next" }, "list_contacts", { ...paging, sort_order: "LAST_MODIFIED_DESCENDING" }],
  ["contacts_search", { query: "Car", source: "other", max: 5 }, "search_contacts", { query: "Car", source: "other", page_size: 5 }],
  ["contacts_get", { resource_name: "people/c1" }, "get_contact", { contact_id: "people/c1" }],
  ["list_contact_groups", paging],
  ["get_contact_group", { group_id: "g1", max_members: 5 }],
  ["get_presentation", { presentation_id: "p1", page_id: "slide" }, "get_presentation", { presentation_id: "p1", page_id: "slide", action: "page" }],
  ["get_presentation", { presentation_id: "p1", action: "layouts" }],
  ["get_form", { form_id: "f1" }],
  ["get_form_response", { form_id: "f1", response_id: "r1" }],
  ["list_form_responses", { form_id: "f1", ...paging }],
  ["list_spaces", { ...paging, space_type: "DIRECT_MESSAGE" }, "list_spaces", { ...paging, space_type: "dm" }],
  ["list_spaces", { space_type: "SPACE" }, "list_spaces", { space_type: "room" }],
  ["get_messages", { space_id: "spaces/abc", ...paging, order_by: "createTime DESC", message_filter: "thread.name = spaces/abc/threads/123" }],
  ["search_messages", { query: "plan", max_spaces: 2 }, "search_messages", { query: "plan", max_spaces: 2, page_size: 50 }],
  ["search_messages", { space_id: "room", time_filter: 'createTime > "2026-03-01T13:00:00Z"', page_size: 5 }],
  ["list_task_lists", paging, "list_task_lists", { max_results: 7, page_token: "next" }],
  ["get_task_list", taskList],
  ["list_tasks", { ...taskList, max_results: 7, page_token: "next", show_completed: false, show_assigned: true,
    show_deleted: false, show_hidden: true, due_min: times.time_min, due_max: times.time_max,
    completed_min: times.time_min, completed_max: times.time_max, updated_min: times.time_min }],
  ["get_task", { ...taskList, task_id: "task1" }],
];
const policies = new Set(mappings.map(([tool]) => tool));
const native = [
  ["drive_ls", { q: "starred = true" }], ["drive_ls", { include_trashed: true }],
  ["get_drive_file_content", { ...file, encoding: "base64" }], ["get_drive_file_content", { ...file, export_format: "txt" }],
  ["get_drive_file_permissions", { ...file, page_size: 2 }], ["check_drive_file_public_access", { file_name: "notes", page_token: "" }],
  ["get_drive_file_permissions", { ...file, page_token: "next" }], ["check_drive_file_public_access", { file_name: "notes", page_size: 2 }],
  ["sheets_read", { ...sheet, range: "A1", dimension: "COLUMNS" }], ["sheets_read", { ...sheet, range: "A1", include_grid_data: true }],
  ["sheets_read", { ...sheet, range: "A1", value_render: "FORMULA" }], ["sheets_read", { ...sheet, range: "A1", value_render: "UNFORMATTED_VALUE" }],
  ["gmail_get", { message_id: "m1", format: "minimal" }], ["gmail_get", { message_id: "m1", format: "raw" }],
  ["gmail_search", { query: "x", include_spam_trash: true }], ["calendar_events", { event_type: "focusTime" }],
  ["calendar_freebusy", { ...window, timezone: "UTC" }], ["list_form_responses", { form_id: "f1", filter: "" }],
  ["list_spaces", { space_type: "GROUP_CHAT" }], ["list_spaces", { space_id: "room", page_token: "next" }],
  ["search_messages", { query: "x", page_token: "next" }],
];

test("read translations preserve filters, defaults and explicit false; native-only options stay on Node", () => {
  assert.equal(policies.size, 40);
  for (const [tool, args, name = tool, expected = args] of mappings) {
    assert.deepEqual(workspaceRequest(tool, args), { name, arguments: expected }, tool);
    assert.equal(workspaceRequest(tool, { ...args, user_google_email: "alternate@example.test" }), null, tool);
  }
  for (const [tool, args] of native) assert.equal(workspaceRequest(tool, args), undefined, tool);
});

test("invalid reads cannot dispatch to the worker or fall back to REST", () => {
  for (const [tool, args] of [
    ["gmail_get", { message_id: "m1", full: true }], ["gmail_get", { message_id: "m1", format: "other" }],
    ["gmail_get_thread", { thread_id: "file:///tmp/x" }], ["gmail_search", { query: "x", max: 0 }],
    ["get_gmail_messages_content_batch", { message_ids: Array(26).fill("m1") }],
    ["calendar_get_event", { event_id: "" }], ["calendar_events", { time_min_iso: "not-a-date" }],
    ["calendar_events", { page_token: "next" }], ["calendar_freebusy", { ...window, calendar_ids: Array(51).fill("primary") }],
    ["drive_search", { query: "'".repeat(10000) }], ["drive_ls", { folder_id: "a..b" }],
    ["list_shared_drives", { resource_type: "items" }], ["sheets_read", { ...sheet, range_name: "A1" }],
    ["get_presentation", { presentation_id: "p1", action: "markup" }], ["get_presentation", { presentation_id: "p1", action: "delete" }],
    ["search_messages", {}], ["list_tasks", { ...taskList, page_size: 7 }], ["list_gmail_filters", { python: "/tmp/not-a-worker" }],
  ]) assert.equal(workspaceRequest(tool, args), null, tool);
});

async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), "google-mcp-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const python = process.env.GOOGLE_WORKSPACE_PYTHON;
test("a relative interpreter is not resolved from PATH or allowed to request a grant", async t => {
  const workspaceGrant = t.mock.fn();
  try {
    process.env.GOOGLE_WORKSPACE_PYTHON = "python";
    const result = await workspaceRead({ workspaceGrant }, "gmail_list_labels", {});
    assert.ok(result.isError);
    assert.equal(workspaceGrant.mock.callCount(), 0);
  } finally {
    if (python === undefined) delete process.env.GOOGLE_WORKSPACE_PYTHON;
    else process.env.GOOGLE_WORKSPACE_PYTHON = python;
  }
});

test("pinned worker advertises exactly the audited 44 reads and accepts the translated schemas", {
  skip: python === undefined && "Set GOOGLE_WORKSPACE_PYTHON to also check the installed reader",
}, async t => {
  assert.ok(isAbsolute(python));
  const home = await temp(t);
  const output = execFileSync(python, ["-I", "-B", "workspace.py"], {
    cwd: new URL(".", import.meta.url), env: { HOME: home, TMPDIR: home, LANG: "C.UTF-8", PATH: "/usr/bin:/bin" },
    input: JSON.stringify({ action: "list" }), encoding: "utf8", timeout: 30000,
  });
  const { tools } = JSON.parse(output);
  assert.equal(tools.length, 44);
  const schemas = new Map(tools.map(t => [t.name, t.inputSchema]));
  // The remaining lookup families already have Drive policies. They are NOT
  // extra entry points, even though the worker knows these names.
  const unmapped = ["list_docs_in_folder", "search_docs", "list_spreadsheets", "list_document_comments",
    "list_presentation_comments", "list_spreadsheet_comments"];
  const handlers = new Set(mappings.map(([tool, , name = tool]) => name));
  assert.deepEqual([...schemas.keys()].sort(), [...handlers, ...unmapped].sort());
  for (const [name, schema] of schemas) {
    assert.equal(schema.additionalProperties, false, name);
    assert.ok(!("user_google_email" in schema.properties), name);
    if (!policies.has(name)) assert.equal(workspaceRequest(name, {}), undefined, name);
  }
  assert.ok(!("full" in schemas.get("get_gmail_message_content").properties));
  const validator = new AjvJsonSchemaValidator();
  for (const [tool, args] of mappings) {
    const request = workspaceRequest(tool, args);
    const result = validator.getValidator(schemas.get(request.name))(request.arguments);
    assert.ok(result.valid, `${tool}: ${result.errorMessage}`);
  }
});

// Run an executable stub instead of Python, exercising the actual spawn, stdin,
// clean environment and one-shot process lifecycle. Only synthetic grants exist.
const stub = `#!${process.execPath}
import assert from 'node:assert/strict';
assert.deepEqual(process.argv.slice(2), ['-I', '-B', ${JSON.stringify(fileURLToPath(new URL("workspace.py", import.meta.url)))}]);
assert.deepEqual({...process.env}, { HOME: process.cwd(), TMPDIR: process.cwd(), LANG: 'C.UTF-8', PATH: '/usr/bin:/bin' });
let data = '';
for await (const chunk of process.stdin) data += chunk;
const input = JSON.parse(data);
assert.deepEqual(Object.keys(input).sort(), ['accessToken', 'action', 'arguments', 'identity', 'name', 'scope']);
const { name, arguments: args, identity, scope, accessToken } = input;
assert.equal(input.action, 'call');
const n = identity.match(/^member(\\d+)@example\\.test$/)[1];
assert.equal(scope, 'fixture-scope-' + n);
assert.equal(accessToken, 'fixture-token/+' + n + '=');
assert.ok(!('user_google_email' in args));
process.stderr.write('private diagnostic ' + accessToken);
let text = JSON.stringify({ identity, name, args, home: process.cwd() });
switch (args.form_id) {
  case 'broken': process.stdout.write('invalid json ' + accessToken); break;
  case 'unsupported': console.log(JSON.stringify({content: [{type:'image', data: 'raw'}]})); break;
  case 'failed': process.exitCode = 1; break;
  case 'leak': text = accessToken; break;
  case 'encoded': text = encodeURIComponent(accessToken); break;
  case 'oversized': text = 'x'.repeat(2 * 1024 * 1024); break;
}
console.log(JSON.stringify({ isError: false, content: [{type:'text', text}] }));
`;

async function server(t, mode = "off", grants = []) {
  const dir = await temp(t);
  const executable = join(dir, "reader.mjs");
  await writeFile(executable, stub, { mode: 0o700 });
  const init = `
    let calls = 0;
    globalThis.fetch = async (url, options) => {
      if (url !== 'https://portal.test/api/internal/oauth/google/token' || options.redirect !== 'error' ||
          options.cache !== 'no-store' || options.headers.Authorization !== 'Bearer fixture-cap') process.exit(91);
      const override = ${JSON.stringify(grants)}[calls++];
      if (override === 'revoked') return Response.json({ok:false, error:'private diagnostic'}, {status:403});
      return Response.json({ok:true, access_token:'fixture-token/+' + calls + '=', scope:'fixture-scope-' + calls,
        identity:'member' + calls + '@example.test', expires_at:'2099-01-01T00:00:00Z', ...override});
    };
    await import(${JSON.stringify(new URL("build/index.js", import.meta.url).href)});`;
  const client = new Client({ name: "offline", version: "1" });
  const transport = new StdioClientTransport({
    command: process.execPath, args: ["--input-type=module", "-e", init], stderr: "pipe", cwd: dir,
    env: { HOME: dir, TMPDIR: dir, GOOGLE_MCP_MODE: mode, GOOGLE_MCP_MANAGED: "true", GOOGLE_MCP_TOOLSET: "full",
      GOOGLE_WORKSPACE_PYTHON: executable, GOOGLE_APPROVAL_TOOLS: "", PORTAL_BASE_URL: "https://portal.test",
      CAPABILITY_TOKEN: "fixture-cap", USER_GOOGLE_EMAIL: "ignored@example.test", GOOGLE_APPLICATION_CREDENTIALS: "never-inherit" },
  });
  let stderr = "";
  transport.stderr.on("data", chunk => { stderr += chunk; });
  t.after(async () => {
    await client.close();
    assert.doesNotMatch(stderr, /fixture-token|fixture-cap|private diagnostic/);
  });
  await client.connect(transport);
  async function call(tool, args) {
    const params = mode === "catalog" ? { name: "google_call", arguments: { tool, args } } : { name: tool, arguments: args };
    const reply = await client.request({ method: "tools/call", params }, CallToolResultSchema);
    assert.doesNotMatch(JSON.stringify(reply), /fixture-cap|fixture-token|private diagnostic|ignored@example/);
    return reply;
  }
  return { client, call, dir };
}

test("compiled managed MCP schemas cover the mapped reads, not Python aliases or writes", async t => {
  const { client, call, dir } = await server(t);
  const { tools } = await client.listTools();
  const schemas = new Map(tools.map(t => [t.name, t.inputSchema]));
  for (const name of ["drive_upload", "drive_download", "start_google_auth", "get_drive_file_download_url", "get_events", "list_drive_items"]) {
    assert.ok(!schemas.has(name), name);
  }
  for (const [tool, schema] of schemas) {
    assert.ok(!("user_google_email" in schema.properties), tool);
    if (!policies.has(tool)) assert.equal(workspaceRequest(tool, {}), undefined, tool);
  }
  const validator = new AjvJsonSchemaValidator();
  const cases = [...mappings, ...native];
  for (const [tool, args] of cases) {
    assert.ok(schemas.has(tool), tool);
    const check = validator.getValidator(schemas.get(tool))(args);
    assert.ok(check.valid, `${tool}: ${check.errorMessage}`);
  }
  for (const tool of policies) {
    const covered = cases.filter(([id]) => id === tool).flatMap(([, args]) => Object.keys(args));
    assert.deepEqual(new Set(covered), new Set(Object.keys(schemas.get(tool).properties)), tool);
  }
  const homes = new Set();
  let count = 0;
  for (const [tool, args, name = tool, expected = args] of mappings) {
    const reply = await call(tool, args);
    assert.ok(!reply.isError, `${tool}: ${reply.content[0].text}`);
    const { home, ...request } = JSON.parse(reply.content[0].text);
    assert.deepEqual(request, { name, args: expected, identity: `member${++count}@example.test` }, tool);
    homes.add(home);
  }
  assert.equal(homes.size, count);
  assert.deepEqual(await readdir(dir), ["reader.mjs"]);
});

test("catalog dispatch rechecks revocation, rejects selectors and only proposes writes", async t => {
  const rejected = ["revoked", { scope: null }, { identity: null }, { identity: "not-an-email" }, { scope: " " }, { access_token: "invalid bearer" }];
  const { call } = await server(t, "catalog", [{}, ...rejected]);
  const form = { form_id: "f1" };
  for (const extra of [{ user_google_email: "other@example.test" }, { identity: "other@example.test" }, { accessToken: "other" },
    { worker: "/tmp/other" }, { GOOGLE_WORKSPACE_PYTHON: "/tmp/other" }]) {
    assert.ok((await call("get_form", { ...form, ...extra })).isError);
  }
  assert.ok((await call("get_events", {})).isError);
  assert.ok((await call("calendar_get_event", { event_id: "" })).isError);
  assert.equal(JSON.parse((await call("get_form", form)).content[0].text).identity, "member1@example.test");
  for (const _ of rejected) {
    const denied = await call("get_form", form);
    assert.ok(denied.isError);
    assert.match(denied.content[0].text, /Reconnect/);
  }
  const mail = { to: "recipient@example.test", subject: "Fixture", body: "Draft only" };
  assert.ok((await call("gmail_send", { ...mail, from_email: "other@example.test" })).isError);
  const proposal = JSON.parse((await call("gmail_send", mail)).content[0].text);
  assert.equal(proposal.status, "PENDING_HUMAN_APPROVAL");
  assert.equal(proposal.executed, false);
  assert.equal(proposal.approval.kind, "gmail_send");
  const account = `member${rejected.length + 2}@example.test`;
  assert.equal(proposal.composedRequest.account, account);
  assert.ok(Buffer.from(proposal.composedRequest.json.raw, "base64url").toString().startsWith(`From: ${account}\r\n`));
  assert.equal(JSON.parse((await call("get_form", form)).content[0].text).identity, `member${rejected.length + 3}@example.test`);
});

test("worker failure, invalid output, excessive size or a reflected bearer never triggers REST", async t => {
  const { call } = await server(t);
  for (const form_id of ["broken", "unsupported", "failed", "leak", "encoded", "oversized"]) {
    const reply = await call("get_form", { form_id });
    assert.ok(reply.isError, form_id);
    assert.match(reply.content[0].text, /reader unavailable/);
  }
  const next = await call("get_form", { form_id: "ok" });
  assert.equal(JSON.parse(next.content[0].text).identity, "member7@example.test");
});
