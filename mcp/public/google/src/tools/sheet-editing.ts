import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { GoogleApiClient } from "../google-client.js";
import { fields, id, name, required, tools } from "./workspace.js";

const sheets = "https://sheets.googleapis.com/v4/spreadsheets/";
const n = z.int().nonnegative();
const grid = z.strictObject({ sheetId: n, startRowIndex: n, endRowIndex: n, startColumnIndex: n, endColumnIndex: n })
  .refine(r => r.startRowIndex < r.endRowIndex && r.startColumnIndex < r.endColumnIndex)
  .describe("GridRange: numeric sheetId, zero-based row and column bounds, exclusive ends");
const hex = z.string().regex(/^#[0-9a-f]{6}$/i);
function color(value?: string) {
  if (!value) return;
  const c = (i: number) => parseInt(value.slice(i, i + 2), 16) / 255;
  return { red: c(1), green: c(3), blue: c(5) };
}

export function registerSheetEditing(server: McpServer, api: GoogleApiClient) {
  const tool = tools(server);
  const target = { spreadsheet_id: id };
  const apply = (key: string, ...requests: unknown[]) => api.request(`${sheets}${key}:batchUpdate`, { method: "POST", json: { requests } });
  tool("list_sheet_tables", "List structured tables with IDs, ranges and columns per tab.", target, a =>
    api.request(sheets + a.spreadsheet_id, { query: { fields: "sheets(properties(sheetId,title),tables)" } }));
  tool("append_table_rows", "Append typed values within a structured table and extend the table.", {
    ...target, table_id: id, values: z.array(z.array(z.union([z.string(), z.boolean(), z.number(), z.null()])).min(1).max(500)).min(1).max(1000),
  }, a => {
    const rows = a.values.map(row => ({ values: row.map(v => v === null ? {} : { userEnteredValue:
      typeof v === "string" ? { stringValue: v } : typeof v === "boolean" ? { boolValue: v } : { numberValue: v } }) }));
    return apply(a.spreadsheet_id, { appendCells: { tableId: a.table_id, rows, fields: "userEnteredValue" } });
  });
  tool("format_sheet_range", "Format cells using a GridRange from numeric sheet ID and zero-based bounds; optional merge and dropdown validation.", {
    ...target, range: grid, bold: z.boolean().optional(), italic: z.boolean().optional(), font_size: n.positive().optional(),
    text_color: hex.optional(), background_color: hex.optional(), wrap_strategy: z.enum(["WRAP", "CLIP", "OVERFLOW_CELL"]).optional(),
    horizontal_alignment: z.enum(["LEFT", "CENTER", "RIGHT"]).optional(), merge_cells: z.boolean().optional(), dropdown_values: z.array(name).max(100).optional(),
  }, a => {
    const range = a.range;
    const textFormat = { bold: a.bold, italic: a.italic, fontSize: a.font_size, foregroundColor: color(a.text_color) };
    const style = { backgroundColor: color(a.background_color), wrapStrategy: a.wrap_strategy, horizontalAlignment: a.horizontal_alignment };
    const keys = (obj: Record<string, unknown>, prefix: string) => Object.keys(obj).filter(k => obj[k] !== undefined).map(k => prefix + k);
    const mask = [...keys(style, "userEnteredFormat."), ...keys(textFormat, "userEnteredFormat.textFormat.")];
    const requests: unknown[] = [];
    if (mask.length) requests.push({ repeatCell: { range, cell: { userEnteredFormat: { ...style, textFormat } }, fields: mask.join(",") } });
    if (a.merge_cells !== undefined) requests.push(a.merge_cells ? { mergeCells: { range, mergeType: "MERGE_ALL" } } : { unmergeCells: { range } });
    if (a.dropdown_values) requests.push({ setDataValidation: { range, rule: a.dropdown_values.length ? { strict: true, showCustomUi: true,
      condition: { type: "ONE_OF_LIST", values: a.dropdown_values.map(userEnteredValue => ({ userEnteredValue })) } } : undefined } });
    if (!requests.length) throw new Error("No formatting specified");
    return apply(a.spreadsheet_id, ...requests);
  });
  tool("manage_conditional_formatting", "Add, replace or remove a native Sheets conditional rule by zero-based index.", {
    ...target, action: z.enum(["add", "update", "delete"]), rule_index: n, sheet_id: n,
    rule: z.strictObject({ ranges: z.array(grid).min(1).max(100), booleanRule: z.record(z.string(), z.unknown()).optional(), gradientRule: z.record(z.string(), z.unknown()).optional() }).optional(),
  }, a => {
    const sheetId = a.sheet_id, index = a.rule_index;
    if (a.action === "delete") return apply(a.spreadsheet_id, { deleteConditionalFormatRule: { sheetId, index } });
    const rule = required(a.rule, "rule");
    if (!!rule.booleanRule === !!rule.gradientRule || rule.ranges.some(r => r.sheetId !== sheetId) || /(?:IMAGE|IMPORT\w*)\s*\(/i.test(JSON.stringify(rule))) throw new Error("Invalid rule");
    return apply(a.spreadsheet_id, a.action === "add" ? { addConditionalFormatRule: { index, rule } } : { updateConditionalFormatRule: { sheetId, index, rule } });
  });
  tool("manage_named_range", "Create, update or delete a named range; list IDs with sheets_get_metadata.", {
    ...target, action: z.enum(["create", "update", "delete"]), named_range_id: id.optional(), name: name.optional(), range: grid.optional(),
  }, a => {
    if (a.action === "create") return apply(a.spreadsheet_id, { addNamedRange: { namedRange: { name: required(a.name, "name"), range: required(a.range, "range") } } });
    const namedRangeId = required(a.named_range_id, "named_range_id");
    if (a.action === "delete") return apply(a.spreadsheet_id, { deleteNamedRange: { namedRangeId } });
    const props = { name: a.name, range: a.range };
    return apply(a.spreadsheet_id, { updateNamedRange: { namedRange: { namedRangeId, ...props }, fields: fields(props) } });
  });
  tool("manage_sheet_tab", "Rename, reposition, hide, color, delete or duplicate a tab using its numeric ID.", {
    ...target, action: z.enum(["update", "delete", "duplicate"]), sheet_id: n, title: name.optional(), index: n.optional(), hidden: z.boolean().optional(), tab_color: hex.optional(),
  }, a => {
    const sheetId = a.sheet_id;
    if (a.action === "delete") return apply(a.spreadsheet_id, { deleteSheet: { sheetId } });
    if (a.action === "duplicate") return apply(a.spreadsheet_id, { duplicateSheet: { sourceSheetId: sheetId, newSheetName: a.title, insertSheetIndex: a.index } });
    const props = { title: a.title, index: a.index, hidden: a.hidden, tabColor: color(a.tab_color) };
    return apply(a.spreadsheet_id, { updateSheetProperties: { properties: { sheetId, ...props }, fields: fields(props) } });
  });
  tool("resize_sheet_dimensions", "Resize, auto-fit, hide, unhide, insert or delete rows or columns using zero-based bounds.", {
    ...target, sheet_id: n, dimension: z.enum(["ROWS", "COLUMNS"]), start: n, end: n, action: z.enum(["auto", "resize", "hide", "unhide", "insert", "delete"]), pixels: n.positive().optional(),
  }, a => {
    if (a.end <= a.start) throw new Error("Invalid dimension range");
    const range = { sheetId: a.sheet_id, dimension: a.dimension, startIndex: a.start, endIndex: a.end };
    if (a.action === "auto") return apply(a.spreadsheet_id, { autoResizeDimensions: { dimensions: range } });
    if (a.action === "insert" || a.action === "delete") return apply(a.spreadsheet_id, { [`${a.action}Dimension`]: { range } });
    const properties = a.action === "resize" ? { pixelSize: required(a.pixels, "pixels") } : { hiddenByUser: a.action === "hide" };
    return apply(a.spreadsheet_id, { updateDimensionProperties: { range, properties, fields: fields(properties) } });
  });
  tool("move_sheet_rows", "Insert rows in another tab, copy full rows and delete originals in one batch (one-based row numbers).", {
    ...target, source_sheet_id: n, destination_sheet_id: n, start_row: n.positive(), end_row: n.positive(), destination_row: n.positive(),
  }, a => {
    const start = a.start_row - 1, dest = a.destination_row - 1, count = a.end_row - start;
    if (count <= 0 || a.source_sheet_id === a.destination_sheet_id) throw new Error("Choose valid rows and different tabs");
    const source = { sheetId: a.source_sheet_id, startRowIndex: start, endRowIndex: a.end_row };
    const destination = { sheetId: a.destination_sheet_id, startRowIndex: dest, endRowIndex: dest + count };
    return apply(a.spreadsheet_id, { insertDimension: { range: { sheetId: destination.sheetId, dimension: "ROWS", startIndex: dest, endIndex: dest + count } } },
      { copyPaste: { source, destination, pasteType: "PASTE_NORMAL" } }, { deleteDimension: { range: { sheetId: source.sheetId, dimension: "ROWS", startIndex: start, endIndex: a.end_row } } });
  });
}
