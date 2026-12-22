import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { googleAdditionalReadFixtures } from "./additional-read-fixtures";
import { googleAdditionalReads } from "./additional-reads";
import { googleMutation, replayGoogleMutation } from "./replay";

const key = "sample";
// Reference families, not a claim of every optional parameter. A single
// native Drive comments handler covers all three Workspace file types.
const equivalents: Record<string, string> = {
  batch_modify_gmail_message_labels: "gmail_batch_modify gmail_modify_thread", batch_update_doc: "docs_batch_update",
  copy_drive_file: "drive_copy", create_doc: "docs_create", create_drive_folder: "drive_mkdir", create_sheet: "sheets_add_tab manage_sheet_tab",
  create_spreadsheet: "sheets_create", draft_gmail_message: "gmail_create_draft gmail_update_draft gmail_delete_draft gmail_list_drafts",
  find_and_replace_doc: "docs_replace_all", get_contact: "contacts_get", get_doc_content: "docs_get", get_drive_shareable_link: "drive_get",
  get_events: "calendar_events calendar_get_event", get_gmail_attachment_content: "gmail_get_attachment", get_gmail_message_content: "gmail_get",
  get_gmail_thread_content: "gmail_get_thread", get_spreadsheet_info: "sheets_get_metadata", list_calendars: "calendar_list_calendars",
  list_contacts: "contacts_list", list_docs_in_folder: "drive_ls", list_document_comments: "list_drive_comments", list_drive_items: "drive_ls list_shared_drives",
  list_gmail_labels: "gmail_list_labels", list_presentation_comments: "list_drive_comments", list_spreadsheet_comments: "list_drive_comments",
  list_spreadsheets: "drive_search", manage_contact: "contacts_create contacts_update contacts_delete contacts_photo",
  manage_document_comment: "manage_drive_comment", manage_event: "calendar_create_event calendar_update_event calendar_delete_event calendar_move_event calendar_respond",
  manage_presentation_comment: "manage_drive_comment", manage_spreadsheet_comment: "manage_drive_comment", modify_gmail_message_labels: "gmail_modify",
  modify_sheet_values: "sheets_update sheets_clear sheets_batch_update", query_freebusy: "calendar_freebusy", read_sheet_values: "sheets_read",
  search_contacts: "contacts_search", search_docs: "drive_search", search_drive_files: "drive_search", search_gmail_messages: "gmail_search",
  send_gmail_message: "gmail_send gmail_send_draft",
};
const exact = `append_table_rows batch_update_form batch_update_presentation check_drive_file_public_access create_drive_file create_form
create_presentation create_reaction create_table_with_data debug_table_structure download_chat_attachment export_doc_to_pdf format_sheet_range
get_contact_group get_doc_as_markdown get_drive_file_content get_drive_file_permissions get_form get_form_response get_gmail_messages_content_batch
get_gmail_threads_content_batch get_messages get_presentation get_task get_task_list import_to_google_doc import_to_google_sheets import_to_google_slides
insert_doc_elements insert_doc_image inspect_doc_structure list_contact_groups list_form_responses list_gmail_filters list_sheet_tables list_spaces
list_task_lists list_tasks manage_calendar manage_conditional_formatting manage_contact_group manage_contacts_batch manage_doc_tab manage_drive_access
manage_focus_time manage_gmail_filter manage_gmail_label manage_named_range manage_out_of_office manage_sheet_tab manage_task manage_task_list
modify_doc_text move_sheet_rows render_page_to_image resize_sheet_dimensions search_messages send_message set_drive_file_permissions set_publish_settings
update_doc_headers_footers update_drive_file update_paragraph_style`.split(/\s+/);
const mail = { to: "recipient@example.org", subject: "sample", body: "text" };
const file = { file_id: key };
const sheet = { spreadsheet_id: key };
const range = { sheetId: 0, startRowIndex: 0, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: 1 };
const doc = { document_id: key };
const task = { task_list_id: key };
const person = { resource_name: "people/c1" };
const times = { start_iso: "2026-01-01T10:00:00Z", end_iso: "2026-01-01T11:00:00Z" };
const reads = {
  ...googleAdditionalReadFixtures,
  gmail_search: { query: key }, gmail_get: { message_id: key }, gmail_get_thread: { thread_id: key },
  gmail_list_labels: {}, gmail_list_drafts: {}, gmail_get_attachment: { message_id: key, attachment_id: key },
  calendar_list_calendars: {}, calendar_events: {}, calendar_get_event: { event_id: key },
  calendar_freebusy: { time_min_iso: times.start_iso, time_max_iso: times.end_iso },
  drive_ls: {}, drive_search: { query: key }, drive_get: file, docs_get: { doc_id: key }, docs_get_raw: { doc_id: key },
  sheets_read: { ...sheet, range: "A1" }, sheets_get_metadata: sheet, contacts_list: {}, contacts_search: { query: key },
  contacts_get: person, contacts_me: {}, contacts_list_directory: { query: key },
};
const writes: Record<string, Record<string, unknown>> = {
  gmail_send: mail, gmail_create_draft: mail, gmail_update_draft: { ...mail, draft_id: key }, gmail_send_draft: { draft_id: key },
  gmail_delete_draft: { draft_id: key }, gmail_modify: { message_id: key, add: ["STARRED"] }, gmail_batch_modify: { message_ids: [key], add: ["UNREAD"] },
  gmail_modify_thread: { thread_id: key, labels: { addLabelIds: ["STARRED"] } }, gmail_create_label: { name: key },
  gmail_trash: { message_ids: [key, "two"] }, gmail_untrash: { message_ids: [key, "two"] }, manage_gmail_label: { label_id: key, action: "update", name: key },
  manage_gmail_filter: { action: "create", criteria: { subject: key }, filter_action: { addLabelIds: ["STARRED"] } },
  calendar_create_event: { summary: key, ...times }, calendar_update_event: { event_id: key, summary: key }, calendar_delete_event: { event_id: key },
  calendar_respond: { event_id: key, response: "accepted" }, manage_calendar: { action: "create", summary: key }, calendar_move_event: { event_id: key, destination_calendar_id: key },
  manage_focus_time: { action: "create", start_time: times.start_iso, end_time: times.end_iso }, manage_out_of_office: { action: "create", start_time: times.start_iso, end_time: times.end_iso },
  drive_copy: file, drive_move: { ...file, new_parent_id: "parent" }, drive_rename: { ...file, name: key }, drive_mkdir: { name: key }, drive_trash: file, drive_delete: file,
  drive_share: { ...file, email: mail.to, role: "reader" }, drive_unshare: { ...file, permission_id: key },
  create_drive_file: { file_name: key, content: "test upload" }, update_drive_file: { ...file, starred: false }, manage_drive_access: { ...file, action: "grant", share_with: mail.to },
  set_drive_file_permissions: { ...file, writers_can_share: false }, manage_drive_comment: { ...file, action: "reply", comment_id: key, comment_content: "hello" },
  docs_create: { title: key, body: "first paragraph", parent_folder_id: key }, docs_append: { doc_id: key, text: "hello" }, docs_replace_all: { doc_id: key, find: "a", replace: "b" },
  docs_batch_update: { doc_id: key, requests: [{ insertText: { text: key, location: { index: 1 } } }] },
  modify_doc_text: { ...doc, tab_id: "t.1", start_index: 1, end_index: 7, text: "text", bold: true }, manage_doc_tab: { ...doc, action: "create", title: key },
  update_paragraph_style: { ...doc, start_index: 1, end_index: 2, heading_level: 1 }, insert_doc_elements: { ...doc, index: 1, element_type: "list", items: ["one", "two"] },
  insert_doc_image: { ...doc, index: 1, file_id: key }, create_table_with_data: { ...doc, index: 1, table_data: [["a", "b"], ["1", "2"]] },
  update_doc_headers_footers: { ...doc, section_type: "header", content: key }, import_to_google_doc: { file_name: key, source_format: "txt", content: "test" }, export_doc_to_pdf: doc,
  sheets_create: { title: key }, sheets_update: { ...sheet, range: "Sheet 1!A1:B1", values: [[1, 2]] }, sheets_add_tab: { ...sheet, title: key },
  sheets_append: { ...sheet, range: "A1", values: [[1]] }, sheets_clear: { ...sheet, range: "A1" }, sheets_batch_update: { ...sheet, requests: [{ addSheet: { properties: { title: key } } }] },
  append_table_rows: { ...sheet, table_id: key, values: [[1, true, null]] }, format_sheet_range: { ...sheet, range, bold: true },
  manage_conditional_formatting: { ...sheet, sheet_id: 0, action: "delete", rule_index: 0 }, manage_named_range: { ...sheet, action: "create", name: key, range },
  manage_sheet_tab: { ...sheet, sheet_id: 0, action: "update", hidden: true }, resize_sheet_dimensions: { ...sheet, sheet_id: 0, dimension: "ROWS", start: 1, end: 2, action: "auto" },
  move_sheet_rows: { ...sheet, source_sheet_id: 0, destination_sheet_id: 1, start_row: 1, end_row: 2, destination_row: 3 }, import_to_google_sheets: { file_name: key, source_format: "csv", content: "1,2" },
  contacts_create: { given_name: key }, contacts_update: { ...person, etag: key, given_name: key }, contacts_delete: person, contacts_photo: { ...person, action: "delete" },
  manage_contact_group: { action: "modify_members", group_id: key, add_contact_ids: [person.resource_name] }, manage_contacts_batch: { action: "create", contacts: [{ names: [{ givenName: key }] }] },
  create_presentation: { title: key }, batch_update_presentation: { presentation_id: key, requests: [{ createSlide: {} }] }, import_to_google_slides: { file_name: key, source_format: "pptx", base64_content: "AQID" },
  create_form: { title: key }, batch_update_form: { form_id: key, requests: [{ deleteItem: { location: { index: 0 } } }] }, set_publish_settings: { form_id: key, is_published: false },
  send_message: { space_id: "room", message_text: key }, create_reaction: { message_id: "spaces/room/messages/msg", emoji_unicode: "\u2764" },
  manage_task: { ...task, action: "move", task_id: key, destination_task_list: "other" }, manage_task_list: { action: "clear_completed", task_list_id: key },
};

// Run the compiled binary with zero network and an isolated fake vault.
const fixture = `
globalThis.fetch = async (url, init) => {
  const { hostname, pathname } = new URL(url);
  const auth = new Headers(init.headers).get('authorization');
  if (init.redirect !== 'error') throw new Error('redirect enabled');
  if (url === 'https://portal.example/api/internal/oauth/google/token' && auth === 'Bearer offline') {
    return Response.json({ok:true, access_token:'test-bearer', identity:'fixture@example.org'});
  }
  if (hostname === 'lh3.googleusercontent.com' && !auth) return new Response('image',{headers:{'content-type':'image/png'}});
  if (!hostname.endsWith('.googleapis.com') || auth !== 'Bearer test-bearer') throw new Error('unsafe dispatch');
  if (pathname === '/calendar/v3/freeBusy' && init.method === 'POST') return Response.json({});
  if (init.method !== 'GET') throw new Error('unexpected mutation');
  if (pathname.endsWith('/drafts/sample')) return Response.json({message:{raw:Buffer.from('From: alias@example.org\\r\\nTo: recipient@example.org\\r\\n\\r\\nTest').toString('base64url')}});
  if (pathname.endsWith('/thumbnail')) return Response.json({contentUrl:'https://lh3.googleusercontent.com/sample'});
  if (pathname === '/v1/spaces/room/messages/msg') return Response.json({attachment:[{attachmentDataRef:{resourceName:'sample'}}]});
  if (hostname === 'docs.googleapis.com') return Response.json({revisionId:'revision',tabs:[{tabProperties:{tabId:'t.1'},documentTab:{
    documentStyle:{defaultHeaderId:'head'},headers:{head:{content:[{endIndex:4}]}},body:{content:[{startIndex:1,endIndex:8,paragraph:{elements:[{textRun:{content:'sample',textStyle:{bold:true}}}]}}]}
  }}]});
  return Response.json({});
};
await import(${JSON.stringify(pathToFileURL(resolve("../mcp/public/google-workspace/build/index.js")).href)});`;

test("managed Google catalog, per-call approvals and safe replay", async t => {
  process.env.PORTAL_DB_PATH = ":memory:";
  await import("../google.plugin");
  const { getManagedMcpService } = await import("../../managed-mcp");
  const svc = getManagedMcpService("google")!;
  const env = svc.buildExtraEnv!();
  const client = new Client({ name: "offline", version: "1" });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ["--input-type=module", "-e", fixture], env: {
    ...env, GOOGLE_MCP_TOOLSET: "full", GOOGLE_MCP_MODE: "off", GOOGLE_APPROVAL_TOOLS: "", PORTAL_BASE_URL: "https://portal.example", CAPABILITY_TOKEN: "offline",
  } }));
  const inventory = (await client.listTools()).tools.map(tool => tool.name);
  assert.deepEqual(inventory.sort(), svc.toolGroups!.flatMap(group => group.tools).filter(n => !svc.flatcodeDeniedTools?.includes(n)).sort());
  assert.deepEqual(env.GOOGLE_APPROVAL_TOOLS.split(",").sort(), Object.keys(writes).sort());
  assert.deepEqual(inventory, [...Object.keys(writes), ...Object.keys(reads)].sort());
  assert.deepEqual([...googleAdditionalReads].sort(), Object.keys(googleAdditionalReadFixtures).sort());
  t.diagnostic(`${inventory.length} managed tools including ${Object.keys(writes).length} mandatory approvals`);
  await t.test("reference families map to real handlers without padding the inventory", () => {
    // OAuth stays in Portal; downloads are inline rather than delegated URLs.
    const omitted = ["start_google_auth", "get_drive_file_download_url"];
    assert.equal(new Set([...exact, ...Object.keys(equivalents), ...omitted]).size, 105);
    for (const tool of [...exact, ...Object.values(equivalents).flatMap(names => names.split(" "))]) assert.ok(inventory.includes(tool), tool);
    t.diagnostic(`${exact.length} exact names, ${Object.keys(equivalents).length} equivalent families, ${omitted.length} intentionally omitted`);
  });
  const call = (name: string, args: Record<string, unknown>) => client.request({ method: "tools/call", params: { name, arguments: args } }, CallToolResultSchema);
  await t.test("all reads execute without writes", async () => {
    for (const [name, args] of Object.entries(reads)) {
      const result = await call(name, args);
      assert.ok(!result.isError, `${name}: ${JSON.stringify(result)}`);
      assert.doesNotMatch(JSON.stringify(result), /offline|test-bearer|PENDING_HUMAN_APPROVAL/);
      if (name === "get_doc_as_markdown") assert.match(JSON.stringify(result), /\*\*sample\*\*/);
      if (name === "render_page_to_image") assert.equal(result.content[0].type, "image");
    }
  });
  await t.test("concurrent mutations only compose, then replay with fresh credentials", async t => {
    const replay = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
      assert.equal(init.redirect, "error");
      assert.equal(new Headers(init.headers).get("authorization"), "Bearer refreshed");
      if (url.includes("/upload/")) assert.match(Buffer.from(init.body as Buffer).toString(), /multipart|Content-Type: application\/json/);
      return new Response(null, { status: 204 });
    });
    await Promise.all(Object.entries(writes).map(async ([name, args]) => {
      const result = await call(name, args);
      assert.ok(!result.isError, `${name}: ${JSON.stringify(result)}`);
      const block = result.content[0];
      assert.equal(block.type, "text");
      assert.doesNotMatch(block.text, /test-bearer|Bearer offline/);
      const envelope = JSON.parse(block.text);
      assert.equal(envelope.status, "PENDING_HUMAN_APPROVAL", name);
      assert.equal(envelope.approval.kind, name);
      const action = googleMutation(name, envelope.composedRequest);
      assert.equal(action.account, "fixture@example.org");
      await assert.rejects(replayGoogleMutation(action, { accessToken: "wrong", identity: "other@example.org" }));
      await replayGoogleMutation(action, { accessToken: "refreshed", identity: "fixture@example.org" });
      if (name === "modify_doc_text") assert.match(JSON.stringify(action.json), /deleteContentRange.*insertText.*updateTextStyle.*t\.1/);
      if (name === "update_doc_headers_footers") assert.deepEqual(action.json?.writeControl, { requiredRevisionId: "revision" });
      if (name === "manage_task") assert.match(action.url, /\/tasks\/sample\/move\?destinationTasklist=other/);
    }));
    assert.equal(replay.mock.callCount(), Object.keys(writes).length);
  });
  await t.test("reject unsafe inputs and forged approval destinations", async () => {
    const invalid: [string, Record<string, unknown>][] = [
      ["list_spaces", { user_google_email: mail.to }], ["get_form", { form_id: "../other" }], ["gmail_send", { ...mail, from_email: mail.to }],
      ["gmail_send", { ...mail, to: "a@example.org\r\nFrom: other@example.org" }], ["gmail_send", { ...mail, attachments: [{ filename: "f", path: "/etc/f" }] }],
      ["create_drive_file", { file_name: key, fileUrl: "https://example.org/" }], ["get_messages", { space_id: "rooms/1" }],
      ["batch_update_presentation", { presentation_id: key, requests: [{ createImage: { url: "https://example.org" } }] }],
      ["send_message", { space_id: key, message_text: key, message_name: "spaces/other/messages/m" }],
      ["manage_task", { action: "delete", task_list_id: key }], ["set_publish_settings", { form_id: key, is_published: false, is_accepting_responses: true }],
      ["modify_doc_text", { ...doc, start_index: 4, end_index: 1, text: key }], ["sheets_update", { ...sheet, range: "A1", values: [["=IMAGE(A2)"]] }],
    ];
    for (const [name, args] of invalid) assert.ok((await call(name, args)).isError, name);
    for (const url of ["https://evil.googleapis.com/v1/forms", "https://forms.googleapis.com/v1/forms?access_token=bad", "https://forms.googleapis.com/v1/forms/1", "http://forms.googleapis.com/v1/forms"]) {
      assert.throws(() => googleMutation("create_form", { tool: "create_form", method: "POST", url }));
    }
  });
});
