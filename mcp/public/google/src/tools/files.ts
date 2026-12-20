import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { GoogleApiClient } from "../google-client.js";
import { base64, fields, id, mime, name, page, paging, required, timestamp, tools } from "./workspace.js";

const drive = "https://www.googleapis.com/drive/v3";
const files = `${drive}/files`;
const types = {
  txt: "text/plain", md: "text/markdown", html: "text/html", csv: "text/csv", tsv: "text/tab-separated-values",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text", ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation", pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", svg: "image/svg+xml",
} as const;
const native = "application/vnd.google-apps.";
export const metadata = (title: string, folder?: string, mimeType?: string) => ({ name: title, parents: folder ? [folder] : undefined, mimeType });
export function upload(api: GoogleApiClient, meta: Record<string, unknown>, mimeType: string, data: Buffer, fileId?: string) {
  if (data.length > 3 * 1024 * 1024) throw new Error("Inline upload exceeds 3 MiB");
  return api.request(`https://www.googleapis.com/upload/drive/v3/files${fileId ? `/${fileId}` : ""}`, {
    method: fileId ? "PATCH" : "POST", query: { uploadType: "multipart", supportsAllDrives: true, fields: "id,name,webViewLink" },
    upload: { metadata: meta, mimeType, base64: data.toString("base64") },
  });
}
const source = { content: z.string().max(3000000).optional(), base64_content: base64.optional() };
function bytes(a: { content?: string; base64_content?: string }) {
  if ((a.content === undefined) === (a.base64_content === undefined)) throw new Error("Supply content or base64_content, not both");
  return a.content !== undefined ? Buffer.from(a.content) : Buffer.from(a.base64_content!, "base64");
}
const role = z.enum(["reader", "commenter", "writer"]);
const commentFields = "id,content,resolved,author(displayName,me),createdTime,modifiedTime,anchor,quotedFileContent,replies(id,content,action,author(displayName,me))";

export function registerFiles(server: McpServer, api: GoogleApiClient) {
  const tool = tools(server);
  tool("list_shared_drives", "List shared drives available to the connected account.", { ...page, query: name.optional() }, a =>
    api.request(`${drive}/drives`, { query: { ...paging(a), q: a.query } }));
  tool("get_drive_file_content", "Read file bytes or export native files inline as text or base64 (8 MiB max), never to a host path.", {
    file_id: id, export_format: z.enum(Object.keys(types) as (keyof typeof types)[]).optional(),
    encoding: z.enum(["text", "base64"]).optional(),
  }, async a => {
    const target = `${files}/${a.file_id}`;
    const meta = await api.request<{ mimeType?: string; name?: string }>(target, { query: { fields: "mimeType,name", supportsAllDrives: true } });
    const defaults: Record<string, keyof typeof types> = { document: "txt", presentation: "txt", spreadsheet: "csv", drawing: "png" };
    const format = a.export_format ?? (meta.mimeType?.startsWith(native) ? defaults[meta.mimeType.slice(native.length)] : undefined);
    const mimeType = format ? types[format] : meta.mimeType;
    const data = await api.request<Buffer>(format ? `${target}/export` : target, { binary: true,
      query: format ? { mimeType } : { alt: "media", supportsAllDrives: true } });
    const encoding = a.encoding ?? (mimeType?.startsWith("text/") || mimeType === "application/json" ? "text" : "base64");
    return { name: meta.name, mimeType, bytes: data.length, encoding, content: data.toString(encoding === "text" ? "utf8" : "base64") };
  });
  tool("get_drive_file_permissions", "List Drive sharing principals, roles and expiration times.", { file_id: id, ...page }, a =>
    api.request(`${files}/${a.file_id}/permissions`, { query: { supportsAllDrives: true, ...paging(a),
      fields: "nextPageToken,permissions(id,type,role,emailAddress,domain,allowFileDiscovery,expirationTime,permissionDetails)" } }));
  tool("check_drive_file_public_access", "Find exact name matches and check for anyone access; unknown if permission details are unavailable.", {
    file_name: name, drive_id: id.optional(), ...page,
  }, async a => {
    const data = await api.request<{ files?: { id: string; permissions?: { type: string }[] }[]; nextPageToken?: string }>(files, { query: {
      q: `trashed = false and name = '${a.file_name.replace(/['\\]/g, "\\$&")}'`, ...paging(a), supportsAllDrives: true,
      includeItemsFromAllDrives: true, corpora: a.drive_id ? "drive" : undefined, driveId: a.drive_id,
      fields: "nextPageToken,files(id,name,webViewLink,permissions(type,role,allowFileDiscovery))",
    } });
    return { ...data, files: (data.files ?? []).map(file => ({ ...file, public: file.permissions?.some(p => p.type === "anyone") ?? null })) };
  });
  tool("create_drive_file", "Create a file from inline UTF-8 or standard base64, or a Drive shortcut.", {
    file_name: name, folder_id: id.optional(), mime_type: mime.optional(), shortcut_target_id: id.optional(), ...source,
  }, a => {
    if (a.shortcut_target_id) {
      if (a.content !== undefined || a.base64_content !== undefined || a.mime_type) throw new Error("Shortcuts cannot have file content");
      return api.request(files, { method: "POST", query: { supportsAllDrives: true }, json: {
        ...metadata(a.file_name, a.folder_id, `${native}shortcut`), shortcutDetails: { targetId: a.shortcut_target_id },
      } });
    }
    const type = a.mime_type ?? (a.content !== undefined ? types.txt : "application/octet-stream");
    if (type.startsWith(native)) throw new Error("Use a native import tool");
    return upload(api, metadata(a.file_name, a.folder_id, type), type, bytes(a));
  });
  tool("update_drive_file", "Update Drive metadata and optionally replace file contents with inline bytes or UTF-8.", {
    file_id: id, name: name.optional(), description: z.string().optional(), starred: z.boolean().optional(), trashed: z.boolean().optional(),
    mime_type: mime.optional(), properties: z.record(z.string(), z.string()).optional(), ...source,
  }, a => {
    const meta = { name: a.name, description: a.description, starred: a.starred, trashed: a.trashed, properties: a.properties };
    if (a.content !== undefined || a.base64_content !== undefined) return upload(api, meta, a.mime_type ?? types.txt, bytes(a), a.file_id);
    fields(meta);
    return api.request(`${files}/${a.file_id}`, { method: "PATCH", query: { supportsAllDrives: true }, json: meta });
  });
  for (const [kind, type, formats] of [
    ["doc", "document", ["docx", "odt", "txt", "html", "md"]],
    ["sheets", "spreadsheet", ["xlsx", "ods", "csv", "tsv"]],
    ["slides", "presentation", ["pptx", "odp"]],
  ] as const) {
    tool(`import_to_google_${kind}`, `Convert ${formats.join(", ")} content to a Google ${type} in Drive.`, {
      file_name: name, folder_id: id.optional(), source_format: z.enum(formats), ...source,
    }, a => {
      const format = a.source_format;
      if (!types[format].startsWith("text/") && a.content !== undefined) throw new Error("Use base64_content for binary input");
      return upload(api, metadata(a.file_name, a.folder_id, native + type), types[format], bytes(a));
    });
  }
  tool("export_doc_to_pdf", "Export a Google Doc snapshot to a new PDF in Drive (3 MiB max).", {
    document_id: id, pdf_filename: name.optional(), folder_id: id.optional(),
  }, async a => {
    const data = await api.request<Buffer>(`${files}/${a.document_id}/export`, { query: { mimeType: types.pdf }, binary: true });
    return upload(api, metadata(a.pdf_filename ?? `${a.document_id}.pdf`, a.folder_id, types.pdf), types.pdf, data);
  });
  tool("manage_drive_access", "Grant, update, revoke or transfer ownership of one Drive resource permission.", {
    file_id: id, action: z.enum(["grant", "update", "revoke", "transfer_owner"]), permission_id: id.optional(),
    share_type: z.enum(["user", "group", "domain", "anyone"]).optional(), share_with: name.optional(), role: role.optional(),
    expiration_time: timestamp.optional(), allow_file_discovery: z.boolean().optional(), send_notification: z.boolean().optional(),
  }, a => {
    const url = `${files}/${a.file_id}/permissions`;
    const query = { supportsAllDrives: true };
    const changes = { role: a.role, expirationTime: a.expiration_time, allowFileDiscovery: a.allow_file_discovery };
    if (a.action === "grant") {
      const type = a.share_type ?? "user";
      const principal = type === "anyone" ? {} : type === "domain" ? { domain: required(a.share_with, "share_with") } : { emailAddress: z.email().parse(a.share_with) };
      return api.request(url, { method: "POST", query: { ...query, sendNotificationEmail: ["user", "group"].includes(type) ? a.send_notification : undefined },
        json: { ...changes, role: a.role ?? "reader", type, ...principal } });
    }
    const target = `${url}/${required(a.permission_id, "permission_id")}`;
    if (a.action === "revoke") return api.request(target, { method: "DELETE", query });
    if (a.action === "transfer_owner") return api.request(target, { method: "PATCH", query: { transferOwnership: true }, json: { role: "owner" } });
    fields(changes);
    return api.request(target, { method: "PATCH", query, json: changes });
  });
  tool("set_drive_file_permissions", "Set file sharing and copy/print restrictions; use manage_drive_access for link sharing.", {
    file_id: id, writers_can_share: z.boolean().optional(), copy_requires_writer_permission: z.boolean().optional(),
  }, a => {
    const json = { writersCanShare: a.writers_can_share, copyRequiresWriterPermission: a.copy_requires_writer_permission };
    fields(json);
    return api.request(`${files}/${a.file_id}`, { method: "PATCH", query: { supportsAllDrives: true }, json });
  });
  tool("list_drive_comments", "List comments and replies on Docs, Sheets, Slides or another Drive file using its ID.", { file_id: id, ...page }, a =>
    api.request(`${files}/${a.file_id}/comments`, { query: { ...paging(a), fields: `nextPageToken,comments(${commentFields})` } }));
  tool("manage_drive_comment", "Create, reply, resolve, reopen, edit or delete comments on Docs, Sheets, Slides or other Drive files.", {
    file_id: id, action: z.enum(["create", "reply", "resolve", "reopen", "update", "delete"]), comment_id: id.optional(), comment_content: name.optional(),
  }, a => {
    const url = `${files}/${a.file_id}/comments`;
    const query = { fields: commentFields };
    if (a.action === "create") return api.request(url, { method: "POST", query, json: { content: required(a.comment_content, "comment_content") } });
    const target = `${url}/${required(a.comment_id, "comment_id")}`;
    if (a.action === "delete") return api.request(target, { method: "DELETE" });
    if (a.action === "update") return api.request(target, { method: "PATCH", query, json: { content: required(a.comment_content, "comment_content") } });
    const json = a.action === "reply" ? { content: required(a.comment_content, "comment_content") } : { action: a.action };
    return api.request(`${target}/replies`, { method: "POST", query: { fields: "id,content,action" }, json });
  });
}
