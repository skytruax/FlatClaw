import { randomUUID } from "node:crypto";
import { z } from "zod";

// Match both the tool and its write endpoint. An approval is never a general
// permission to send authenticated requests to arbitrary Google services.
const routes = new Map<string, Set<string>>();
function permit(tools: string, base: string, ...actions: string[]) {
  for (const tool of tools.split(" ")) {
    const values = routes.get(tool) ?? new Set<string>();
    for (const action of actions) {
      const [method, path = ""] = action.split(" ");
      values.add(`${method} ${base}${path}`);
    }
    routes.set(tool, values);
  }
}
const gmail = "gmail/gmail/v1/users/me";
permit("gmail_send", gmail, "POST /messages/send");
permit("gmail_send_draft", gmail, "POST /drafts/send");
permit("gmail_create_draft", gmail, "POST /drafts");
permit("gmail_update_draft", gmail, "PUT /drafts/*");
permit("gmail_delete_draft", gmail, "DELETE /drafts/*");
permit("gmail_modify", gmail, "POST /messages/*/modify");
permit("gmail_modify_thread", gmail, "POST /threads/*/modify");
permit("gmail_batch_modify gmail_trash gmail_untrash", gmail, "POST /messages/batchModify");
permit("gmail_create_label", gmail, "POST /labels");
permit("manage_gmail_label", gmail, "PATCH /labels/*", "DELETE /labels/*");
permit("manage_gmail_filter", gmail, "POST /settings/filters", "DELETE /settings/filters/*");

const cal = "www/calendar/v3/calendars";
permit("manage_calendar", cal, "POST", "POST /*/acl", "PATCH /*/acl/*", "DELETE /*/acl/*");
permit("calendar_create_event", cal, "POST /*/events");
permit("calendar_update_event calendar_respond", cal, "PATCH /*/events/*");
permit("calendar_delete_event", cal, "DELETE /*/events/*");
permit("calendar_move_event", cal, "POST /*/events/*/move");
permit("manage_focus_time manage_out_of_office", cal, "POST /primary/events", "PATCH /primary/events/*", "DELETE /primary/events/*");

const files = "www/drive/v3/files";
permit("drive_mkdir create_drive_file docs_create sheets_create", files, "POST");
permit("drive_copy", files, "POST /*/copy");
permit("drive_move drive_rename drive_trash update_drive_file set_drive_file_permissions", files, "PATCH /*");
permit("drive_delete", files, "DELETE /*");
permit("drive_share manage_drive_access", files, "POST /*/permissions");
permit("drive_unshare manage_drive_access", files, "DELETE /*/permissions/*");
permit("manage_drive_access", files, "PATCH /*/permissions/*");
permit("manage_drive_comment", files, "POST /*/comments", "PATCH /*/comments/*", "DELETE /*/comments/*", "POST /*/comments/*/replies");
permit("create_drive_file docs_create export_doc_to_pdf import_to_google_doc import_to_google_sheets import_to_google_slides", "www/upload/drive/v3/files", "POST");
permit("update_drive_file", "www/upload/drive/v3/files", "PATCH /*");

permit("docs_create", "docs/v1/documents", "POST");
permit("docs_append docs_replace_all docs_batch_update manage_doc_tab modify_doc_text insert_doc_elements insert_doc_image create_table_with_data update_paragraph_style update_doc_headers_footers", "docs/v1/documents", "POST /*:batchUpdate");
const sheets = "sheets/v4/spreadsheets";
permit("sheets_create", sheets, "POST");
permit("sheets_append", sheets, "POST /*/values/*:append");
permit("sheets_update", sheets, "PUT /*/values/*");
permit("sheets_clear", sheets, "POST /*/values/*:clear");
permit("sheets_batch_update sheets_add_tab append_table_rows format_sheet_range manage_conditional_formatting manage_named_range manage_sheet_tab move_sheet_rows resize_sheet_dimensions", sheets, "POST /*:batchUpdate");
permit("create_presentation", "slides/v1/presentations", "POST");
permit("batch_update_presentation", "slides/v1/presentations", "POST /*:batchUpdate");
permit("create_form", "forms/v1/forms", "POST");
permit("batch_update_form", "forms/v1/forms", "POST /*:batchUpdate");
permit("set_publish_settings", "forms/v1/forms", "POST /*:setPublishSettings");
permit("send_message", "chat/v1/spaces", "POST /*/messages", "PATCH /*/messages/*");
permit("create_reaction", "chat/v1/spaces", "POST /*/messages/*/reactions");
permit("manage_task_list", "tasks/tasks/v1", "POST /users/@me/lists", "PATCH /users/@me/lists/*", "DELETE /users/@me/lists/*", "POST /lists/*/clear");
permit("manage_task", "tasks/tasks/v1/lists/*/tasks", "POST", "PATCH /*", "DELETE /*", "POST /*/move");
const people = "people/v1/people";
permit("contacts_create", people, "POST :createContact");
permit("contacts_update", people, "PATCH /*:updateContact");
permit("contacts_delete", people, "DELETE /*:deleteContact");
permit("contacts_photo", people, "PATCH /*:updateContactPhoto", "DELETE /*:deleteContactPhoto");
permit("manage_contacts_batch", people, "POST :batchCreateContacts", "POST :batchUpdateContacts", "POST :batchDeleteContacts");
permit("manage_contact_group", "people/v1/contactGroups", "POST", "DELETE /*", "PUT /*", "POST /*/members:modify");

const requestSchema = z.object({
  tool: z.string(), url: z.string(), method: z.enum(["POST", "PATCH", "PUT", "DELETE"]), account: z.email().optional(),
  json: z.record(z.string(), z.unknown()).optional(),
  upload: z.strictObject({ metadata: z.record(z.string(), z.unknown()), mimeType: z.string().max(150).regex(/^[\w.+-]+\/[\w.+-]+$/), base64: z.string().max(4 * 1024 * 1024).base64() }).optional(),
});
const queries = new Set(["fields", "sendUpdates", "sendNotifications", "conferenceDataVersion", "destination", "addParents", "removeParents", "supportsAllDrives", "transferOwnership", "sendNotificationEmail", "emailMessage", "uploadType", "valueInputOption", "insertDataOption", "updateMask", "parent", "previous", "destinationTasklist", "updatePersonFields", "deleteContacts"]);

export function googleMutation(kind: string, input: unknown) {
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success || parsed.data.tool !== kind) throw new Error("Invalid Google approval");
  const { method, url, json, upload, account } = parsed.data;
  const target = new URL(url);
  const domain = target.hostname.match(/^([a-z]+)\.googleapis\.com$/)?.[1];
  const key = `${method} ${domain}${target.pathname}`;
  const matches = [...(routes.get(kind) ?? [])].some(template => {
    const path = template.replaceAll("*", "[A-Za-z0-9_.!~@%+'()=-]+");
    return new RegExp(`^${path}$`).test(key);
  });
  if (!matches || target.protocol !== "https:" || target.port || target.username || target.password || target.hash || target.href !== url ||
      /%(?:2f|5c|25|00|0a|0d)/i.test(target.pathname) || [...target.searchParams.keys()].some(k => !queries.has(k))) {
    throw new Error("Unapproved Google endpoint");
  }
  if (Boolean(upload) !== target.pathname.startsWith("/upload/") || (upload && (json || target.searchParams.get("uploadType") !== "multipart"))) throw new Error("Invalid upload mode");
  if (["gmail_send", "gmail_send_draft", "gmail_update_draft", "gmail_create_draft"].includes(kind)) {
    const message = kind === "gmail_send" ? json : json?.message as { raw?: string } | undefined;
    if (!message || typeof message.raw !== "string") throw new Error("Invalid Google mail");
    const headers = Buffer.from(message.raw, "base64url").toString().split(/\r?\n\r?\n/, 1)[0].split(/\r?\n/);
    const senders = headers.filter(h => /^(?:from|sender|resent-from)\s*:/i.test(h));
    if (!account || senders.length !== 1 || senders[0] !== `From: ${account}`) throw new Error("Invalid Google sender");
  }
  return { method, url, json, upload, account };
}

export async function replayGoogleMutation(action: ReturnType<typeof googleMutation>, token: { accessToken: string; identity: string | null }) {
  const { account, method, url, json, upload } = action;
  if (account && account !== token.identity) throw new Error("Google account changed; request a new approval");
  const headers = new Headers({ Authorization: `Bearer ${token.accessToken}`, Accept: "application/json" });
  let body: BodyInit | undefined;
  if (upload) {
    const boundary = `flatclaw_${randomUUID()}`;
    headers.set("Content-Type", `multipart/related; boundary=${boundary}`);
    body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(upload.metadata)}\r\n--${boundary}\r\nContent-Type: ${upload.mimeType}\r\n\r\n`),
      Buffer.from(upload.base64, "base64"), Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
  } else if (json) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(json);
  }
  const response = await fetch(url, { method, headers, body, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30_000) });
  await response.body?.cancel();
  if (!response.ok) throw new Error(`Google operation failed (${response.status})`);
  if (response.status === 202) return null;
  return { summary: `Google ${method}: ${response.status}` };
}
