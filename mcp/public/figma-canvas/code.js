// Figma sandbox. The packaged UI alone handles pairing and HTTPS. Commands
// have already passed the Portal's strict schemas and workspace policy.
"use strict";

figma.showUI(__html__, { width: 360, height: 320, themeColors: true });
let stopped = false, running = false, connectorStyle = null;
let nextNote = 0;
const notes = new Map();

function check(condition) {
  if (!condition) throw new Error("Unsupported or stale Figma operation.");
}

async function node(id) {
  const found = await figma.getNodeByIdAsync(id);
  check(found && !found.removed && found.type !== "DOCUMENT");
  if (found.type === "PAGE") await found.loadAsync();
  return found;
}

function pageOf(layer) {
  let parent = layer;
  while (parent && parent.type !== "PAGE") parent = parent.parent;
  return parent;
}

function editable(layer, container) {
  check(layer && !layer.removed && layer.type !== "PAGE" && layer.type !== "DOCUMENT");
  let within = !container;
  for (let ancestor = layer; ancestor; ancestor = ancestor.parent) {
    check(!ancestor.locked && !ancestor.remote);
    if (container && ancestor.id === container.id) within = true;
  }
  check(within);
  return layer;
}

function fields(source, keys) {
  const out = {};
  for (const key of keys) {
    if (!(key in source)) continue;
    const value = source[key];
    if (value !== undefined) out[key] = value === figma.mixed ? "mixed" : value;
  }
  return out;
}

function brief(layer) {
  const result = fields(layer, ["id", "type", "name", "x", "y", "width", "height", "visible", "locked"]);
  if (layer.parent) result.parentId = layer.parent.id;
  return result;
}

const layoutKeys = ["layoutMode", "layoutWrap", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
  "primaryAxisAlignItems", "counterAxisAlignItems", "itemSpacing", "counterAxisSpacing", "layoutSizingHorizontal", "layoutSizingVertical"];
function detail(layer) {
  const result = Object.assign(brief(layer), fields(layer, layoutKeys.concat([
    "rotation", "opacity", "blendMode", "absoluteBoundingBox", "fills", "strokes", "strokeWeight", "cornerRadius",
    "topLeftRadius", "topRightRadius", "bottomRightRadius", "bottomLeftRadius", "effects", "constraints", "clipsContent",
    "fontName", "fontSize", "textAlignHorizontal", "textAlignVertical", "lineHeight", "letterSpacing", "textStyleId",
    "fillStyleId", "strokeStyleId", "effectStyleId", "componentProperties", "variantProperties", "boundVariables",
  ])));
  if (layer.type === "TEXT") {
    result.characters = layer.characters.slice(0, 8192);
    result.textTruncated = layer.characters.length > result.characters.length;
  }
  return result;
}

// Bound both traversed nodes and matches; include IDs so a caller can zoom
// in on a subtree instead of materializing the entire document at once.
function scan(roots, matches, format, maxDepth) {
  const nodes = [];
  let visited = 0, truncated = roots.length > 250;
  const stack = roots.slice(0, 250).reverse().map(layer => ({ layer, depth: 0 }));
  while (stack.length && nodes.length < 250 && visited < 10000) {
    const { layer, depth } = stack.pop();
    visited++;
    if (matches(layer)) nodes.push(format(layer));
    const children = layer.children;
    if (!children || !children.length) continue;
    if (depth >= maxDepth) { truncated = true; continue; }
    const count = Math.min(children.length, 10000 - stack.length - visited);
    if (count < children.length) truncated = true;
    for (let i = count - 1; i >= 0; i--) stack.push({ layer: children[i], depth: depth + 1 });
  }
  return { nodes, truncated: truncated || stack.length > 0 };
}

function paint(color) {
  const { r, g, b } = color;
  return [{ type: "SOLID", color: { r, g, b }, opacity: color.a === undefined ? 1 : color.a }];
}

function layout(layer, args) {
  for (const key of layoutKeys) {
    if (args[key] === undefined) continue;
    check(key in layer);
    if (key === "itemSpacing" && layer.primaryAxisAlignItems === "SPACE_BETWEEN") continue;
    if (key === "counterAxisSpacing") check(layer.layoutWrap === "WRAP");
    layer[key] = args[key];
  }
}

const regular = { family: "Inter", style: "Regular" };
async function fonts(layer) {
  check(!layer.hasMissingFont);
  const fonts = layer.fontName === figma.mixed
    ? layer.getRangeAllFontNames(0, layer.characters.length) : [layer.fontName];
  await Promise.all(fonts.map(font => figma.loadFontAsync(font)));
}

async function create(name, args, ready) {
  const parent = args.parentId ? await node(args.parentId) : figma.currentPage;
  if (parent.type !== "PAGE") editable(parent);
  check(typeof parent.appendChild === "function" && parent.type !== "INSTANCE");
  let component, font;
  if (name === "create_component_instance") {
    component = args.componentId ? await node(args.componentId) : await figma.importComponentByKeyAsync(args.componentKey);
    check(component.type === "COMPONENT");
  }
  if (name === "create_text") {
    const weights = ["Thin", "Extra Light", "Light", "Regular", "Medium", "Semi Bold", "Bold", "Extra Bold", "Black"];
    font = { family: "Inter", style: weights[args.fontWeight / 100 - 1] };
    await figma.loadFontAsync(font);
  }
  ready();
  const layer = component ? component.createInstance() : font ? figma.createText()
    : name === "create_frame" ? figma.createFrame() : figma.createRectangle();
  try {
    if (!layer.parent || layer.parent.id !== parent.id) parent.appendChild(layer);
    if (args.width !== undefined) layer.resize(args.width, args.height);
    layer.x = args.x;
    layer.y = args.y;
    if (font) {
      layer.fontName = font;
      layer.fontSize = args.fontSize;
      layer.characters = args.text;
      if (args.fontColor) layer.fills = paint(args.fontColor);
    }
    if (args.name !== undefined) layer.name = args.name;
    if (args.fillColor) layer.fills = paint(args.fillColor);
    if (args.strokeColor) layer.strokes = paint(args.strokeColor);
    if (args.strokeWeight !== undefined) layer.strokeWeight = args.strokeWeight;
    if (name === "create_frame") layout(layer, args);
    return brief(layer);
  } catch (error) {
    layer.remove();
    throw error;
  }
}

// Figma annotations have no ID. Bind each edit handle to the exact node,
// index and snapshot observed during this plugin session.
function describeNotes(layer) {
  return { nodeId: layer.id, annotations: layer.annotations.map((note, index) => {
    const annotationId = "note-" + (++nextNote);
    if (notes.size >= 1000) notes.delete(notes.keys().next().value);
    notes.set(annotationId, { nodeId: layer.id, index, value: JSON.stringify(note) });
    return Object.assign({ annotationId }, fields(note, ["label", "labelMarkdown", "categoryId", "properties"]));
  }) };
}

async function changeNotes(root, updates, ready) {
  const targets = await Promise.all(updates.map(update => node(update.nodeId)));
  const changes = new Map();
  updates.forEach((update, i) => {
    const target = editable(targets[i], root);
    check("annotations" in target);
    const list = changes.get(target) || target.annotations.slice();
    let index = list.length;
    if (update.annotationId) {
      const note = notes.get(update.annotationId);
      check(note && note.nodeId === target.id && JSON.stringify(list[note.index]) === note.value);
      index = note.index;
    }
    const previous = list[index] || {};
    list[index] = Object.assign(fields(previous, ["categoryId", "properties"]),
      fields(update, ["labelMarkdown", "categoryId", "properties"]));
    changes.set(target, list);
  });
  ready();
  for (const [target, list] of changes) target.annotations = list;
  return { nodes: Array.from(changes.keys()).map(describeNotes) };
}

async function connections(items, ready) {
  const native = figma.editorType === "figjam";
  const pairs = await Promise.all(items.map(async item => {
    const start = await node(item.startNodeId), end = await node(item.endNodeId);
    check(start.id !== end.id && pageOf(start).id === figma.currentPage.id && pageOf(end).id === figma.currentPage.id);
    return { start, end, text: item.text };
  }));
  if (items.some(item => item.text)) await figma.loadFontAsync(regular);
  const created = [];
  try {
    for (const pair of pairs) {
      ready();
      const line = native ? figma.createConnector() : figma.createLine();
      created.push(line);
      if (connectorStyle) Object.assign(line, connectorStyle);
      if (native) {
        line.connectorStart = { endpointNodeId: pair.start.id, magnet: "AUTO" };
        line.connectorEnd = { endpointNodeId: pair.end.id, magnet: "AUTO" };
        if (pair.text) {
          await fonts(line.text);
          ready();
          line.text.characters = pair.text;
        }
      } else {
        // createConnector() is FigJam-only. Use a static line in Design.
        const a = pair.start.absoluteBoundingBox, b = pair.end.absoluteBoundingBox;
        const x = a.x + a.width / 2, y = a.y + a.height / 2;
        const dx = b.x + b.width / 2 - x, dy = b.y + b.height / 2 - y;
        check(dx || dy);
        line.resize(Math.hypot(dx, dy), 0);
        line.rotation = -Math.atan2(dy, dx) * 180 / Math.PI;
        line.x = x;
        line.y = y;
        if (pair.text) {
          const label = figma.createText();
          created.push(label);
          label.fontName = regular;
          label.characters = pair.text;
          label.x = x + dx / 2 - label.width / 2;
          label.y = y + dy / 2 - label.height;
        }
      }
    }
    return { native, created: created.map(brief) };
  } catch (error) {
    for (const layer of created.reverse()) if (!layer.removed) layer.remove();
    throw error;
  }
}

const overrideFields = ["visible", "opacity", "fills", "strokes", "strokeWeight", "cornerRadius", "effects",
  "fontName", "fontSize", "textAlignHorizontal", "textAlignVertical", "lineHeight", "letterSpacing", "characters"];

async function overrides(instance) {
  check(instance && instance.type === "INSTANCE");
  const component = await instance.getMainComponentAsync();
  check(component);
  const layers = await Promise.all(instance.overrides.slice(0, 250).map(async item => {
    const layer = item.id === instance.id ? instance : await node(item.id);
    const keys = overrideFields.filter(key => item.overriddenFields.includes(key));
    const values = fields(layer, keys.filter(key => layer[key] !== figma.mixed));
    return { id: item.id, values, skipped: item.overriddenFields.filter(key => !(key in values)) };
  }));
  return { component, layers, truncated: instance.overrides.length > layers.length };
}

async function applyOverrides(args, ready) {
  const source = await node(args.sourceInstanceId);
  const { component, layers, truncated } = await overrides(source);
  check(!truncated);
  const targets = await Promise.all(args.targetNodeIds.map(node));
  for (const target of targets) check(editable(target).type === "INSTANCE" && target.id !== source.id);
  const props = {};
  for (const [key, prop] of Object.entries(source.componentProperties)) {
    if (prop.type !== "SLOT" && key !== "__proto__") props[key] = prop.value;
  }
  const skipped = [];
  for (const target of targets) {
    ready();
    target.swapComponent(component);
    if (Object.keys(props).length) target.setProperties(props);
    for (const layer of layers) {
      // Corresponding sublayers retain the same component-relative ID path.
      const isRoot = layer.id === source.id;
      const prefix = source.id.startsWith("I") ? source.id : "I" + source.id;
      const suffix = layer.id.slice(prefix.length);
      const destination = isRoot ? target : layer.id.startsWith(prefix + ";") &&
        target.findOne(child => child.id === (target.id.startsWith("I") ? target.id : "I" + target.id) + suffix);
      if (!destination || layer.skipped.length) skipped.push({ target: target.id, source: layer.id, fields: layer.skipped });
      if (!destination) continue;
      if (destination.type === "TEXT") {
        await fonts(destination);
        if (layer.values.fontName) await figma.loadFontAsync(layer.values.fontName);
      }
      ready();
      editable(destination, target);
      for (const key of overrideFields) {
        if (key in layer.values && key in destination) destination[key] = layer.values[key];
      }
    }
  }
  return { updated: targets.map(brief), skipped };
}

async function perform(name, args, ready) {
  const page = figma.currentPage;
  const target = args.nodeId ? await node(args.nodeId) : null;
  ready();
  switch (name) {
    case "join_channel":
      check(args.channel === undefined || args.channel === "paired");
      return { channel: "paired", document: figma.root.name, page: brief(page) };
    case "get_document_info":
      return { document: figma.root.name, currentPage: brief(page), pages: figma.root.children.slice(0, 250).map(brief),
        layers: page.children.slice(0, 250).map(brief), truncated: figma.root.children.length > 250 || page.children.length > 250 };
    case "get_selection":
      return { nodes: page.selection.slice(0, 250).map(brief), truncated: page.selection.length > 250 };
    case "read_my_design":
      return scan(page.selection, () => true, detail, 8);
    case "get_node_info":
      return scan([target], () => true, detail, 2);
    case "get_nodes_info":
      return { nodes: (await Promise.all(args.nodeIds.map(node))).map(detail) };
    case "scan_nodes_by_types":
      return scan([target], layer => args.types.includes(layer.type), brief, 100);
    case "scan_text_nodes":
      return scan([target], layer => layer.type === "TEXT", detail, 100);
    case "get_reactions":
      return { nodes: (await Promise.all(args.nodeIds.map(node))).map(layer => ({ nodeId: layer.id, reactions: layer.reactions || [] })) };
    case "get_local_components": {
      await figma.loadAllPagesAsync();
      const all = figma.root.findAllWithCriteria({ types: ["COMPONENT"] }).filter(item => !item.remote);
      const components = await Promise.all(all.slice(0, 250).map(async item => {
        const result = Object.assign(brief(item), fields(item, ["description", "componentPropertyDefinitions"]));
        if (item.key && await item.getPublishStatusAsync() !== "UNPUBLISHED") result.publishedKey = item.key;
        return result;
      }));
      return { components, truncated: components.length < all.length };
    }
    case "get_styles": {
      const lists = await Promise.all([figma.getLocalPaintStylesAsync(), figma.getLocalTextStylesAsync(),
        figma.getLocalEffectStylesAsync(), figma.getLocalGridStylesAsync()]);
      const styles = [].concat(...lists);
      return { styles: styles.slice(0, 250).map(style => fields(style, ["id", "type", "name", "description", "paints", "effects",
        "layoutGrids", "fontName", "fontSize", "lineHeight", "letterSpacing"])), truncated: styles.length > 250 };
    }
    case "get_annotations": {
      const result = scan([target], layer => layer.annotations && layer.annotations.length, describeNotes, 100);
      if (args.includeCategories) result.categories = (await figma.annotations.getAnnotationCategoriesAsync())
        .map(category => fields(category, ["id", "label", "color"]));
      return result;
    }
    case "get_instance_overrides": {
      const instance = target || page.selection[0];
      const { component, layers, truncated } = await overrides(instance);
      return { id: instance.id, componentId: component.id, properties: instance.componentProperties, layers, truncated };
    }
    case "export_node_as_image": {
      check(target.type !== "PAGE" && target.exportAsync);
      const settings = { format: args.format };
      if (args.format === "PNG" || args.format === "JPG") {
        check(Math.max(target.width, target.height) * args.scale <= 8192 && target.width * target.height * args.scale ** 2 <= 16000000);
        settings.constraint = { type: "SCALE", value: args.scale };
      }
      const bytes = await target.exportAsync(settings);
      check(bytes.length <= 1500000);
      const mimeType = { PNG: "image/png", JPG: "image/jpeg", SVG: "image/svg+xml", PDF: "application/pdf" }[args.format];
      return { nodeId: target.id, mimeType, data: figma.base64Encode(bytes) };
    }
    case "create_frame": case "create_rectangle": case "create_text": case "create_component_instance":
      return create(name, args, ready);
    case "clone_node": {
      const clone = editable(target).clone();
      if (args.x !== undefined) clone.x = args.x;
      if (args.y !== undefined) clone.y = args.y;
      return brief(clone);
    }
    case "move_node":
      editable(target).x = args.x;
      target.y = args.y;
      return brief(target);
    case "resize_node":
      editable(target).resize(args.width, args.height);
      return brief(target);
    case "delete_node": case "delete_multiple_nodes": {
      const layers = target ? [target] : await Promise.all(args.nodeIds.map(node));
      layers.forEach(layer => editable(layer));
      const deleted = layers.map(layer => layer.id);
      ready();
      for (const layer of layers) if (!layer.removed) layer.remove();
      return { deleted };
    }
    case "set_fill_color":
      check("fills" in editable(target));
      target.fills = paint(args);
      return { nodeId: target.id, fills: target.fills };
    case "set_stroke_color":
      check("strokes" in editable(target));
      target.strokes = paint(args);
      if (args.weight !== undefined) target.strokeWeight = args.weight;
      return { nodeId: target.id, strokes: target.strokes };
    case "set_corner_radius": {
      check("cornerRadius" in editable(target));
      const keys = ["topLeftRadius", "topRightRadius", "bottomRightRadius", "bottomLeftRadius"];
      if (!args.corners) target.cornerRadius = args.radius;
      else keys.forEach((key, index) => { if (args.corners[index]) { check(key in target); target[key] = args.radius; } });
      return fields(target, ["id", "cornerRadius"].concat(keys));
    }
    case "set_layout_mode": case "set_layout_sizing": case "set_item_spacing": case "set_padding": case "set_axis_align":
      layout(editable(target), args);
      return fields(target, ["id"].concat(layoutKeys));
    case "set_text_content": case "set_multiple_text_contents": {
      const updates = name === "set_text_content" ? [args] : args.text;
      const layers = await Promise.all(updates.map(item => node(item.nodeId)));
      for (const layer of layers) check(editable(layer, target).type === "TEXT");
      await Promise.all(layers.map(fonts));
      ready();
      layers.forEach((layer, i) => { editable(layer, target).characters = updates[i].text; });
      return { updated: layers.map(brief) };
    }
    case "set_annotation": case "set_multiple_annotations":
      return changeNotes(target, name === "set_annotation" ? [args] : args.annotations, ready);
    case "set_focus": case "set_selections": {
      const selection = target ? [target] : await Promise.all(args.nodeIds.map(node));
      const destination = pageOf(selection[0]);
      check(destination && selection.every(layer => layer.type !== "PAGE" && pageOf(layer).id === destination.id));
      ready();
      if (page.id !== destination.id) await figma.setCurrentPageAsync(destination);
      ready();
      destination.selection = selection;
      figma.viewport.scrollAndZoomIntoView(selection);
      return { selected: selection.map(brief) };
    }
    case "set_instance_overrides":
      return applyOverrides(args, ready);
    case "set_default_connector": {
      const source = args.connectorId ? await node(args.connectorId) : page.selection[0];
      check(source && source.type === (figma.editorType === "figjam" ? "CONNECTOR" : "LINE"));
      ready();
      connectorStyle = fields(source, ["strokes", "strokeWeight", "dashPattern", "connectorLineType", "connectorStartStrokeCap", "connectorEndStrokeCap"]);
      return { connectorId: source.id };
    }
    case "create_connections":
      return connections(args.connections, ready);
    default:
      throw new Error("Unknown Canvas operation.");
  }
}

figma.ui.onmessage = async message => {
  if (message && message.op === "stop") { stopped = true; return; }
  if (!message || message.op !== "perform" || stopped || running) return;
  const job = message.job;
  if (!job || !/^[a-f0-9]{32}$/.test(job.id) || !Number.isFinite(job.ttlMs) || job.ttlMs > 20000) return;
  const deadline = Date.now() + job.ttlMs;
  const ready = () => check(!stopped && Date.now() < deadline);
  running = true;
  try {
    ready();
    const result = await perform(job.name, job.args, ready);
    ready();
    figma.ui.postMessage({ id: job.id, ok: true, result: JSON.parse(JSON.stringify(result)) });
  } catch (error) {
    // Figma errors can contain arbitrary file data. Only report failure.
    figma.ui.postMessage({ id: job.id, ok: false });
  } finally {
    running = false;
  }
};
