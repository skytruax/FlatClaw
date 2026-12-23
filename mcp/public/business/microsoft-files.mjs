import { bool, choice, get, graphId, int, list, object, text, write } from "./operations.mjs";
import { problemError, problems } from "../problems.mjs";

const page = { "skipToken?": text("nextSkipToken from the previous page", 4096) };
const next = ({ skipToken }) => ({ $top: 25, $skiptoken: skipToken });
const item = "/me/drive/items/{itemId}";
const itemFields = "id,name,size,webUrl,lastModifiedDateTime,folder,file,parentReference";
const folderName = { ...text("Folder name", 128), pattern: "^(?!\\.{1,2}$)[^/\\\\:*?\"<>|\\x00-\\x1f]+$" };
const newFolder = ({ name }) => ({ name, folder: {}, "@microsoft.graph.conflictBehavior": "fail" });
const drive = [
  get("get_drive", "Check OneDrive account, type and remaining space.", "/me/drive?$select=id,name,driveType,quota,webUrl"),
  get("get_drive_root", "Get the root item ID for file operations.", "/me/drive/root?$select=id,name,webUrl,folder"),
  get("list_file_versions", "List available versions of one OneDrive item.", `${item}/versions`, page, next),
  write("create_root_folder", "Create a new top-level OneDrive folder without overwriting an item.", "POST", "/me/drive/root/children",
    { name: folderName }, newFolder),
  write("move_drive_item", "Move one item within your drive. Its new parent can change inherited access.", "PATCH", item,
    { parentId: graphId }, ({ parentId }) => ({ parentReference: { id: parentId } })),
  write("copy_drive_item", "Request a copy into another folder on the same drive. Copying is asynchronous and the copy inherits destination access.",
    "POST", `${item}/copy`, { parentId: graphId, "name?": folderName }, ({ parentId, name }) => ({ parentReference: { id: parentId }, name })),
  write("restore_file_version", "Restore a previous revision as the current version.", "POST", `${item}/versions/{versionId}/restoreVersion`),
  write("check_out_file", "Check out a document for exclusive editing.", "POST", `${item}/checkout`),
  write("check_in_file", "Check in the edited document with a version comment.", "POST", `${item}/checkin`, { comment: text("Version comment", 512) }),
];

const uuid = "[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}";
const siteId = { type: "string", description: "Composite site ID from search_sites, or root", maxLength: 330,
  pattern: `^(?:root|[a-zA-Z0-9.-]+,${uuid},${uuid})$`, examples: ["root"] };
const site = "/sites/{siteId}", library = `${site}/lists/{listId}`;
const name = text("Name", 120);
const column = { ...text("Simple internal column name", 64), pattern: "^[A-Za-z][A-Za-z0-9_]*$", examples: ["Status"] };
const scalar = { anyOf: [text("Plain text", 1500), int(-1_000_000_000), bool], examples: ["Open"] };
const fields = list(object({ column, value: scalar }), 20);
function changes({ fields }) {
  const names = new Set();
  for (const field of fields) {
    const key = field.column.toLowerCase();
    if (names.has(key) || ["constructor", "prototype", "contenttypeid", "author", "editor", "id"].includes(key)) {
      throw problemError(problems.arguments);
    }
    names.add(key);
  }
  return Object.fromEntries(fields.map(f => [f.column, f.value]));
}
const sharepoint = [
  get("search_sites", "Find accessible SharePoint sites by keyword.", "/sites", { search: text("Site name or keyword", 200) }),
  get("get_site", "Read a SharePoint site or the tenant root.", `${site}?$select=id,displayName,webUrl,description`, { siteId }),
  get("list_site_drives", "List document libraries for a site.", `${site}/drives?$select=id,name,webUrl,driveType`, { siteId, ...page }, next),
  get("list_library_files", "Browse a SharePoint document library root.", `/drives/{driveId}/root/children?$select=${itemFields}`, page, next),
  get("list_library_folder", "Browse a document library subfolder.", `/drives/{driveId}/items/{folderId}/children?$select=${itemFields}`, page, next),
  get("list_site_lists", "Find SharePoint lists and their IDs.", `${site}/lists?$select=id,displayName,description,webUrl,list`, { siteId, ...page }, next),
  get("list_list_columns", "Inspect column internal names and types for a list.", `${library}/columns`, { siteId, ...page }, next),
  get("list_list_items", "Read SharePoint list items with field values.", `${library}/items?$expand=fields`, { siteId, ...page }, next),
  get("get_list_item", "Read a specific list item with its fields.", `${library}/items/{rowId}?$expand=fields`, { siteId }),
  write("create_library_folder", "Create a folder in a SharePoint document library. It inherits the parent permissions.", "POST",
    "/drives/{driveId}/items/{parentId}/children", { name: folderName }, newFolder),
  write("rename_library_item", "Rename a SharePoint file or folder.", "PATCH", "/drives/{driveId}/items/{itemId}", { name: folderName }),
  write("create_site_list", "Create a generic SharePoint list. Requires permission to manage lists.", "POST", `${site}/lists`,
    { siteId, displayName: name, "description?": text("List description") },
    ({ displayName, description }) => ({ displayName, description, list: { template: "genericList" } })),
  write("add_list_column", "Add a plain text, number or checkbox column to a list.", "POST", `${library}/columns`,
    { siteId, name: column, type: choice("text", "number", "boolean") }, ({ name, type }) => ({ name, [type]: {} })),
  write("create_list_item", "Create one SharePoint list item with named field values. Include all required columns.", "POST", `${library}/items`,
    { siteId, fields }, args => ({ fields: changes(args) })),
  write("update_list_item", "Update only the specified fields on one SharePoint list item.", "PATCH", `${library}/items/{rowId}/fields`,
    { siteId, fields }, changes),
];

const workbook = `${item}/workbook`;
const sheet = `${workbook}/worksheets/{sheetId}`;
const table = `${workbook}/tables/{tableId}`;
const range = `${sheet}/range(address='{address}')`;
const sheetId = { type: "string", pattern: `^(?:\\{${uuid}\\}|[A-Za-z0-9_-]{1,31})$`, examples: ["Sheet1"],
  description: "Use the worksheet ID from list_worksheets for names containing spaces" };
const sheetName = { ...text("Worksheet name", 31), pattern: "^[A-Za-z0-9_][A-Za-z0-9 _-]{0,30}$" };
const tableName = { ...text("Excel table name", 128), pattern: "^[A-Za-z_][A-Za-z0-9_]*$", examples: ["Forecast"] };
const grid = { sheetId, address: { type: "string", pattern: "^[A-Z]{1,3}[1-9][0-9]{0,6}(:[A-Z]{1,3}[1-9][0-9]{0,6})?$",
  description: "A1 address in this worksheet, at most 50 rows by 26 columns", examples: ["A1"] } };
const cell = { anyOf: [{ ...text("Literal text, not a formula", 500), pattern: "^[^=+@\\s-]" },
  { type: "number", minimum: -1e15, maximum: 1e15 }, bool], examples: ["Sample"] };
const rows = list(list(cell, 26), 50);
const color = { type: "string", pattern: "^#[A-Fa-f0-9]{6}$", examples: ["#0066AA"] };
const rowPage = { "skip?": int(0, 1_048_575), "limit?": int(1, 50) };
const rowQuery = ({ skip, limit = 25 }) => ({ $skip: skip, $top: limit });

// A narrow A1 grammar keeps OData expressions out of the address. Prevent
// accidental broadcast of one value across a whole cell range by Excel.
function checkGrid({ address, values }) {
  const [start, end = start] = address.split(":").map(ref => {
    const [, letters, digits] = /^([A-Z]+)([0-9]+)$/.exec(ref);
    return { x: [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0), y: Number(digits) };
  });
  const width = end.x - start.x + 1, height = end.y - start.y + 1;
  if (end.x > 16384 || end.y > 1048576 || width < 1 || width > 26 || height < 1 || height > 50 ||
      (values && (values.length !== height || values.some(row => row.length !== width)))) throw problemError(problems.arguments);
}

const excel = [
  get("list_worksheets", "List sheets in a OneDrive business workbook by item ID.", `${workbook}/worksheets`),
  get("list_workbook_tables", "List workbook tables and their IDs.", `${workbook}/tables`),
  get("list_table_columns", "Inspect Excel column names and positions.", `${table}/columns`),
  get("list_table_rows", "Read a page of table values.", `${table}/rows`, rowPage, rowQuery),
  get("list_worksheet_charts", "Inspect charts on a worksheet.", `${sheet}/charts`, { sheetId }),
  get("get_cell_range", "Read an Excel cell or a bounded rectangle of cells.", range, grid),
  write("add_worksheet", "Create a worksheet in the specified workbook.", "POST", `${workbook}/worksheets/add`, { name: sheetName }),
  write("rename_worksheet", "Rename a worksheet.", "PATCH", sheet, { sheetId, name: sheetName }),
  write("move_worksheet", "Move an Excel sheet to a zero-based tab position.", "PATCH", sheet, { sheetId, position: int(0, 1000) }),
  write("write_cell_range", "Replace values in an exact rectangle with literal values. The matrix must match the address dimensions.",
    "PATCH", range, { ...grid, values: rows }),
  write("set_range_fill", "Change an Excel range background color.", "PATCH", `${range}/format/fill`, { ...grid, color }),
  write("set_range_font", "Style text in a cell range.", "PATCH", `${range}/format/font`, { ...grid, bold: bool, "italic?": bool, "color?": color }),
  write("format_range", "Set cell wrapping and optional alignment.", "PATCH", `${range}/format`,
    { ...grid, wrapText: bool, "horizontalAlignment?": choice("Left", "Center", "Right") }),
  write("create_excel_table", "Convert a bounded range into a table. State whether the first row contains headers.",
    "POST", `${sheet}/tables/add`, { ...grid, hasHeaders: bool }, ({ address, hasHeaders }) => ({ address, hasHeaders })),
  write("rename_excel_table", "Rename a table in the workbook.", "PATCH", table, { name: tableName }),
  write("style_excel_table", "Set an Excel table style and optional total row.", "PATCH", table,
    { style: choice("TableStyleLight1", "TableStyleMedium2", "TableStyleMedium9", "TableStyleDark1"), "showTotals?": bool }),
  write("append_table_rows", "Append literal rows in table column order.", "POST", `${table}/rows/add`, { values: rows },
    ({ values }) => {
      if (values.some(row => row.length !== values[0].length)) throw problemError(problems.arguments);
      return { values };
    }),
  write("sort_excel_table", "Reorder a table by one zero-based column index.", "POST", `${table}/sort/apply`,
    { key: int(0, 16383), ascending: bool }, ({ key, ascending }) => ({ fields: [{ key, ascending }] })),
  write("clear_table_filters", "Remove all filters from one Excel table.", "POST", `${table}/clearFilters`),
  write("reapply_table_filters", "Reapply table filters after editing values.", "POST", `${table}/reapplyFilters`),
  write("calculate_workbook", "Recalculate changed cells in the workbook.", "POST", `${workbook}/application/calculate`,
    {}, () => ({ calculationType: "Recalculate" })),
];
for (const op of excel) if (op.inputSchema.properties.address) op.validate = checkGrid;

export default [...drive, ...sharepoint, ...excel];
