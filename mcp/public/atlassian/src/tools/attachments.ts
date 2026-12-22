import { z } from "zod";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { JiraApiClient } from "../jira-client.js";
import { JiraApiError } from "../jira-client.js";
import { api, content, id, issue, limit, short, start, type Tools } from "../tool-helpers.js";
import { pageOrBlog } from "./confluence.js";

interface Attachment {
  id: string; filename?: string; title?: string; size?: number; mimeType?: string; created?: string; mediaType?: string; fileSize?: number;
  author?: { displayName?: string; emailAddress?: string }; extensions?: { fileSize?: number; mediaType?: string };
}

async function list(c: JiraApiClient, key: string) {
  const result = await c.get<{ fields?: { attachment?: Attachment[] } }>(`${api}/issue/${key}`, { fields: "attachment" });
  return result.fields?.attachment ?? [];
}

function imageType(data: Buffer) {
  if (data.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
  if (data.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (/^GIF8[79]a/.test(data.toString("ascii", 0, 6))) return "image/gif";
  if (data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP") return "image/webp";
}

// Only opaque attachment IDs become path segments. In particular, never fetch
// metadata URLs, signed redirects, SVG content, or user-supplied filenames.
async function images(c: JiraApiClient, items: Attachment[], pageId?: string): Promise<CallToolResult> {
  const blocks: CallToolResult["content"] = [];
  const skipped: string[] = [];
  let budget = 4 * 1024 * 1024;
  for (const item of items.slice(0, 50)) {
    const key = pageId ? /^(?:att)?(\d{1,24})$/.exec(item.id)?.[1] : id.parse(item.id);
    const name = item.filename ?? item.title ?? "";
    const type = item.mimeType ?? item.mediaType ?? item.extensions?.mediaType ?? "";
    if (!key || (!/^image\/(png|jpeg|gif|webp)$/i.test(type) && !/\.(png|jpe?g|gif|webp)$/i.test(name))) continue;
    const cap = Math.min(2 * 1024 * 1024, budget);
    if ((item.size ?? item.fileSize ?? item.extensions?.fileSize ?? 0) > cap || !cap || blocks.length + skipped.length >= 8) {
      skipped.push(key);
      continue;
    }
    try {
      const data = await c.attachment(pageId ? `${content}/${pageId}/child/attachment/${key}/download` : `${api}/attachment/content/${key}`, cap);
      const mimeType = imageType(data);
      if (!mimeType) { skipped.push(key); continue; }
      blocks.push({ type: "image", data: data.toString("base64"), mimeType });
      budget -= data.length;
    } catch (err) {
      // Cloud may require a cross-host redirect. Report it, never follow it.
      if (!(err instanceof JiraApiError || err instanceof TypeError)) throw err;
      skipped.push(key);
    }
  }
  return { content: [{ type: "text", text: JSON.stringify({ images: blocks.length, skipped, scanned: Math.min(items.length, 50) }) }, ...blocks] };
}

export function registerAttachmentTools(server: Tools) {
  server.read("list_issue_attachments", "List attachment metadata on a Jira issue.", { issue_key: issue }, async (a, c) => {
    const items = await list(c, a.issue_key);
    return { ...a, count: items.length, attachments: items.map(i => ({ id: i.id, filename: i.filename, size: i.size, mimeType: i.mimeType,
      created: i.created, author: i.author?.displayName, authorEmail: i.author?.emailAddress })) };
  });
  server.read("get_attachment_metadata", "Fetch Jira attachment metadata by ID.", { attachment_id: id },
    (a, c) => c.get(`${api}/attachment/${a.attachment_id}`));
  server.read("download_attachment", "Read bounded Jira attachment bytes inline as base64; no disk or redirects.", {
    attachment_id: id, max_bytes: z.int().min(1).max(5 * 1024 * 1024).optional(),
  }, async (a, c) => {
    const meta = await c.get<Attachment>(`${api}/attachment/${a.attachment_id}`);
    const data = await c.attachment(`${api}/attachment/content/${a.attachment_id}`, a.max_bytes ?? 5 * 1024 * 1024);
    return { id: a.attachment_id, filename: meta.filename, mimeType: meta.mimeType, size: data.length, declaredSize: meta.size,
      truncated: false, base64: data.toString("base64") };
  });
  server.write("delete_attachment", "Delete one Jira attachment by ID.", { attachment_id: id }, a => a);
  server.images("jira_get_issue_images", "Inline up to 8 same-site raster images (2 MiB each, 4 MiB total) from the first 50 attachments.",
    { issue_key: issue }, async (a, c) => images(c, await list(c, a.issue_key)));
  server.read("confluence_get_attachments", "List Confluence attachments, optionally by exact filename or media type.", {
    content_id: id, start, limit, filename: short.optional(), media_type: short.optional(),
  }, async (a, c) => await c.usesOAuth()
    ? pageOrBlog(c, a.content_id, "attachments", a.start, a.limit, { filename: a.filename, mediaType: a.media_type })
    : c.get(`${content}/${a.content_id}/child/attachment`, { start: a.start, limit: a.limit ?? 50,
      filename: a.filename, mediaType: a.media_type, expand: "version,extensions" }));
  server.images("confluence_get_page_images", "Inline up to 8 same-site raster images (2 MiB each, 4 MiB total); redirects are skipped.", {
    content_id: id, start,
  }, async (a, c) => {
    const r = await c.usesOAuth() ? await pageOrBlog<Attachment>(c, a.content_id, "attachments", a.start)
      : await c.get<{ results?: Attachment[] }>(`${content}/${a.content_id}/child/attachment`, { start: a.start, limit: 50, expand: "extensions" });
    return images(c, r.results ?? [], a.content_id);
  });
}
