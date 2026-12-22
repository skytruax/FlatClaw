import { z } from "zod";
import { createTwoFilesPatch } from "diff";
import { parseDocument, DomUtils } from "htmlparser2";
import { marked } from "marked";
import { content, fail, id, limit, short, start, text, wiki, type Tools } from "../tool-helpers.js";
import { JiraApiError, type JiraApiClient } from "../jira-client.js";

interface Page {
  id: string; parentId?: string; title: string; version: { number: number }; body: { storage: { value: string } };
}
interface Results<T> { results?: T[]; _links?: { next?: string } }
const key = z.string().regex(/^[A-Za-z0-9~_:-]{1,128}$/);
const labelId = z.string().regex(/^(?:att)?\d{1,24}$/);
const version = z.int().min(1).max(2_147_483_646);
const format = z.enum(["markdown", "storage", "xhtml"]).optional();
const body = z.string().min(1).max(250_000);
const changes = { is_minor_edit: z.boolean().optional(), version_comment: short.optional(), content_format: format };

function storage(value: string, type?: string) {
  const html = !type || type === "markdown" ? marked.parse(value, { async: false }) : value;
  // Deliberately narrow storage dialect: no resource embeds, scripts or
  // executable macros. This is checked independently by the executor.
  if (html.replace(/<\/?(?:p|h[1-6]|strong|b|i|em|u|s|del|blockquote|ol|ul|li|code|pre|br|hr|table|thead|tbody|tr|td|th|a)\s*\/?>|<a href="https:\/\/[^"<>\s]+">/gi, "").includes("<")) {
    fail("Use basic Markdown or safe storage markup without embedded resources");
  }
  return body.parse(html.replace(/<(br|hr)>/gi, "<$1 />"));
}

type Child = ReturnType<typeof parseDocument>["children"][number];
function render(node: Child, depth = 0): string {
  if (depth > 64) return fail("Page nesting limit exceeded");
  if (DomUtils.isText(node)) return node.data;
  if (!DomUtils.isTag(node)) return "";
  const value = node.children.map(n => render(n, depth + 1)).join("");
  if (/^h[1-6]$/.test(node.name)) return `${"#".repeat(Number(node.name[1]))} ${value}\n\n`;
  switch (node.name) {
    case "strong": case "b": return `**${value}**`;
    case "em": case "i": return `*${value}*`;
    case "br": return "\n";
    case "p": case "tr": return `${value}\n\n`;
    case "th": case "td": return `| ${value.trim()} `;
    case "li": return `- ${value.trim()}\n`;
    case "code": return `\`${value}\``;
    case "pre": return `\n\`\`\`\n${DomUtils.textContent(node)}\n\`\`\`\n`;
    case "a": return /^https?:\/\//i.test(node.attribs.href) ? `[${value}](${node.attribs.href})` : value;
    default: return value;
  }
}

function view(page: Page, markdown = true, metadata = true) {
  const source = page.body.storage.value;
  const result = markdown ? parseDocument(source).children.map(n => render(n)).join("").trim() : source;
  return { ...(metadata ? { ...page, body: undefined } : { id: page.id, title: page.title }),
    content: result, content_format: markdown ? "markdown" : "storage" };
}

async function space(c: JiraApiClient, spaceKey: string) {
  const r = await c.get<Results<{ id: string; key: string }>>(`${wiki}/spaces`, { keys: spaceKey });
  if (r.results?.length !== 1 || r.results[0].key !== spaceKey) return fail("No unique matching space");
  return id.parse(r.results[0].id);
}

function page(c: JiraApiClient, pageId: string, number?: number) {
  return c.get<Page>(`${wiki}/pages/${id.parse(pageId)}`, { "body-format": "storage", version: number });
}

// The documented OAuth v2 collection endpoints use cursors, while the
// connector accepts offsets. Only copy the cursor, never a provider URL.
async function wikiList<T>(c: JiraApiClient, path: string, start = 0, limit = 50,
  query: Record<string, string | undefined> = {}, keep?: (item: T) => boolean) {
  const results: T[] = [];
  let cursor: string | undefined;
  let skip = start;
  for (let n = 0; n < 20; n++) {
    const r: Results<T> = await c.get(path, { ...query, cursor, limit: Math.min(100, skip + limit - results.length) });
    for (const item of r.results ?? []) {
      if (keep && !keep(item)) continue;
      if (skip) skip--;
      else results.push(item);
    }
    if (!r._links?.next || results.length >= limit) return { results, start, size: results.length, has_more: !!r._links?.next };
    cursor = new URL(r._links.next, await c.workspace()).searchParams.get("cursor") ?? fail("Invalid page cursor");
  }
  return fail("Too many pages; narrow the request");
}

// V2 has separate resource types for IDs that v1 handled generically.
// Only a not-found response allows another same-site resource lookup.
export async function pageOrBlog<T>(c: JiraApiClient, target: string, suffix: "labels" | "attachments", start?: number, limit?: number,
  query?: Record<string, string | undefined>) {
  try { return await wikiList<T>(c, `${wiki}/pages/${target}/${suffix}`, start, limit, query); }
  catch (e) {
    if (!(e instanceof JiraApiError) || e.status !== 404) throw e;
    return wikiList<T>(c, `${wiki}/blogposts/${target}/${suffix}`, start, limit, query);
  }
}

async function labels(c: JiraApiClient, target: string, start?: number, limit?: number) {
  if (!await c.usesOAuth()) return c.get(`${content}/${target}/label`, { start, limit });
  if (target.startsWith("att")) return wikiList(c, `${wiki}/attachments/${target}/labels`, start, limit);
  return pageOrBlog(c, target, "labels", start, limit);
}

async function comments(c: JiraApiClient, target: string, start = 0, limit = 50) {
  const queue: { type: string; path: string; cursor?: string }[] = ["footer", "inline"].map(type =>
    ({ type, path: `${wiki}/pages/${target}/${type}-comments` }));
  const results = [];
  const seen = new Set<string>();
  // V2 returns root comments only. Bound descendant requests on long threads.
  for (let i = 0; i < 20 && queue.length; i++) {
    const { type, path, cursor } = queue.shift()!;
    const r = await c.get<Results<{ id: string }>>(path, { "body-format": "storage", cursor, limit: 100 });
    for (const item of r.results ?? []) {
      const key = id.parse(item.id);
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push({ type, path: `${wiki}/${type}-comments/${key}/children` });
      if (seen.size > start) results.push({ ...item, type });
      if (results.length >= limit) return { results, start, truncated: true };
    }
    if (r._links?.next) queue.unshift({ type, path,
      cursor: new URL(r._links.next, await c.workspace()).searchParams.get("cursor") ?? fail("Invalid page cursor") });
  }
  return { results, start, truncated: !!queue.length };
}

function section(source: string, heading: string) {
  // Splice only the original storage bytes between headings, never serialize
  // a parsed tree back over unrelated macro bodies, task IDs or layouts.
  const doc = parseDocument(source, { xmlMode: true, withStartIndices: true, withEndIndices: true });
  const headings = DomUtils.findAll(n => /^h[1-6]$/.test(n.name), doc.children);
  const matches = headings.filter(h => DomUtils.textContent(h).trim() === heading);
  const target = matches[0];
  if (matches.length !== 1 || target.parent !== doc || target.endIndex == null) return fail("Expected one top-level heading");
  const begin = target.endIndex + 1;
  let end = source.length;
  for (const next of headings) {
    if (next.startIndex! < begin || next.name > target.name) continue;
    let boundary = next;
    while (boundary.parent && DomUtils.isTag(boundary.parent)) boundary = boundary.parent;
    end = boundary.startIndex!;
    break;
  }
  if (end < begin) return fail("Unsafe section boundary");
  return { begin, end };
}

export function registerConfluenceTools(server: Tools) {
  const pageArg = { page_id: id };
  const convert = { convert_to_markdown: z.boolean().optional() };
  server.read("confluence_get_page", "Get by numeric ID, same-site page URL, or exact title and space key.", {
    page_id: z.string().max(2048).optional(), title: short.optional(), space_key: key.optional(), include_metadata: z.boolean().optional(), ...convert,
  }, async (a, c) => {
    let pageId = a.page_id;
    if (pageId && !id.safeParse(pageId).success) {
      const url = new URL(pageId);
      if (url.origin !== await c.workspace() || url.username || url.password) return fail("Not a workspace URL");
      pageId = /\/pages\/(\d+)(?:\/|$)/.exec(url.pathname)?.[1] ?? url.searchParams.get("pageId") ?? fail("Expected page ID");
    }
    if (!pageId) {
      if (!a.title || !a.space_key) return fail("Provide page_id or title and space_key");
      const r = await c.get<Results<Page>>(`${wiki}/pages`, { title: a.title, "space-id": await space(c, a.space_key), limit: 2 });
      if (r.results?.length !== 1 || r.results[0].title !== a.title) return fail("Expected exactly one page");
      pageId = id.parse(r.results[0].id);
    }
    const result = view(await page(c, pageId), a.convert_to_markdown, a.include_metadata);
    return a.include_metadata ? { ...result, labels: await labels(c, pageId) } : result;
  });
  server.read("confluence_get_page_history", "Read a historical page version.", { ...pageArg, version, ...convert },
    async (a, c) => view(await page(c, a.page_id, a.version), a.convert_to_markdown));
  server.read("confluence_get_page_diff", "Unified storage diff for two historical versions.", { ...pageArg, from_version: version, to_version: version }, async (a, c) => {
    const from = await page(c, a.page_id, a.from_version), to = await page(c, a.page_id, a.to_version);
    const diff = createTwoFilesPatch(`v${a.from_version}`, `v${a.to_version}`, from.body.storage.value, to.body.storage.value,
      undefined, undefined, { timeout: 750, maxEditLength: 5000 });
    return { ...a, diff: diff ?? fail("Page diff too large") };
  });
  server.read("confluence_get_page_children", "List direct children with optional folders and page bodies.", {
    parent_id: id, include_folders: z.boolean().optional(), include_content: z.boolean().optional(), expand: short.optional(), limit, start, ...convert,
  }, async (a, c) => {
    const oauth = await c.usesOAuth();
    if (a.include_folders || oauth) {
      const path = `${wiki}/pages/${a.parent_id}/direct-children`;
      const result = oauth
        ? await wikiList<Page & { type: string }>(c, path, a.start, a.limit, {}, item => !!a.include_folders || item.type === "page")
        : await c.get<Results<Page & { type: string }>>(path, { limit: a.limit });
      const items = result.results ?? [];
      if (a.start && !oauth) fail("Use the first direct-children page when including folders");
      if (!a.include_content) return result;
      if (items.length > 20) fail("Use limit <= 20 with page bodies");
      const rows = [];
      for (const item of items) rows.push(item.type === "page" ? view(await page(c, item.id), a.convert_to_markdown) : item);
      return { ...result, results: rows };
    }
    const expand = [a.expand ?? "version,history", a.include_content && "body.storage"].filter(Boolean).join(",");
    const r = await c.get<Results<Page>>(`${content}/${a.parent_id}/child/page`, { expand, limit: a.limit, start: a.start });
    return a.include_content ? { ...r, results: r.results?.map(p => view(p, a.convert_to_markdown)) } : r;
  });
  server.read("confluence_get_space_page_tree", "List space pages with parent IDs and depth within the returned tree.", {
    space_key: key, limit: z.int().min(1).max(1000).optional(),
  }, async (a, c) => {
    const path = `${wiki}/spaces/${await space(c, a.space_key)}/pages`;
    const rows = new Map<string, Page>();
    const max = a.limit ?? 250;
    let cursor: string | undefined;
    for (let n = 0; n < 20 && rows.size < max; n++) {
      const r: Results<Page> = await c.get(path, { limit: Math.min(100, max - rows.size), cursor });
      for (const p of r.results ?? []) rows.set(p.id, p);
      // Only use the opaque cursor, not the destination in a next link.
      cursor = r._links?.next ? new URL(r._links.next, await c.workspace()).searchParams.get("cursor") ?? undefined : undefined;
      if (!cursor) break;
    }
    return { truncated: !!cursor, pages: [...rows.values()].map(p => {
      const seen = new Set<string>();
      let parent = p.parentId;
      while (parent && rows.has(parent) && !seen.has(parent)) { seen.add(parent); parent = rows.get(parent)?.parentId; }
      return { id: p.id, title: p.title, parent_id: p.parentId, depth: seen.size };
    }) };
  });
  server.read("confluence_get_comments", "Get page comments including descendants, parent IDs and inline metadata.", { ...pageArg, limit, start },
    async (a, c) => await c.usesOAuth() ? comments(c, a.page_id, a.start, a.limit)
      : c.get(`${content}/${a.page_id}/child/comment`, { depth: "all", expand: "body.storage,version,extensions.inlineProperties,extensions.resolution,ancestors", limit: a.limit, start: a.start }));
  server.read("confluence_get_labels", "Get labels for pages, blog posts or attachments.", { page_id: labelId, limit, start },
    (a, c) => labels(c, a.page_id, a.start, a.limit));
  for (const user of [false, true]) {
    server.read(user ? "confluence_search_user" : "confluence_search", user ? "Search users by CQL or full name." : "Search content by CQL or plain text.", {
      query: text, limit, start, ...(user ? {} : { spaces_filter: short.optional() }),
    }, (a, c) => {
      let cql = /[=~<>]|\b(?:IN|IS)\s/i.test(a.query) ? a.query : `${user ? "user.fullname" : "text"} ~ ${JSON.stringify(a.query)}`;
      if (!user && typeof a.spaces_filter === "string") cql = `space in (${a.spaces_filter.split(",").map(v => JSON.stringify(key.parse(v.trim()))).join(",")}) AND (${cql})`;
      return c.get(`/wiki/rest/api/search${user ? "/user" : ""}`, { cql, limit: a.limit, start: a.start });
    });
  }

  server.write("confluence_add_label", "Add one global label.", { page_id: labelId, name: z.string().regex(/^[a-z0-9_.-]{1,128}$/) }, a => a);
  server.write("confluence_add_comment", "Add a page footer comment in Markdown or basic storage XHTML.", { ...pageArg, body, content_format: format },
    a => ({ page_id: a.page_id, body: storage(a.body, a.content_format) }));
  server.write("confluence_reply_to_comment", "Reply to a footer or inline comment.", { comment_id: id, body, content_format: format }, async (a, c) => {
    if (await c.usesOAuth()) {
      let inline = false;
      try { await c.get(`${wiki}/footer-comments/${a.comment_id}`); }
      catch (e) {
        if (!(e instanceof JiraApiError) || e.status !== 404) throw e;
        await c.get(`${wiki}/inline-comments/${a.comment_id}`);
        inline = true;
      }
      return { comment_id: a.comment_id, inline, body: storage(a.body, a.content_format) };
    }
    const parent = await c.get<{ extensions?: { location?: string } }>(`${content}/${a.comment_id}`, { expand: "extensions" });
    return { comment_id: a.comment_id, inline: parent.extensions?.location === "inline", body: storage(a.body, a.content_format) };
  });
  server.write("confluence_create_page", "Create a published page from Markdown or basic storage XHTML.", {
    space_key: key, title: short, content: body, parent_id: id.optional(), content_format: format,
  }, async (a, c) => ({ title: a.title, space_id: await space(c, a.space_key), parent_id: a.parent_id, body: storage(a.content, a.content_format) }));
  server.write("confluence_update_page", "Replace a page with optimistic version checking.", {
    ...pageArg, ...changes, title: short, content: body, parent_id: id.optional(),
  }, async (a, c) => ({ page_id: a.page_id, title: a.title, version: version.parse((await page(c, a.page_id)).version.number),
    parent_id: a.parent_id, body: storage(a.content, a.content_format), minor: a.is_minor_edit, message: a.version_comment }));
  server.write("confluence_update_page_section", "Replace only the body under an exact, unique top-level heading.", {
    ...pageArg, ...changes, heading_text: short, new_content: body,
  }, async (a, c) => {
    const p = await page(c, a.page_id);
    if (a.heading_text === p.title) fail("Use a section heading, not the page title");
    return { page_id: a.page_id, version: version.parse(p.version.number), heading_text: a.heading_text,
      ...section(p.body.storage.value, a.heading_text), body: storage(a.new_content, a.content_format), minor: a.is_minor_edit, message: a.version_comment };
  });
}
