import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

const nodeId = z.string().max(256).regex(/^I?\d+:\d+(;\d+:\d+)*$/);
const nodeIds = z.array(nodeId).min(1).max(50).refine(ids => new Set(ids).size === ids.length);
const x = z.number().min(-1_000_000).max(1_000_000);
const position = { x, y: x };
const size = z.number().min(0.01).max(100_000);
const dimensions = { width: size, height: size };
const parentId = nodeId.optional();
const create = { ...position, parentId, name: z.string().max(256).optional() };
const channel = z.number().min(0).max(1);
const color = { r: channel, g: channel, b: channel, a: channel.optional() };
const paint = z.strictObject(color).optional();
const length = z.number().min(0).max(10_000);
const padding = {
  paddingTop: length.optional(), paddingBottom: length.optional(),
  paddingLeft: length.optional(), paddingRight: length.optional(),
};
const align = {
  primaryAxisAlignItems: z.enum(["MIN", "MAX", "CENTER", "SPACE_BETWEEN"]).optional(),
  counterAxisAlignItems: z.enum(["MIN", "MAX", "CENTER", "BASELINE"]).optional(),
};
const sizing = z.enum(["FIXED", "FILL", "HUG"]).optional();
const layoutSizing = { layoutSizingHorizontal: sizing, layoutSizingVertical: sizing };
const layoutMode = z.enum(["NONE", "HORIZONTAL", "VERTICAL"]);
const layoutWrap = z.enum(["WRAP", "NO_WRAP"]).optional();
const itemSpacing = z.number().min(-10_000).max(10_000).optional();
const annotation = {
  nodeId, annotationId: z.string().regex(/^note-\d+$/).optional(), labelMarkdown: z.string().min(1).max(4096),
  categoryId: z.string().regex(/^[\w:-]{1,128}$/).optional(),
  properties: z.array(z.strictObject({ type: z.string().regex(/^[a-zA-Z]{1,64}$/) })).max(32).optional(),
};
const text = z.string().max(32_768);

function operation(name: string, description: string, write: boolean, shape: z.ZodRawShape) {
  const schema = z.strictObject(shape);
  const tool: Tool = {
    name, description, annotations: { readOnlyHint: !write },
    inputSchema: z.toJSONSchema(schema, { target: "draft-7", io: "input" }) as Tool["inputSchema"],
  };
  return { tool, write, schema };
}

const operations = [
  operation("join_channel", "Confirm the explicitly paired plugin and active document. No shared or selectable channels.", false,
    { channel: z.literal("paired").optional() }),
  operation("get_document_info", "Read the paired file, pages and active page's top-level layers.", false, {}),
  operation("get_selection", "Read the active selection.", false, {}),
  operation("read_my_design", "Inspect the selection and a bounded tree of its children with design details.", false, {}),
  operation("get_node_info", "Inspect a node and its children by Figma ID.", false, { nodeId }),
  operation("get_nodes_info", "Inspect multiple nodes in the paired file.", false, { nodeIds }),
  operation("get_local_components", "List local components in the file. Use id for local instances, publishedKey for libraries.", false, {}),
  operation("get_styles", "List local paint, text, grid and effect styles.", false, {}),
  operation("scan_nodes_by_types", "Find descendants by Figma node types, e.g. FRAME or COMPONENT.", false,
    { nodeId, types: z.array(z.string().regex(/^[A-Z_]{1,48}$/)).min(1).max(40) }),
  operation("scan_text_nodes", "Read text layers in a subtree, including node IDs and characters.", false, { nodeId }),
  operation("get_reactions", "Read prototype interactions on nodes. This never creates connections.", false, { nodeIds }),
  operation("get_annotations", "Read annotations under a node, with session-local annotation IDs for edits.", false,
    { nodeId, includeCategories: z.boolean().optional() }),
  operation("get_instance_overrides", "Read overrides and component properties from an instance (defaults to selection).", false,
    { nodeId: nodeId.optional() }),
  operation("export_node_as_image", "Return a base64 export inline, not a file path. Scale applies to PNG/JPG. Maximum 1.5 MB.", false,
    { nodeId, format: z.enum(["PNG", "JPG", "SVG", "PDF"]).default("PNG"), scale: z.number().min(0.01).max(4).default(1) }),

  operation("create_frame", "Create a frame with optional auto layout, paint and parent. Colors are RGBA from 0 to 1.", true, {
    ...create, ...dimensions, fillColor: paint, strokeColor: paint, strokeWeight: length.optional(),
    layoutMode: layoutMode.optional(), layoutWrap, itemSpacing, ...padding, ...align, ...layoutSizing,
  }),
  operation("create_rectangle", "Create a rectangle, optionally inside a parent.", true, { ...create, ...dimensions }),
  operation("create_text", "Create Inter text with optional size, weight and RGBA color.", true, {
    ...create, text, fontSize: z.number().min(1).max(1000).default(14),
    fontWeight: z.int().min(100).max(900).multipleOf(100).default(400), fontColor: paint,
  }),
  operation("create_component_instance", "Instantiate exactly one local componentId or published library componentKey.", true, {
    ...position, parentId, componentId: nodeId.optional(), componentKey: z.string().regex(/^[a-fA-F0-9]{40}$/).optional(),
  }),
  operation("clone_node", "Duplicate a layer with optional new coordinates.", true, { nodeId, x: x.optional(), y: x.optional() }),
  operation("move_node", "Move a layer relative to its parent.", true, { nodeId, ...position }),
  operation("resize_node", "Resize a layer in pixels.", true, { nodeId, ...dimensions }),
  operation("delete_node", "Remove a layer and its children.", true, { nodeId }),
  operation("delete_multiple_nodes", "Remove the specified layers and their children.", true, { nodeIds }),
  operation("set_fill_color", "Replace fills with a solid color. RGBA channels range from 0 to 1.", true, { nodeId, ...color }),
  operation("set_stroke_color", "Set a solid RGBA stroke with optional pixel weight.", true, { nodeId, ...color, weight: length.optional() }),
  operation("set_corner_radius", "Round all or selected corners (top left, top right, bottom right, bottom left).", true,
    { nodeId, radius: length, corners: z.array(z.boolean()).length(4).optional() }),
  operation("set_layout_mode", "Set frame layout direction and optional wrapping.", true, { nodeId, layoutMode, layoutWrap }),
  operation("set_padding", "Set individual auto-layout padding values in pixels.", true, { nodeId, ...padding }),
  operation("set_axis_align", "Align children on the primary and counter axes.", true, { nodeId, ...align }),
  operation("set_layout_sizing", "Set horizontal or vertical sizing. FILL requires an auto-layout parent.", true, { nodeId, ...layoutSizing }),
  operation("set_item_spacing", "Set auto-layout spacing; counterAxisSpacing requires wrapping.", true,
    { nodeId, itemSpacing, counterAxisSpacing: length.optional() }),
  operation("set_text_content", "Replace one text node's characters.", true, { nodeId, text }),
  operation("set_multiple_text_contents", "Replace text on named layers within the specified subtree.", true,
    { nodeId, text: z.array(z.strictObject({ nodeId, text })).min(1).max(50) }),
  operation("set_annotation", "Add a Markdown note or update an annotationId returned by get_annotations.", true, annotation),
  operation("set_multiple_annotations", "Add or edit notes on nodes within the specified subtree.", true,
    { nodeId, annotations: z.array(z.strictObject(annotation)).min(1).max(50) }),
  operation("set_focus", "Select one layer and bring it into view.", true, { nodeId }),
  operation("set_selections", "Select multiple layers on the same page and bring them into view.", true, { nodeIds }),
  operation("set_instance_overrides", "Swap target instances to the source component and apply component properties and supported layer overrides.", true,
    { sourceInstanceId: nodeId, targetNodeIds: nodeIds }),
  operation("set_default_connector", "Use an existing FigJam connector or Design line as this session's style (defaults to selection).", true,
    { connectorId: nodeId.optional() }),
  operation("create_connections", "Connect layers on the current page. Uses native FigJam connectors or static labeled lines in Design.", true,
    { connections: z.array(z.strictObject({ startNodeId: nodeId, endNodeId: nodeId, text: z.string().max(512).optional() })).min(1).max(30) }),
];

export const canvasTools: Array<{ tool: Tool; write: boolean }> = operations.map(({ tool, write }) => ({ tool, write }));

export function canvasOperation(name: string, args: unknown) {
  const operation = operations.find(item => item.tool.name === name);
  const parsed = operation?.schema.safeParse(args);
  if (!operation || !parsed?.success) throw new Error("Invalid Figma Canvas operation or arguments.");
  const data = parsed.data;
  const json = JSON.stringify(data);
  if (Buffer.byteLength(json) > 64 * 1024 || /fc_canvas_(pair|session)_/.test(json) ||
      (name === "create_component_instance" && !!data.componentId === !!data.componentKey) ||
      (name.startsWith("set_") && Object.keys(data).length === 1 && data.nodeId && name !== "set_focus")) {
    throw new Error("Invalid Figma Canvas arguments.");
  }
  return { name, args: data, write: operation.write };
}
