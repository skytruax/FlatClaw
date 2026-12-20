import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { build } from "./build.mjs";

test("offline build pins the one allowed endpoint and never follows redirects", async () => {
  const origin = "https://portal.example.org", id = "202612201200";
  const files = await build(origin, id);
  const manifest = JSON.parse(files["manifest.json"]);
  assert.equal(manifest.id, id);
  assert.deepEqual(manifest.networkAccess.allowedDomains, [`${origin}/api/portal/me/figma-canvas/bridge`]);
  const ui = files[manifest.ui];
  assert.ok(ui.includes(`const endpoint = "${manifest.networkAccess.allowedDomains[0]}"`));
  assert.match(ui, /credentials: "omit", redirect: "error"/);
  assert.doesNotMatch(files[manifest.main], /fetch\(|WebSocket|eval\(|clientStorage|fc_canvas_/);
  execFileSync(process.execPath, ["--check"], { input: ui.split("<script>")[1].split("</script>")[0] });
  for (const value of ["http://portal.example.org", "https://*.example.org", "https://a@portal.example.org",
    origin + "/elsewhere", origin + "?url=elsewhere", origin + "#hash"]) await assert.rejects(build(value, id));
  await assert.rejects(build(origin, "not-a-plugin-id"));
});

test("all 40 host actions execute on synthetic Figma nodes only", async t => {
  const layers = new Map();
  let reply, seq = 0;
  const page = { id: "0:1", name: "Page", type: "PAGE", selection: [], children: [], loadAsync: async () => {}, appendChild };
  const root = { id: "0:0", name: "Example", type: "DOCUMENT", children: [page],
    findAllWithCriteria: ({ types }) => Array.from(layers.values()).filter(layer => types.includes(layer.type)) };
  page.parent = root;
  layers.set(page.id, page);
  function appendChild(layer) {
    if (layer.parent) layer.parent.children = layer.parent.children.filter(child => child !== layer);
    layer.parent = this;
    this.children.push(layer);
  }
  function create(type) {
    const layer = { id: `1:${++seq}`, name: type, type, children: [], appendChild, annotations: [],
      x: seq * 20, y: 10, width: 10, height: 10, fills: [], strokes: [], strokeWeight: 1,
      cornerRadius: 0, topLeftRadius: 0, layoutMode: "NONE", layoutWrap: "NO_WRAP", layoutSizingHorizontal: "FIXED",
      itemSpacing: 0, primaryAxisAlignItems: "MIN", paddingLeft: 0, visible: true,
      get absoluteBoundingBox() { return { x: this.x, y: this.y, width: this.width, height: this.height }; },
      resize(w, h) { this.width = w; this.height = h; },
      clone() { return create(type); },
      remove() { this.removed = true; layers.delete(this.id); },
      async exportAsync(settings) { this.exportSettings = settings; return new Uint8Array([1, 2, 3]); },
    };
    layers.set(layer.id, layer);
    page.appendChild(layer);
    return layer;
  }
  const component = Object.assign(create("COMPONENT"), {
    key: "a".repeat(40), getPublishStatusAsync: async () => "CURRENT",
    createInstance() {
      const instance = create("INSTANCE");
      return Object.assign(instance, { getMainComponentAsync: async () => component, overrides: [], componentProperties: {},
        swapComponent(c) { this.swapped = c.id; }, setProperties(props) { this.applied = props; } });
    },
  });
  globalThis.__html__ = "synthetic";
  globalThis.figma = {
    root, currentPage: page, editorType: "figma", mixed: Symbol(), showUI() {},
    ui: { postMessage(result) { reply = result; } }, viewport: { scrollAndZoomIntoView() {} },
    getNodeByIdAsync: async id => layers.get(id), importComponentByKeyAsync: async key => key === component.key && component,
    loadAllPagesAsync: async () => {}, loadFontAsync: async font => assert.ok(font.style),
    getLocalPaintStylesAsync: async () => [{ name: "Brand" }], getLocalTextStylesAsync: async () => [],
    getLocalEffectStylesAsync: async () => [], getLocalGridStylesAsync: async () => [],
    createFrame: () => create("FRAME"), createRectangle: () => create("RECTANGLE"), createText: () => create("TEXT"),
    createLine: () => create("LINE"), createConnector: () => Object.assign(create("CONNECTOR"), { text: { fontName: { style: "Regular" } } }),
    base64Encode: bytes => Buffer.from(bytes).toString("base64"),
    annotations: { getAnnotationCategoriesAsync: async () => [{ id: "1:1", label: "Design" }] },
  };
  t.after(() => { delete globalThis.figma; delete globalThis.__html__; });
  await import("./code.js");
  const called = new Set();
  async function call(name, args = {}, ok = true) {
    const id = (++seq).toString(16).padStart(32, "0");
    await figma.ui.onmessage({ op: "perform", job: { name, args, id, ttlMs: 10000 } });
    assert.equal(reply.id, id);
    assert.equal(reply.ok, ok, name);
    if (ok) called.add(name);
    return reply.result;
  }
  assert.equal((await call("join_channel")).document, "Example");
  await call("join_channel", { channel: "not-paired" }, false);
  const box = { x: 10, y: 20, width: 200, height: 80 };
  const frame = await call("create_frame", { ...box, layoutMode: "HORIZONTAL", paddingLeft: 8 });
  const rect = await call("create_rectangle", { ...box, parentId: frame.id });
  const text = await call("create_text", { x: 0, y: 0, text: "First", fontSize: 14, fontWeight: 400, parentId: frame.id });
  const nodeId = frame.id, nodeIds = [rect.id, text.id];
  await call("set_focus", { nodeId });
  assert.equal((await call("get_selection")).nodes[0].id, frame.id);
  assert.equal((await call("read_my_design")).nodes.length, 3);
  assert.equal((await call("get_document_info")).document, "Example");
  await call("set_selections", { nodeIds });
  assert.equal((await call("get_nodes_info", { nodeIds })).nodes.length, 2);
  assert.equal((await call("get_node_info", { nodeId })).nodes[0].paddingLeft, 8);
  assert.equal((await call("get_reactions", { nodeIds })).nodes.length, 2);
  assert.equal((await call("get_styles")).styles[0].name, "Brand");
  assert.equal((await call("get_local_components")).components[0].publishedKey, component.key);
  assert.equal((await call("scan_nodes_by_types", { nodeId, types: ["RECTANGLE"] })).nodes[0].id, rect.id);
  await call("set_text_content", { nodeId: text.id, text: "Second" });
  assert.equal(layers.get(text.id).characters, "Second");
  await call("set_multiple_text_contents", { nodeId: rect.id, text: [{ nodeId: text.id, text: "wrong scope" }] }, false);
  await call("set_multiple_text_contents", { nodeId, text: [{ nodeId: text.id, text: "Third" }] });
  assert.equal((await call("scan_text_nodes", { nodeId })).nodes[0].characters, "Third");
  await call("set_fill_color", { nodeId, r: 0, g: 0.5, b: 1, a: 0 });
  assert.equal(layers.get(nodeId).fills[0].opacity, 0);
  await call("set_stroke_color", { nodeId, r: 0.2, g: 0, b: 0, weight: 4 });
  await call("set_corner_radius", { nodeId, radius: 6, corners: [true, false, false, false] });
  assert.equal(layers.get(nodeId).topLeftRadius, 6);
  await call("set_layout_mode", { nodeId, layoutMode: "VERTICAL" });
  await call("set_padding", { nodeId, paddingLeft: 3 });
  await call("set_axis_align", { nodeId, primaryAxisAlignItems: "CENTER" });
  await call("set_layout_sizing", { nodeId, layoutSizingHorizontal: "HUG" });
  assert.equal((await call("set_item_spacing", { nodeId, itemSpacing: 10 })).itemSpacing, 10);
  await call("set_annotation", { nodeId: rect.id, labelMarkdown: "Note" });
  const notes = await call("get_annotations", { nodeId, includeCategories: true });
  const annotationId = notes.nodes[0].annotations[0].annotationId;
  await call("set_multiple_annotations", { nodeId, annotations: [{ nodeId: rect.id, annotationId, labelMarkdown: "Changed" }] });
  await call("set_annotation", { nodeId: rect.id, annotationId, labelMarkdown: "stale" }, false);
  assert.equal(layers.get(rect.id).annotations[0].labelMarkdown, "Changed");
  const source = await call("create_component_instance", { componentId: component.id, x: 1, y: 2 });
  const target = await call("create_component_instance", { componentKey: component.key, x: 3, y: 4 });
  layers.get(source.id).componentProperties = { Show: { value: false, type: "BOOLEAN" } };
  layers.get(source.id).overrides = [{ id: source.id, overriddenFields: ["visible"] }];
  layers.get(source.id).visible = false;
  assert.equal((await call("get_instance_overrides", { nodeId: source.id })).layers[0].values.visible, false);
  await call("set_instance_overrides", { sourceInstanceId: source.id, targetNodeIds: [target.id] });
  assert.equal(layers.get(target.id).visible, false);
  assert.equal(layers.get(target.id).applied.Show, false);
  assert.equal((await call("export_node_as_image", { nodeId, format: "PNG", scale: 2 })).data, "AQID");
  const clone = await call("clone_node", { nodeId });
  await call("move_node", { nodeId: clone.id, x: 100, y: 120 });
  assert.equal((await call("resize_node", { nodeId: clone.id, width: 20, height: 20 })).x, 100);
  await call("set_default_connector", { connectorId: create("LINE").id });
  const connections = [{ startNodeId: nodeId, endNodeId: clone.id, text: "Next" }];
  assert.equal((await call("create_connections", { connections })).created.length, 2);
  figma.editorType = "figjam";
  await call("set_default_connector", { connectorId: create("CONNECTOR").id });
  const native = await call("create_connections", { connections });
  assert.equal(layers.get(native.created[0].id).connectorEnd.endpointNodeId, clone.id);
  await call("delete_node", { nodeId: clone.id });
  await call("delete_multiple_nodes", { nodeIds });
  assert.ok(!layers.has(rect.id) && !layers.has(text.id) && !layers.has(clone.id));
  await call("delete_node", { nodeId: page.id }, false);
  await call("unknown", {}, false);
  assert.equal(called.size, 40);
});
