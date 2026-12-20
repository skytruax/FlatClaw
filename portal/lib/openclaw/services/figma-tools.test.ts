import assert from "node:assert/strict";
import test from "node:test";
import { ToolSchema } from "@modelcontextprotocol/sdk/types.js";
import { figmaTools } from "./figma-tools";

const secret = crypto.randomUUID();
const file = { fileKey: "file_1" };
const link = { name: "Spec", url: "https://docs.example.org/document?id=1#section" };
const resource = { file_key: file.fileKey, node_id: "1:2", ...link };
const edit = { id: "123", ...link };
const comment = { message: "Review here", comment_id: "456", client_meta: { node_id: "1:2", node_offset: { x: -2, y: 3.5 } } };
const asset = { nodeId: "1:2", fileName: "icon.png" };
const imageUrl = "https://assets.example.org/image";
const changes = {
  variableCollections: [{ action: "CREATE", id: "palette", initialModeId: "light", name: "Palette" }],
  variableModes: [
    { action: "CREATE", variableCollectionId: "palette", id: "dark", name: "Dark" },
    { action: "UPDATE", variableCollectionId: "palette", id: "light", name: "Light" },
  ],
  variables: [
    { action: "CREATE", id: "background", variableCollectionId: "palette", resolvedType: "COLOR", name: "Surface/Base",
      scopes: ["ALL_FILLS"], codeSyntax: { WEB: "var(--background)" } },
    { action: "UPDATE", id: "VariableID:1:3", hiddenFromPublishing: false },
    { action: "DELETE", id: "VariableID:1:4" },
  ],
  variableModeValues: [
    { variableId: "background", modeId: "light", value: { r: 1, g: 0.5, b: 0, a: 1 } },
    { variableId: "background", modeId: "dark", value: { type: "VARIABLE_ALIAS", id: "VariableID:1:3" } },
  ],
};

function adapter(name: string) {
  const entry = figmaTools.find((entry) => entry.tool.name === name);
  assert.ok(entry, name);
  return entry;
}

test("every reference REST tool has a strict MCP schema, scope, fixed route and matching write policy", async (t) => {
  const cases: [string, string, object, string, string, object?, object?][] = [
    ["whoami", "current_user:read", {}, "GET", "me", undefined, { id: "member" }],
    ["get_figma_data", "file_content:read", file, "GET", "files/file_1", undefined, { document: {} }],
    ["download_figma_images", "file_content:read", { ...file, nodes: [asset] }, "GET",
      "images/file_1?ids=1%3A2&format=png&scale=2", undefined, { images: { "1:2": imageUrl } }],
    ["get_comments", "file_comments:read", file, "GET", "files/file_1/comments", undefined, { comments: [] }],
    ["post_comment", "file_comments:write", { ...file, ...comment }, "POST", "files/file_1/comments", comment, { id: "789" }],
    ["delete_comment", "file_comments:write", { ...file, commentId: "456" }, "DELETE", "files/file_1/comments/456"],
    ["get_dev_resources", "file_dev_resources:read", { file_key: file.fileKey }, "GET", "files/file_1/dev_resources",
      undefined, { dev_resources: [] }],
    ["add_dev_resource", "file_dev_resources:write", resource, "POST", "dev_resources",
      { dev_resources: [resource] }, { links_created: [resource], errors: [] }],
    ["update_dev_resource", "file_dev_resources:write", edit, "PUT", "dev_resources",
      { dev_resources: [edit] }, { links_updated: [edit] }],
    ["delete_dev_resource", "file_dev_resources:write", { file_key: file.fileKey, resourceId: "123" }, "DELETE",
      "files/file_1/dev_resources/123"],
    ["get_local_variables", "file_variables:read", file, "GET", "files/file_1/variables/local", undefined,
      { meta: { variables: {}, variableCollections: {} } }],
    ["update_variables", "file_variables:write", { ...file, ...changes }, "POST", "files/file_1/variables", changes,
      { meta: { tempIdToRealId: { background: "VariableID:1:5" } } }],
  ];
  assert.deepEqual(figmaTools.map(({ tool }) => tool.name).sort(), cases.map(([name]) => name).sort());
  let reply: Response;
  const calls: { url: string; init: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    calls.push({ url: url.href, init });
    return reply;
  });
  for (const [name, scope, args, method, route, body, response] of cases) {
    const { tool, write, validate, call } = adapter(name);
    ToolSchema.parse(tool);
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.equal(tool._meta?.oauthScope, scope);
    assert.equal(write, method !== "GET");
    assert.equal(tool.annotations?.readOnlyHint, !write);
    const parsed = validate(args);
    assert.deepEqual(parsed, name === "download_figma_images" ? { ...args, pngScale: 2 } : args);
    assert.throws(() => validate({ ...args, headers: { Authorization: "override" } }));
    assert.equal(calls.length, 0);
    for (const oauth of [false, true]) {
      const data = response ?? { status: 200, error: false };
      reply = name === "delete_dev_resource" ? new Response(null, { status: 200 }) : Response.json(data);
      const result = await call(secret, parsed, oauth);
      assert.equal(calls.length, 1);
      const { url, init } = calls.pop()!;
      assert.equal(url, `https://api.figma.com/v1/${route}`);
      assert.equal(init.method, method);
      assert.equal(init.redirect, "error");
      assert.equal(init.cache, "no-store");
      assert.equal(init.credentials, "omit");
      assert.ok(init.signal instanceof AbortSignal);
      const headers = new Headers(init.headers);
      assert.equal(headers.get("Authorization"), oauth ? `Bearer ${secret}` : null);
      assert.equal(headers.get("X-Figma-Token"), oauth ? null : secret);
      assert.equal(headers.get("Content-Type"), body ? "application/json" : null);
      assert.deepEqual(init.body ? JSON.parse(String(init.body)) : undefined, body);
      if (name === "download_figma_images") assert.deepEqual(result, { images: [{ ...asset, url: imageUrl }] });
      else if (name === "delete_dev_resource") assert.deepEqual(result, { status: 200 });
      else assert.deepEqual(result, data);
    }
  }
});

test("node query preserves a nested instance ID; mixed assets return only requested links without following them", async (t) => {
  const urls: string[] = [];
  const replies = [
    { nodes: { "I1:2;3:4": { document: {} } } },
    { meta: { images: { fill: `${imageUrl}/original`, animation: `${imageUrl}/gif`, other: "unrelated" } } },
    { images: { "1:2": imageUrl, "7:8": null } },
    { images: { "1:2": `${imageUrl}/svg` } },
  ];
  t.mock.method(globalThis, "fetch", async (url: URL) => {
    urls.push(url.href);
    return Response.json(replies.shift());
  });
  const nodeReply = replies[0];
  assert.deepEqual(await adapter("get_figma_data").call(secret, { ...file, nodeId: "I1:2;3:4", depth: 2 }), nodeReply);
  const nodes = [asset, { ...asset, fileName: "icon.svg" }, { ...asset, imageRef: "fill" },
    { ...asset, fileName: "motion.gif", gifRef: "animation" }, { ...asset, nodeId: "7:8" }];
  const result = await adapter("download_figma_images").call(secret, { ...file, nodes, pngScale: 1.5 });
  assert.deepEqual(result, { images: [
    { ...asset, url: imageUrl }, { ...asset, fileName: "icon.svg", url: `${imageUrl}/svg` },
    { ...asset, url: `${imageUrl}/original` }, { ...asset, fileName: "motion.gif", url: `${imageUrl}/gif` },
    { ...asset, nodeId: "7:8", url: null },
  ] });
  assert.deepEqual(urls, [
    "https://api.figma.com/v1/files/file_1/nodes?ids=I1%3A2%3B3%3A4&depth=2",
    "https://api.figma.com/v1/files/file_1/images",
    "https://api.figma.com/v1/images/file_1?ids=1%3A2%2C7%3A8&format=png&scale=1.5",
    "https://api.figma.com/v1/images/file_1?ids=1%3A2&format=svg",
  ]);
});

test("validation and dispatch both reject unsafe paths, URLs, nested extras and invalid batches before fetch", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({}));
  const invalid: [string, unknown][] = [
    ["whoami", { url: imageUrl }], ["get_figma_data", { fileKey: "../me" }],
    ["get_figma_data", { ...file, nodeId: "1:2,3:4" }], ["get_figma_data", { ...file, depth: 0 }],
    ["get_comments", { fileKey: "file?key" }], ["delete_comment", { ...file, commentId: "x%2f.." }],
    ["post_comment", { ...file, message: imageUrl }],
    ["post_comment", { ...file, message: "Pin", client_meta: { x: Infinity, y: 0 } }],
    ["post_comment", { ...file, message: "Pin", client_meta: { node_id: "1:2", node_offset: { x: 1, y: 2, url: imageUrl } } }],
    ["get_dev_resources", { file_key: "//example.org" }], ["add_dev_resource", { ...resource, node_id: "node" }],
    ["delete_dev_resource", { file_key: "file", resourceId: "../bad" }],
    ["get_local_variables", { fileKey: "x#fragment" }],
    ["download_figma_images", { ...file, nodes: [asset], localPath: "assets" }],
    ["download_figma_images", { ...file, nodes: [asset], pngScale: 5 }],
    ["download_figma_images", { ...file, nodes: Array(21).fill(asset) }],
  ];
  for (const url of ["javascript:alert(1)", "file:///tmp/test", "https://a:b@example.org/", "http://example.org",
    "https://127.0.0.1", "https://@example.org", "https://example.org/\n", "https://example.org/\u0001"]) {
    invalid.push(["update_dev_resource", { ...edit, url }]);
  }
  for (const fields of [{ fileName: "../file.png" }, { fileName: "file.exe" }, { imageRef: imageUrl },
    { imageRef: "ref", gifRef: "other" }, { nodeId: "1:2?" }, { url: imageUrl }]) {
    invalid.push(["download_figma_images", { ...file, nodes: [{ ...asset, ...fields }] }]);
  }
  for (const fields of [
    {}, { variables: [] }, { variableModes: [{ action: "CREATE", name: "Missing collection" }] },
    { variableCollections: [{ action: "DELETE", id: "1:2", name: "extra" }] },
    { variableCollections: [{ action: "CREATE", name: "Bad", initialModeIdToParentModeIdMapping: { foo: "../me" } }] },
    { variableCollections: [{ action: "CREATE", name: "Bad", initialModeIdToParentModeIdMapping: { "data:text": "1:2" } }] },
    { variableCollections: [{ action: "CREATE", name: "Bad", id: "duplicate", initialModeId: "duplicate" }] },
    { variables: [{ action: "UPDATE", id: "1:2", scopes: ["UNKNOWN"] }] },
    { variables: [{ action: "UPDATE", id: "1:2", codeSyntax: { OTHER: "syntax" } }] },
    { variables: [{ action: "CREATE", name: "Bad", variableCollectionId: "1:2", resolvedType: "INVALID" }] },
    { variables: [{ action: "DELETE", id: "x/y" }] }, { variables: [{ action: "RESET", id: "1:2" }] },
    { variableModeValues: [{ variableId: "1:2", modeId: "1:3", value: { r: 2, g: 0, b: 0 } }] },
    { variableModeValues: [{ variableId: "1:2", modeId: "1:3", value: { type: "VARIABLE_ALIAS", id: "3:4", url: imageUrl } }] },
  ]) invalid.push(["update_variables", { ...file, ...fields }]);
  for (const [name, args] of invalid) {
    const { validate, call } = adapter(name);
    assert.throws(() => validate(args), name);
    await assert.rejects(call(secret, args), /Unable to complete Figma request/, name);
  }
  await assert.rejects(adapter("post_comment").call(secret, { ...file, message: `Do not send ${secret}` }));
  await assert.rejects(adapter("whoami").call(`${secret}\nX-Bad: header`, {}));
  assert.equal(fetch.mock.callCount(), 0);
});

test("fail closed on redirects, provider failures, secret echoes, oversized JSON and unsafe asset URLs", async (t) => {
  const replies = [
    () => Response.redirect(imageUrl), () => new Response(secret, { status: 403 }),
    () => Response.json({ data: { echoed: secret } }), () => new Response(`bad ${secret}`),
    () => { throw new Error(secret); }, () => Response.json({ error: true, message: "provider error" }),
    () => Response.json({ payload: "x".repeat(4 * 1024 * 1024) }),
    () => Response.json({ links_updated: [], errors: [{ error: "provider error" }] }),
    () => Response.redirect(imageUrl), () => Response.json({ images: { "1:2": "file:///tmp/local" } }),
  ];
  const fetch = t.mock.method(globalThis, "fetch", async () => replies.shift()!());
  const fail = async (name: string, args: object) => {
    await assert.rejects(adapter(name).call(secret, args, true), { message: "Unable to complete Figma request" });
  };
  for (let i = 0; i < 7; i++) await fail("whoami", {});
  await fail("update_dev_resource", edit);
  await fail("delete_dev_resource", { file_key: file.fileKey, resourceId: "123" });
  await fail("download_figma_images", { ...file, nodes: [asset] });
  assert.equal(fetch.mock.callCount(), 10);
});
