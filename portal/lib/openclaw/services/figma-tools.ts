import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { providerJson } from "./provider-api";
import { argumentsProblem, errorProblem, problemError, schemaDetail } from "@/lib/flatcode/tool-problems";

type FigmaTool = {
  tool: Tool;
  write: boolean;
  call: (secret: string, args: unknown, oauth?: boolean) => Promise<unknown>;
  validate: (args: unknown) => unknown;
};

type Scope = "current_user:read" | "file_content:read" |
  `file_${"comments" | "dev_resources" | "variables"}:${"read" | "write"}`;
type FigmaRequest = (path: string, options?: {
  method?: "POST" | "PUT" | "DELETE";
  body?: object;
  query?: Record<string, string>;
}) => Promise<Record<string, unknown>>;

function define<T extends z.ZodObject>(
  name: string, description: string, scope: Scope, schema: T,
  run: (request: FigmaRequest, args: z.output<T>) => Promise<unknown>,
): FigmaTool {
  const write = scope.endsWith(":write");
  const validate = (args: unknown) => schema.parse(args);
  return {
    tool: {
      name, description, annotations: { readOnlyHint: !write }, _meta: { oauthScope: scope },
      inputSchema: z.toJSONSchema(schema, { target: "draft-7", io: "input" }) as Tool["inputSchema"],
    },
    write, validate,
    async call(secret, args, oauth = false) {
      const request: FigmaRequest = async (path, { method = "GET", body, query } = {}) => {
        if (write !== (method !== "GET")) throw new Error("Incorrect Figma access mode");
        const url = new URL(`https://api.figma.com/v1/${path}`);
        if (query) url.search = new URLSearchParams(query).toString();
        const headers: Record<string, string> = oauth
          ? { Authorization: `Bearer ${secret}` } : { "X-Figma-Token": secret };
        if (body) headers["Content-Type"] = "application/json";
        // Figma's developer resource DELETE has no JSON response. Never retry a write.
        if (method === "DELETE" && path.includes("/dev_resources/")) {
          const response = await fetch(url, {
            method, headers, redirect: "error", credentials: "omit", cache: "no-store",
            signal: AbortSignal.timeout(15_000),
          });
          await response.body?.cancel();
          if (!response.ok) throw Object.assign(new Error("Delete rejected"), { status: response.status });
          return { status: response.status };
        }
        const result = await providerJson(url, { method, headers, body: JSON.stringify(body) }, secret);
        // A one-link dev_resources batch can fail even with HTTP 200.
        const errors = Array.isArray(result.errors) ? result.errors.length : result.errors;
        if (result.error || result.err || errors) {
          throw new Error("Figma rejected the operation");
        }
        return result;
      };
      try {
        let parsed;
        try {
          parsed = validate(args);
        } catch (error) {
          throw problemError(argumentsProblem(schemaDetail(error)));
        }
        if (typeof secret !== "string" || !/^[\x21-\x7e]{1,4096}$/.test(secret)) throw new Error("Invalid credential");
        const escaped = JSON.stringify(secret).slice(1, -1);
        if (JSON.stringify(parsed).includes(escaped)) throw new Error("Credential in arguments");
        const result = await run(request, parsed);
        // Bound aggregate output too (several asset lookups can contribute to it).
        const json = JSON.stringify(result);
        if (Buffer.byteLength(json) > 4 * 1024 * 1024 || json.includes(escaped)) {
          throw new Error("Unsafe Figma result");
        }
        return result;
      } catch (error) {
        // Transport and JSON parsing errors may contain credentials or provider data.
        // The caller gets the kind of failure, from the status or the type alone.
        throw Object.assign(new Error("Unable to complete Figma request"), { problem: errorProblem(error) });
      }
    },
  };
}

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const fileKey = id;
const nodeId = z.string().max(200).regex(/^I?\d+:\d+(;\d+:\d+)*$/);
const point = z.strictObject({ x: z.number(), y: z.number() });
const text = (limit: number) => z.string().max(limit).refine(
  (s) => !/(?:\/\/|\\\\|\b(?:https?|file|data|javascript|mailto|ftp):|\bwww\.)/i.test(s), "URLs are not allowed",
);
const name = text(256).trim().min(1);
// Reject user information, whitespace and control characters before URL normalization.
const httpsUrl = z.string().max(8192).regex(/^https:\/\/[^@\s\\/?#]+(?:[/?#][^\s\\]*)?$/)
  .refine((s) => !/\p{Cc}/u.test(s)).pipe(z.url({ protocol: /^https$/, hostname: z.regexes.domain }));
const link = { name, url: httpsUrl.describe("HTTPS developer link, stored by Figma; never fetched here.") };

// Variable batches can reference either provider IDs or temporary IDs in the same request.
const variableId = z.string().max(200).regex(/^[\w-]+(?::\d+)*$/)
  .refine((s) => !["__proto__", "prototype", "constructor"].includes(s));
const create = { action: z.literal("CREATE"), id: variableId.optional() };
const update = { action: z.literal("UPDATE"), id: variableId };
const remove = z.strictObject({ action: z.literal("DELETE"), id: variableId });
const hiddenFromPublishing = z.boolean().optional();
const collectionChange = z.discriminatedUnion("action", [
  z.strictObject({
    ...create, name, hiddenFromPublishing, initialModeId: variableId.optional(),
    parentVariableCollectionId: variableId.optional(),
    initialModeIdToParentModeIdMapping: z.record(variableId, variableId)
      .refine((m) => Object.keys(m).length > 0 && Object.keys(m).length <= 40).optional(),
  }),
  z.strictObject({ ...update, name: name.optional(), hiddenFromPublishing })
    .refine((c) => c.name !== undefined || c.hiddenFromPublishing !== undefined),
  remove,
]);
const mode = { variableCollectionId: variableId, name: name.max(40) };
const modeChange = z.discriminatedUnion("action", [
  z.strictObject({ ...create, ...mode }), z.strictObject({ ...update, ...mode }), remove,
]);
const variableScope = z.enum([
  "ALL_SCOPES", "TEXT_CONTENT", "CORNER_RADIUS", "WIDTH_HEIGHT", "GAP", "ALL_FILLS", "FRAME_FILL",
  "SHAPE_FILL", "TEXT_FILL", "STROKE_COLOR", "STROKE_FLOAT", "EFFECT_FLOAT", "EFFECT_COLOR", "OPACITY",
  "FONT_FAMILY", "FONT_STYLE", "FONT_WEIGHT", "FONT_SIZE", "LINE_HEIGHT", "LETTER_SPACING",
  "PARAGRAPH_SPACING", "PARAGRAPH_INDENT", "FONT_VARIATIONS",
]);
const syntax = text(1024).optional();
const variableFields = {
  description: text(4096).optional(), hiddenFromPublishing,
  scopes: z.array(variableScope).max(variableScope.options.length).refine((s) => new Set(s).size === s.length &&
    (!s.includes("ALL_SCOPES") || s.length === 1) &&
    (!s.includes("ALL_FILLS") || !s.some((v) => v.endsWith("_FILL")))).optional(),
  codeSyntax: z.strictObject({ WEB: syntax, ANDROID: syntax, iOS: syntax }).optional(),
};
const variableName = name.regex(/^[^.{}]+$/);
const variableChange = z.discriminatedUnion("action", [
  z.strictObject({
    ...create, ...variableFields, name: variableName, variableCollectionId: variableId,
    resolvedType: z.enum(["BOOLEAN", "FLOAT", "STRING", "COLOR"]),
  }),
  z.strictObject({ ...update, ...variableFields, name: variableName.optional() })
    .refine(({ name, description, hiddenFromPublishing, scopes, codeSyntax }) =>
      [name, description, hiddenFromPublishing, scopes, codeSyntax].some((v) => v !== undefined)),
  remove,
]);
const channel = z.number().min(0).max(1);
const modeValue = z.strictObject({
  variableId, modeId: variableId,
  value: z.union([
    z.boolean(), z.number(), text(4096), z.null(),
    z.strictObject({ r: channel, g: channel, b: channel, a: channel.optional() }),
    z.strictObject({ type: z.literal("VARIABLE_ALIAS"), id: variableId }),
  ]),
}).refine(({ variableId, value }) => !value || typeof value !== "object" || !("id" in value) || value.id !== variableId);
const batch = z.strictObject({
  fileKey, variableCollections: z.array(collectionChange).max(50).optional(),
  variableModes: z.array(modeChange).max(100).optional(), variables: z.array(variableChange).max(200).optional(),
  variableModeValues: z.array(modeValue).max(500).optional(),
}).refine((args) => Object.values(args).some((list) => Array.isArray(list) && list.length > 0),
  "At least one change is required")
  .refine((args) => Buffer.byteLength(JSON.stringify(args)) <= 4_000_000, "Variable batch too large")
  .refine(({ variableCollections = [], variableModes = [], variables = [] }) => {
    const tempIds = [...variableCollections, ...variableModes, ...variables].flatMap((change) =>
      change.action === "CREATE" ? [change.id, "initialModeId" in change && change.initialModeId] : []).filter(Boolean);
    return new Set(tempIds).size === tempIds.length;
  }, "Temporary IDs must be unique within a batch");

const asset = z.strictObject({
  nodeId, imageRef: id.optional(), gifRef: id.optional(),
  fileName: z.string().max(128).regex(/^[\w-][\w -]*\.(png|svg|gif)$/i).describe("Output label only, not a path."),
}).refine(({ fileName, imageRef, gifRef }) => {
  if (gifRef) return !imageRef && /\.gif$/i.test(fileName);
  return imageRef ? /\.png$/i.test(fileName) : /\.(png|svg)$/i.test(fileName);
}, "Use gifRef for GIFs, imageRef for fills, or no reference for PNG/SVG renders");
const assets = z.strictObject({
  fileKey, nodes: z.array(asset).min(1).max(20), pngScale: z.number().min(0.01).max(4).default(2),
});

async function imageLinks(request: FigmaRequest, { fileKey, nodes, pngScale }: z.output<typeof assets>) {
  const imageMap = z.record(z.string(), z.unknown());
  const fills = nodes.some((n) => n.imageRef || n.gifRef)
    ? z.object({ meta: z.object({ images: imageMap }) }).parse(await request(`files/${fileKey}/images`)).meta.images
    : {};
  const renders: Record<string, Record<string, unknown>> = {};
  for (const format of ["png", "svg"]) {
    const ids = nodes.filter((n) => !n.imageRef && !n.gifRef && n.fileName.toLowerCase().endsWith(`.${format}`))
      .map((n) => n.nodeId);
    if (!ids.length) continue;
    const query: Record<string, string> = { ids: ids.join(","), format };
    if (format === "png") query.scale = String(pngScale);
    renders[format] = imageMap.parse((await request(`images/${fileKey}`, { query })).images);
  }
  // Never follow the returned links or disclose unrelated fills from the file.
  return { images: nodes.map(({ nodeId, fileName, imageRef, gifRef }) => {
    const ref = imageRef ?? gifRef;
    const url = ref ? fills[ref] : renders[fileName.slice(-3).toLowerCase()][nodeId];
    // Figma leaves out a reference it does not know. That node has no image; the others still do.
    return { nodeId, fileName, url: httpsUrl.nullable().parse(url ?? null) };
  }) };
}

export const figmaTools: FigmaTool[] = [
  define("whoami", "Get the current Figma account.", "current_user:read", z.strictObject({}),
    (request) => request("me")),
  define("get_figma_data", "Read Figma file data or one node (e.g. I1:2;3:4). Only set depth when requested.",
    "file_content:read", z.strictObject({ fileKey, nodeId: nodeId.optional(), depth: z.int().min(1).max(20).optional() }),
    (request, { fileKey, nodeId, depth }) => {
      const query: Record<string, string> = {};
      if (nodeId) query.ids = nodeId;
      if (depth) query.depth = String(depth);
      return request(`files/${fileKey}${nodeId ? "/nodes" : ""}`, { query });
    }),
  define("download_figma_images", "Get temporary links to PNG/SVG renders or original image/GIF fills. No disk writes, cropping or conversion.",
    "file_content:read", assets, imageLinks),
  define("get_comments", "Get comments and threads in a Figma file.", "file_comments:read", z.strictObject({ fileKey }),
    (request, { fileKey }) => request(`files/${fileKey}/comments`)),
  define("post_comment", "Post a comment or reply to a root comment, optionally pinned to a point or frame.",
    "file_comments:write", z.strictObject({
      fileKey, message: text(10_000).min(1).refine((s) => !!s.trim()), comment_id: id.optional(),
      client_meta: z.union([point, z.strictObject({ node_id: nodeId, node_offset: point })]).optional(),
    }), (request, { fileKey, ...body }) => request(`files/${fileKey}/comments`, { method: "POST", body })),
  define("delete_comment", "Delete one of your own Figma comments.", "file_comments:write",
    z.strictObject({ fileKey, commentId: id }),
    (request, { fileKey, commentId }) => request(`files/${fileKey}/comments/${commentId}`, { method: "DELETE" })),
  define("get_dev_resources", "List developer links in a Figma file.", "file_dev_resources:read",
    z.strictObject({ file_key: fileKey }), (request, { file_key }) => request(`files/${file_key}/dev_resources`)),
  define("add_dev_resource", "Link a developer resource to a node in a main file.", "file_dev_resources:write",
    z.strictObject({ file_key: fileKey, node_id: nodeId, ...link }),
    (request, resource) => request("dev_resources", { method: "POST", body: { dev_resources: [resource] } })),
  define("update_dev_resource", "Change a developer link's name and URL.", "file_dev_resources:write",
    z.strictObject({ id, ...link }),
    (request, resource) => request("dev_resources", { method: "PUT", body: { dev_resources: [resource] } })),
  define("delete_dev_resource", "Remove one developer link.", "file_dev_resources:write",
    z.strictObject({ file_key: fileKey, resourceId: id }),
    (request, { file_key, resourceId }) => request(`files/${file_key}/dev_resources/${resourceId}`, { method: "DELETE" })),
  define("get_local_variables", "Read local variables and collections (Enterprise).", "file_variables:read",
    z.strictObject({ fileKey }), (request, { fileKey }) => request(`files/${fileKey}/variables/local`)),
  define("update_variables", "Apply a Figma variable batch (Enterprise). Review DELETE actions and null overrides before applying.",
    "file_variables:write", batch,
    (request, { fileKey, ...body }) => request(`files/${fileKey}/variables`, { method: "POST", body })),
];
