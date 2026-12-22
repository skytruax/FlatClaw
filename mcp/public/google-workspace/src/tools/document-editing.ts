import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { GoogleApiClient } from "../google-client.js";
import { fields, id, name, required, tools } from "./workspace.js";

const docs = "https://docs.googleapis.com/v1/documents/";
type Segment = { content?: Element[] };
type Element = {
  startIndex?: number; endIndex?: number;
  table?: { tableRows: { tableCells: Segment[] }[] };
  paragraph?: { paragraphStyle?: { namedStyleType?: string }; bullet?: { nestingLevel?: number };
    elements?: { textRun?: { content: string; textStyle?: { bold?: boolean; italic?: boolean; strikethrough?: boolean; link?: { url?: string } } } }[] };
};
type Content = { body?: Segment; headers?: Record<string, Segment>; footers?: Record<string, Segment>; documentStyle?: Record<string, string> };
type Tab = { tabProperties?: { title?: string; tabId?: string }; documentTab: Content; childTabs?: Tab[] };
type Document = Content & { documentId?: string; title?: string; revisionId?: string; tabs?: Tab[] };

export async function readDocument(api: GoogleApiClient, documentId: string, tabId?: string) {
  const doc = await api.request<Document>(docs + documentId, { query: { includeTabsContent: true } });
  const flatten = (tabs: Tab[]): Tab[] => tabs.flatMap(tab => [tab, ...flatten(tab.childTabs ?? [])]);
  const tabs = flatten(doc.tabs ?? [{ documentTab: doc }]).filter(t => !tabId || t.tabProperties?.tabId === tabId);
  if (!tabs.length) throw new Error("Tab not found");
  return { ...doc, tabs };
}

export function textOf(elements: Element[] = [], markdown = false): string {
  return elements.map(el => {
    if (el.table) {
      const rows = el.table.tableRows.map(row => row.tableCells.map(c => textOf(c.content, markdown).trim()).join(markdown ? " | " : "\t"));
      if (markdown && rows.length) rows.splice(1, 0, el.table.tableRows[0].tableCells.map(() => "---").join(" | "));
      return rows.join("\n") + "\n";
    }
    const p = el.paragraph;
    if (!p) return "";
    const heading = p.paragraphStyle?.namedStyleType?.match(/^HEADING_([1-6])$/);
    const prefix = heading ? "#".repeat(Number(heading[1])) + " " : p.bullet ? "  ".repeat(p.bullet.nestingLevel ?? 0) + "- " : "";
    return (markdown ? prefix : "") + (p.elements ?? []).map(({ textRun: r }) => {
      if (!r) return "\uFFFC";
      if (!markdown || !r.content.trim()) return r.content;
      const s = r.textStyle;
      const mark = (s?.strikethrough ? "~~" : "") + (s?.bold ? "**" : "") + (s?.italic ? "*" : "");
      const value = mark + r.content.trimEnd() + [...mark].reverse().join("");
      return (s?.link?.url ? `[${value}](${s.link.url})` : value) + r.content.slice(r.content.trimEnd().length);
    }).join("");
  }).join("");
}

const target = { document_id: id, tab_id: id.optional() };
const index = z.int().min(0);
const pt = (magnitude?: number) => magnitude === undefined ? undefined : { magnitude, unit: "PT" };
const hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional();
function docsColor(rgb?: string) {
  if (!rgb) return undefined;
  const channel = (start: number) => parseInt(rgb.slice(start, start + 2), 16) / 255;
  return { color: { rgbColor: { red: channel(1), green: channel(3), blue: channel(5) } } };
}
const rangeArgs = { ...target, segment_id: id.optional(), start_index: index, end_index: index };
function range(a: { start_index: number; end_index: number; segment_id?: string; tab_id?: string }) {
  if (a.end_index <= a.start_index) throw new Error("Empty or reversed text range");
  return { startIndex: a.start_index, endIndex: a.end_index, tabId: a.tab_id, segmentId: a.segment_id };
}
export function registerDocumentEditing(server: McpServer, api: GoogleApiClient) {
  const tool = tools(server);
  const apply = (docId: string, requests: unknown[], revision?: string) => api.request(`${docs}${docId}:batchUpdate`, {
    method: "POST", json: { requests, writeControl: revision ? { requiredRevisionId: revision } : undefined },
  });
  tool("get_doc_as_markdown", "Read tabs, headings, emphasis, links, lists and tables as Markdown; use list_drive_comments for discussion.", target, async a => {
    const doc = await readDocument(api, a.document_id, a.tab_id);
    return doc.tabs.map(tab => ({ ...tab.tabProperties, markdown: textOf(tab.documentTab.body?.content, true) }));
  });
  tool("inspect_doc_structure", "Read tab IDs, segment IDs, safe end positions, revision and element ranges in Docs UTF-16 indices.", {
    ...target, preview_chars: z.int().min(0).max(5000).optional(),
  }, async a => {
    const doc = await readDocument(api, a.document_id, a.tab_id);
    return { revisionId: doc.revisionId, tabs: doc.tabs.map(({ tabProperties, documentTab: tab }) => {
      const content = tab.body?.content ?? [];
      return { ...tabProperties, total_length: (content.at(-1)?.endIndex ?? 2) - 1, headers: tab.headers, footers: tab.footers,
        elements: content.map(el => ({ start: el.startIndex, end: el.endIndex, type: el.table ? "table" : el.paragraph ? "paragraph" : "other",
          text: textOf([el]).slice(0, a.preview_chars === 0 ? undefined : a.preview_chars ?? 100) })) };
    }) };
  });
  tool("debug_table_structure", "Inspect actual table cell text and insertion indices for one table in a tab.", {
    ...target, table_index: index.optional(),
  }, async a => {
    const doc = await readDocument(api, a.document_id, a.tab_id);
    const table = doc.tabs[0].documentTab.body?.content?.filter(el => el.table)[a.table_index ?? 0];
    return { found: !!table, startIndex: table?.startIndex, rows: table?.table?.tableRows.map(row => row.tableCells.map(c => ({
      insertionIndex: c.content?.[0]?.startIndex, text: textOf(c.content),
    }))) };
  });
  tool("manage_doc_tab", "Add, rename, move or delete a Docs tab; deleting also removes descendants.", {
    ...target, action: z.enum(["create", "rename", "move", "delete"]), title: name.optional(), index: index.optional(), parent_tab_id: id.optional(),
  }, a => {
    if (a.action === "create") return apply(a.document_id, [{ addDocumentTab: { tabProperties: {
      title: required(a.title, "title"), index: a.index, parentTabId: a.parent_tab_id,
    } } }]);
    const tabId = required(a.tab_id, "tab_id");
    if (a.action === "delete") return apply(a.document_id, [{ deleteTab: { tabId } }]);
    const props = a.action === "rename" ? { title: required(a.title, "title") } : { index: required(a.index, "index"), parentTabId: a.parent_tab_id };
    return apply(a.document_id, [{ updateDocumentTabProperties: { tabProperties: { tabId, ...props }, fields: fields(props) } }]);
  });
  tool("modify_doc_text", "Insert, replace or format a UTF-16 range in a tab or segment, optionally checking the inspected revision.", {
    ...rangeArgs, end_index: index.optional(), text: z.string().optional(), bold: z.boolean().optional(), italic: z.boolean().optional(),
    underline: z.boolean().optional(), strikethrough: z.boolean().optional(), font_size: z.number().positive().optional(), font_family: name.optional(),
    text_color: hex, background_color: hex, small_caps: z.boolean().optional(), baseline_offset: z.enum(["NONE", "SUPERSCRIPT", "SUBSCRIPT"]).optional(),
    required_revision_id: name.optional(),
  }, a => {
    const requests: unknown[] = [];
    if (a.text !== undefined) {
      if (a.end_index !== undefined) requests.push({ deleteContentRange: { range: range({ ...a, end_index: a.end_index }) } });
      if (a.text) requests.push({ insertText: { location: { index: a.start_index, tabId: a.tab_id, segmentId: a.segment_id }, text: a.text } });
    }
    const style = { bold: a.bold, italic: a.italic, underline: a.underline, strikethrough: a.strikethrough, fontSize: pt(a.font_size),
      foregroundColor: docsColor(a.text_color), backgroundColor: docsColor(a.background_color), smallCaps: a.small_caps, baselineOffset: a.baseline_offset,
      weightedFontFamily: a.font_family ? { fontFamily: a.font_family } : undefined };
    if (Object.values(style).some(v => v !== undefined)) {
      const end_index = a.text === undefined ? required(a.end_index, "end_index") : a.start_index + a.text.length;
      requests.push({ updateTextStyle: { range: range({ ...a, end_index }), textStyle: style, fields: fields(style) } });
    }
    if (!requests.length) throw new Error("No text or formatting supplied");
    return apply(a.document_id, requests, a.required_revision_id);
  });
  tool("update_paragraph_style", "Apply a named style, heading, alignment or spacing to a Docs paragraph range.", {
    ...rangeArgs, heading_level: index.max(6).optional(), alignment: z.enum(["CENTER", "START", "END", "JUSTIFIED"]).optional(),
    space_above: z.number().optional(), space_below: z.number().optional(), line_spacing: z.number().positive().optional(), keep_with_next: z.boolean().optional(),
  }, a => {
    const style = { namedStyleType: a.heading_level === undefined ? undefined : a.heading_level ? `HEADING_${a.heading_level}` : "NORMAL_TEXT",
      alignment: a.alignment, spaceAbove: pt(a.space_above), spaceBelow: pt(a.space_below), lineSpacing: a.line_spacing && a.line_spacing * 100, keepWithNext: a.keep_with_next };
    return apply(a.document_id, [{ updateParagraphStyle: { range: range(a), paragraphStyle: style, fields: fields(style) } }]);
  });
  tool("insert_doc_elements", "Insert an empty table, page break or list at a body index.", {
    ...target, index: index.min(1), element_type: z.enum(["table", "page_break", "list"]), rows: index.min(1).max(100).optional(),
    columns: index.min(1).max(50).optional(), items: z.array(name).min(1).max(100).optional(), ordered: z.boolean().optional(),
  }, a => {
    const location = { index: a.index, tabId: a.tab_id };
    if (a.element_type === "page_break") return apply(a.document_id, [{ insertPageBreak: { location } }]);
    if (a.element_type === "table") return apply(a.document_id, [{ insertTable: { location, rows: required(a.rows, "rows"), columns: required(a.columns, "columns") } }]);
    const text = required(a.items, "items").join("\n");
    return apply(a.document_id, [{ insertText: { location, text: text + "\n" } }, { createParagraphBullets: {
      range: { startIndex: a.index, endIndex: a.index + text.length, tabId: a.tab_id }, bulletPreset: a.ordered ? "NUMBERED_DECIMAL_ALPHA_ROMAN" : "BULLET_DISC_CIRCLE_SQUARE",
    } }]);
  });
  tool("insert_doc_image", "Insert a publicly readable Drive image by file ID only. This does not change sharing.", {
    ...target, index: index.min(1), file_id: z.string().regex(/^[\w-]+$/).max(256), width: z.number().positive().optional(), height: z.number().positive().optional(),
  }, a => apply(a.document_id, [{ insertInlineImage: { location: { index: a.index, tabId: a.tab_id },
    uri: `https://drive.google.com/uc?export=download&id=${a.file_id}`, objectSize: { width: pt(a.width), height: pt(a.height) } } }]));
  tool("create_table_with_data", "Insert and populate a rectangular table at an inspected Docs index (max 200 cells).", {
    ...target, index: index.min(1), table_data: z.array(z.array(z.string()).min(1).max(50)).min(1).max(100), required_revision_id: name.optional(),
  }, a => {
    const rows = a.table_data.length, columns = a.table_data[0].length;
    if (rows * columns > 200 || a.table_data.some(row => row.length !== columns)) throw new Error("Expected a rectangular table up to 200 cells");
    const requests: unknown[] = [{ insertTable: { rows, columns, location: { index: a.index, tabId: a.tab_id } } }];
    // A new table inserts a leading newline, table/row/cell starts, then an
    // empty paragraph. Fill backwards so earlier cell indices remain stable.
    for (let r = rows - 1; r >= 0; r--) for (let c = columns - 1; c >= 0; c--) {
      const cell = a.index + 4 + r * (columns * 2 + 1) + c * 2;
      if (a.table_data[r][c]) requests.push({ insertText: { location: { index: cell, tabId: a.tab_id }, text: a.table_data[r][c] } });
    }
    return apply(a.document_id, requests, a.required_revision_id);
  });
  tool("update_doc_headers_footers", "Replace an existing header or footer by inspected ID; create missing sections first via docs_batch_update.", {
    ...target, section_type: z.enum(["header", "footer"]), segment_id: id.optional(), content: z.string(),
  }, async a => {
    const doc = await readDocument(api, a.document_id, a.tab_id);
    const tab = doc.tabs[0].documentTab;
    const header = a.section_type === "header";
    const segmentId = required(a.segment_id ?? tab.documentStyle?.[header ? "defaultHeaderId" : "defaultFooterId"], "existing segment_id");
    const part = (header ? tab.headers : tab.footers)?.[segmentId];
    if (!part) throw new Error("Missing segment");
    const location = { tabId: a.tab_id, segmentId };
    const requests: unknown[] = [];
    const endIndex = (part.content?.at(-1)?.endIndex ?? 1) - 1;
    if (endIndex > 0) requests.push({ deleteContentRange: { range: { ...location, startIndex: 0, endIndex } } });
    if (a.content) requests.push({ insertText: { endOfSegmentLocation: location, text: a.content } });
    if (!requests.length) throw new Error("No changes requested");
    return apply(a.document_id, requests, doc.revisionId);
  });
}
