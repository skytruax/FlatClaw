import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { GoogleApiClient } from "../google-client.js";
import { handleToolCall, formatData, formatSuccess } from "../tool-helpers.js";
import { batch, id } from "./workspace.js";
import { metadata, upload } from "./files.js";
import { readDocument, textOf } from "./document-editing.js";

const DOCS = "https://docs.googleapis.com/v1";
const DRIVE = "https://www.googleapis.com/drive/v3";

export function registerDocsTools(server: McpServer, api: GoogleApiClient): void {
  server.tool(
    "docs_get",
    "Read a Google Doc as plain text, including tables and nested tabs, or one tab by ID.",
    {
      doc_id: id, tab_id: id.optional(),
    },
    async ({ doc_id, tab_id }) =>
      handleToolCall(async () => {
        const r = await readDocument(api, doc_id, tab_id);
        return formatData({
          documentId: r.documentId,
          title: r.title,
          text: r.tabs.map(t => textOf(t.documentTab.body?.content)).join("\n"),
        });
      }),
  );

  server.tool(
    "docs_get_raw",
    "Get a Google Doc's full structural API response (paragraphs, runs, lists, tables, named ranges).",
    {
      doc_id: id, include_tabs: z.boolean().optional(),
    },
    async ({ doc_id, include_tabs }) =>
      handleToolCall(async () => {
        const r = await api.request(
          `${DOCS}/documents/${encodeURIComponent(doc_id)}`, { query: { includeTabsContent: include_tabs } },
        );
        return formatData(r);
      }),
  );

  server.tool(
    "docs_create",
    "Create a new Google Doc. Optionally drop initial content via the body parameter; otherwise the doc is empty.",
    {
      title: z.string(),
      body: z.string().optional(),
      parent_folder_id: id.optional(),
    },
    async ({ title, body, parent_folder_id }) =>
      handleToolCall(async () => {
        // Drive conversion combines title, folder and body in one approved mutation.
        const meta = metadata(title, parent_folder_id, "application/vnd.google-apps.document");
        if (body) return formatData(await upload(api, meta, "text/plain", Buffer.from(body)));
        if (parent_folder_id) return formatData(await api.request(`${DRIVE}/files`, { method: "POST", json: meta, query: { supportsAllDrives: true } }));
        return formatData(await api.request(`${DOCS}/documents`, { method: "POST", json: { title } }));
      }),
  );

  server.tool(
    "docs_append",
    "Append text to the end of a Google Doc.",
    {
      doc_id: id, tab_id: id.optional(),
      text: z.string(),
    },
    async ({ doc_id, text, tab_id }) =>
      handleToolCall(async () => {
        await api.request(`${DOCS}/documents/${encodeURIComponent(doc_id)}:batchUpdate`, {
          method: "POST",
          json: {
            requests: [{ insertText: { endOfSegmentLocation: { tabId: tab_id }, text } }],
          },
        });
        return formatSuccess(`appended ${text.length} chars to ${doc_id}`);
      }),
  );

  server.tool(
    "docs_replace_all",
    "Find and replace all occurrences of `find` with `replace` across the doc body.",
    {
      doc_id: id, tab_id: id.optional(),
      find: z.string(),
      replace: z.string(),
      match_case: z.boolean().optional(),
    },
    async ({ doc_id, find, replace, match_case, tab_id }) =>
      handleToolCall(async () => {
        const result = await api.request(
          `${DOCS}/documents/${encodeURIComponent(doc_id)}:batchUpdate`,
          {
            method: "POST",
            json: {
              requests: [
                {
                  replaceAllText: {
                    containsText: { text: find, matchCase: match_case ?? false },
                    replaceText: replace,
                    tabsCriteria: tab_id ? { tabIds: [tab_id] } : undefined,
                  },
                },
              ],
            },
          },
        );
        return formatSuccess(`replaced occurrences of "${find}"`, result);
      }),
  );

  server.tool(
    "docs_batch_update",
    "Apply native Docs edits atomically, including tabs, tables, styles, list items, headers and named ranges.",
    {
      doc_id: id, required_revision_id: z.string().optional(),
      requests: batch("insertText deleteContentRange replaceAllText insertTable insertTableRow insertTableColumn deleteTableRow deleteTableColumn mergeTableCells unmergeTableCells pinTableHeaderRows updateTableCellStyle updateTableColumnProperties updateTableRowStyle updateParagraphStyle updateTextStyle createParagraphBullets deleteParagraphBullets insertPageBreak insertSectionBreak createNamedRange deleteNamedRange replaceNamedRangeContent updateSectionStyle updateDocumentStyle createHeader createFooter deleteHeader deleteFooter addDocumentTab updateDocumentTabProperties deleteTab insertPerson insertDate"),
    },
    async ({ doc_id, requests, required_revision_id }) =>
      handleToolCall(async () => {
        const result = await api.request(
          `${DOCS}/documents/${encodeURIComponent(doc_id)}:batchUpdate`,
          { method: "POST", json: { requests, writeControl: required_revision_id ? { requiredRevisionId: required_revision_id } : undefined } },
        );
        return formatSuccess(
          `batchUpdate applied (${requests.length} request(s))`,
          result,
        );
      }),
  );
}
