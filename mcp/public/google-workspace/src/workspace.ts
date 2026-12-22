import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { GoogleApiClient, GoogleApiError } from "./google-client.js";
import { id, name, page, timestamp } from "./tools/workspace.js";

type Args = Record<string, unknown>;
type Request = { name: string; arguments: Args };
const worker = fileURLToPath(new URL("../workspace.py", import.meta.url));
const maxOutput = 2 * 1024 * 1024 + 1; // workspace.py MAX_OUTPUT plus newline
const grant = z.strictObject({
  accessToken: z.string().regex(/^[A-Za-z0-9._~+/-]+=*$/),
  identity: z.string().regex(/^[^\s@]+@[^\s@]+$/),
  scope: z.string().regex(/\S/),
});
const result = z.strictObject({
  content: z.array(z.strictObject({ type: z.literal("text"), text: z.string() })).min(1),
  isError: z.boolean().optional(),
});

// Pin both sides of each read. Even if the public schema grows, no new option
// (especially account, storage or action selectors) crosses this boundary.
// undefined selects the existing Node handler; null rejects the call entirely.
function reader<S extends z.ZodRawShape>(handler: string, shape: S,
  translate?: (args: z.infer<z.ZodObject<S>>) => Args | null | undefined) {
  const schema = z.strictObject(shape);
  return (input: Args): Request | null | undefined => {
    const parsed = schema.safeParse(input);
    if (!parsed.success) return null;
    const args = translate ? translate(parsed.data) : parsed.data;
    if (args == null) return args;
    const entries = Object.entries(args).filter(([, v]) => v !== undefined);
    // Match workspace.py valid_arguments, including limits after query escaping.
    for (const [key, value] of entries) {
      for (const item of Array.isArray(value) ? value : [value]) {
        if (typeof item !== "string") continue;
        if (item.length > 16384 || /\0|:\/\/|^(?:\/\/|file:)/.test(item)) return null;
        if (/_ids?$/.test(key) && /[\x00-\x20\\?%]|\.\./.test(item)) return null;
      }
    }
    return { name: handler, arguments: Object.fromEntries(entries) };
  };
}

const limit = (max: number) => z.int().min(1).max(max).optional();
const flag = z.boolean().optional();
const text = z.string().optional();
const ids = z.array(id).min(1).max(25);
const calendarId = z.string().regex(/^[^/]+$/);
const date = z.union([timestamp, z.iso.date()]);
const drive = { drive_id: id.optional(), q: text, page_token: text, order_by: text, max: limit(1000) };
const doc = { document_id: id, tab_id: id.optional() };
const space = z.string().regex(/^(?:spaces\/)?[\w-]{1,256}$/);
const reads = new Map(Object.entries({
  gmail_search: reader("search_gmail_messages", {
    query: z.string(), max: limit(500), page_token: text, include_headers: flag, include_spam_trash: flag,
  }, a => a.include_spam_trash ? undefined : {
    query: a.query, page_size: a.max ?? 20, page_token: a.page_token, include_headers: a.include_headers ?? true,
  }),
  gmail_get: reader("get_gmail_message_content", {
    message_id: id, format: z.enum(["full", "metadata", "minimal", "raw"]).optional(),
  }, a => a.format === "minimal" || a.format === "raw" ? undefined : a),
  gmail_get_thread: reader("get_gmail_thread_content", { thread_id: id }),
  gmail_list_labels: reader("list_gmail_labels", {}),
  get_gmail_messages_content_batch: reader("get_gmail_messages_content_batch", { message_ids: ids, format: z.enum(["full", "metadata"]).optional() }),
  get_gmail_threads_content_batch: reader("get_gmail_threads_content_batch", { thread_ids: ids }),
  list_gmail_filters: reader("list_gmail_filters", {}),

  calendar_list_calendars: reader("list_calendars", { page_token: page.page_token }),
  calendar_get_event: reader("get_events", { calendar_id: calendarId.optional(), event_id: id }, a => ({ ...a, detailed: true })),
  calendar_events: reader("get_events", {
    calendar_id: calendarId.optional(), time_min_iso: date.optional(), time_max_iso: date.optional(), q: text,
    page_token: page.page_token, event_type: text, max: limit(2500), single_events: flag,
  }, a => {
    if (a.event_type !== undefined) return;
    // Recomputing 'now' for the next page would silently change the query.
    if (a.page_token && !a.time_min_iso) return null;
    const start = a.time_min_iso ?? new Date().toISOString();
    const end = a.time_max_iso ?? new Date(Date.parse(start) + 7 * 86400_000).toISOString();
    if (Date.parse(start) >= Date.parse(end)) return null;
    return { calendar_id: a.calendar_id, time_min: start, time_max: end, query: a.q,
      page_token: a.page_token, max_results: a.max ?? 100, single_events: a.single_events, detailed: true };
  }),
  calendar_freebusy: reader("query_freebusy", {
    calendar_ids: z.array(calendarId).min(1).max(50).optional(), time_min_iso: date, time_max_iso: date, timezone: text,
  }, a => {
    if (Date.parse(a.time_min_iso) >= Date.parse(a.time_max_iso)) return null;
    if (a.timezone !== undefined) return;
    return { time_min: a.time_min_iso, time_max: a.time_max_iso, calendar_ids: a.calendar_ids };
  }),

  drive_ls: reader("list_drive_items", { ...drive, folder_id: id.optional(), include_trashed: flag }, a => {
    // Upstream query only filters shared drive containers, not folder items.
    if (a.q !== undefined || a.include_trashed) return;
    return { folder_id: a.folder_id ?? a.drive_id ?? "root", drive_id: a.drive_id, corpora: a.drive_id ? "drive" : "user",
      page_token: a.page_token, order_by: a.order_by, page_size: a.max ?? 100 };
  }),
  drive_search: reader("search_drive_files", { ...drive, query: text, mime_type: text }, a => {
    const quote = (v: string) => v.replace(/['\\]/g, "\\$&");
    const query = ["trashed = false"];
    if (a.query) query.push(`fullText contains '${quote(a.query)}'`);
    if (a.q) query.push(`(${a.q})`);
    if (a.mime_type) query.push(`mimeType = '${quote(a.mime_type)}'`);
    return { query: query.join(" and "), drive_id: a.drive_id, corpora: a.drive_id ? "drive" : "user",
      page_token: a.page_token, page_size: a.max ?? 50, order_by: a.order_by };
  }),
  list_shared_drives: reader("list_drive_items", { ...page, query: name.optional() }, a => ({ ...a, resource_type: "shared_drives" })),
  get_drive_file_content: reader("get_drive_file_content", { file_id: id, export_format: text, encoding: text }, a =>
    a.export_format !== undefined || a.encoding !== undefined ? undefined : { file_id: a.file_id }),
  get_drive_file_permissions: reader("get_drive_file_permissions", { file_id: id, ...page }, a =>
    a.page_token !== undefined || a.page_size !== undefined ? undefined : { file_id: a.file_id }),
  check_drive_file_public_access: reader("check_drive_file_public_access", { file_name: name, drive_id: id.optional(), ...page }, a =>
    a.page_token !== undefined || a.page_size !== undefined ? undefined : { file_name: a.file_name, drive_id: a.drive_id }),

  docs_get: reader("get_doc_content", { doc_id: id, tab_id: id.optional() }, a => ({ document_id: a.doc_id, tab_id: a.tab_id })),
  get_doc_as_markdown: reader("get_doc_as_markdown", doc, a => ({ ...a, include_comments: false })),
  inspect_doc_structure: reader("inspect_doc_structure", { ...doc, preview_chars: z.int().min(0).max(5000).optional() }, a => ({ ...a, detailed: true })),
  debug_table_structure: reader("debug_table_structure", { ...doc, table_index: z.int().nonnegative().optional() }),
  sheets_get_metadata: reader("get_spreadsheet_info", { spreadsheet_id: id }),
  sheets_read: reader("read_sheet_values", {
    spreadsheet_id: id, range: z.string().min(1), include_grid_data: flag, dimension: z.enum(["ROWS", "COLUMNS"]).optional(),
    value_render: z.enum(["FORMATTED_VALUE", "UNFORMATTED_VALUE", "FORMULA"]).optional(),
  }, a => {
    // include_formulas adds metadata; it does not implement valueRenderOption=FORMULA.
    if (a.include_grid_data || a.dimension === "COLUMNS" || (a.value_render && a.value_render !== "FORMATTED_VALUE")) return;
    return { spreadsheet_id: a.spreadsheet_id, range_name: a.range };
  }),
  list_sheet_tables: reader("list_sheet_tables", { spreadsheet_id: id }),

  contacts_list: reader("list_contacts", { max: limit(1000), page_token: text }, a =>
    ({ page_size: a.max, page_token: a.page_token, sort_order: "LAST_MODIFIED_DESCENDING" })),
  contacts_search: reader("search_contacts", { query: z.string(), max: limit(30), source: z.enum(["saved", "other"]).optional() }, a =>
    ({ query: a.query, page_size: a.max, source: a.source })),
  contacts_get: reader("get_contact", { resource_name: z.string().regex(/^people\/[\w-]+$/).max(256) }, a => ({ contact_id: a.resource_name })),
  list_contact_groups: reader("list_contact_groups", page),
  get_contact_group: reader("get_contact_group", { group_id: id, max_members: limit(1000) }),
  get_presentation: reader("get_presentation", {
    presentation_id: id, action: z.enum(["deck", "page", "markup", "layouts"]).optional(), page_id: id.optional(),
  }, a => {
    const action = a.action ?? (a.page_id ? "page" : "deck");
    if ((action === "page" || action === "markup") !== !!a.page_id) return null;
    return { ...a, action };
  }),
  get_form: reader("get_form", { form_id: id }),
  get_form_response: reader("get_form_response", { form_id: id, response_id: id }),
  list_form_responses: reader("list_form_responses", { form_id: id, ...page, filter: text }, ({ filter, ...a }) => filter === undefined ? a : undefined),
  list_spaces: reader("list_spaces", { space_id: space.optional(), space_type: z.enum(["SPACE", "GROUP_CHAT", "DIRECT_MESSAGE"]).optional(), ...page }, a => {
    if (a.space_type === "GROUP_CHAT" || (a.space_id && a.page_token !== undefined)) return;
    return { ...a, space_type: a.space_type === "SPACE" ? "room" : a.space_type === "DIRECT_MESSAGE" ? "dm" : "all" };
  }),
  get_messages: reader("get_messages", { space_id: space, ...page, message_filter: text, order_by: z.enum(["createTime ASC", "createTime DESC"]).optional() }),
  search_messages: reader("search_messages", { query: name.optional(), space_id: space.optional(), time_filter: text, ...page, max_spaces: limit(20) }, ({ page_token, ...a }) => {
    if (!a.query && !a.time_filter) return null;
    if (page_token !== undefined) return;
    return { ...a, page_size: a.page_size ?? 50 };
  }),
  list_task_lists: reader("list_task_lists", page, a => ({ page_token: a.page_token, max_results: a.page_size })),
  get_task_list: reader("get_task_list", { task_list_id: id }),
  list_tasks: reader("list_tasks", {
    task_list_id: id, page_token: page.page_token, max_results: limit(100),
    show_completed: flag, show_hidden: flag, show_deleted: flag, show_assigned: flag,
    completed_min: timestamp.optional(), completed_max: timestamp.optional(), updated_min: timestamp.optional(),
    due_min: timestamp.optional(), due_max: timestamp.optional(),
  }),
  get_task: reader("get_task", { task_list_id: id, task_id: id }),
}));

export function workspaceRequest(tool: string, args: Args) {
  return reads.get(tool)?.(args);
}

async function run(python: string, payload: string) {
  if (Buffer.byteLength(payload) > 512 * 1024) throw new Error("Invalid Workspace request");
  const cwd = await mkdtemp(join(tmpdir(), "flatclaw-google-"));
  try {
    // Do not inherit CAPABILITY_TOKEN, host accounts, proxy settings or a
    // writable shared home. One invocation owns the worker for its lifetime.
    return await new Promise<string>((resolve, reject) => {
      const child = spawn(python, ["-I", "-B", worker], {
        cwd, env: { HOME: cwd, TMPDIR: cwd, LANG: "C.UTF-8", PATH: "/usr/bin:/bin" },
        timeout: 25_000, killSignal: "SIGKILL", stdio: ["pipe", "pipe", "ignore"],
      });
      let size = 0;
      const parts: Buffer[] = [];
      const fail = () => { child.kill("SIGKILL"); reject(new Error("Workspace reader failed")); };
      child.once("error", fail);
      child.stdin.once("error", fail);
      child.stdout.once("error", fail);
      child.stdout.on("data", (part: Buffer) => {
        size += part.length;
        if (size > maxOutput) child.kill("SIGKILL");
        else parts.push(part);
      });
      child.once("close", code => {
        if (code !== 0 || size > maxOutput) return fail();
        resolve(Buffer.concat(parts).toString("utf8"));
      });
      child.stdin.end(payload);
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

async function read(api: GoogleApiClient, python: string, request: Request) {
  try {
    if (!isAbsolute(python)) throw new Error("Invalid Workspace interpreter");
    const checked = grant.safeParse(await api.workspaceGrant());
    if (!checked.success) throw new GoogleApiError("Invalid Workspace grant");
    const output = await run(python, JSON.stringify({ action: "call", ...request, ...checked.data }));
    const reply = result.parse(JSON.parse(output));
    const text = JSON.stringify(reply);
    if (text.includes(checked.data.accessToken) || text.includes(encodeURIComponent(checked.data.accessToken))) throw new Error("Unsafe Workspace response");
    return reply;
  } catch (error) {
    // Never relay process output or raw Google errors into the model context.
    const text = error instanceof GoogleApiError ? "Reconnect Google Workspace in the Portal."
      : "Google Workspace reader unavailable. Check the server installation or request a smaller result.";
    return { isError: true, content: [{ type: "text", text }] };
  }
}

export function workspaceRead(api: GoogleApiClient, tool: string, args: Args) {
  const python = process.env.GOOGLE_WORKSPACE_PYTHON;
  if (python === undefined) return; // Existing standalone Node-only installations.
  const request = workspaceRequest(tool, args);
  if (request === null) return Promise.resolve({ isError: true, content: [{ type: "text", text: "Invalid Workspace read arguments." }] });
  if (request) return read(api, python, request);
}
