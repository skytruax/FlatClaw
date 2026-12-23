import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "./server.mjs";
import { catalog } from "./catalog.mjs";

const token = "mock-credential";
async function connect(id, fetcher) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await createServer(id, token, fetcher).connect(a);
  await client.connect(b);
  return client;
}

test("every shipped inventory dispatches only to its provider", async () => {
  assert.equal(new Set(catalog.map(s => s.id)).size, catalog.length);
  for (const service of catalog) {
    const calls = [];
    const client = await connect(service.id, (url, init) => {
      calls.push({ url, ...init });
      return Response.json({ result: service.id, password: "sensitive" });
    });
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(t => t.name), service.tools);
    for (const t of tools) {
      const args = Object.fromEntries(t.inputSchema.required.map(k => [k, k === "query" ? "test & ?" : "123"]));
      const result = await client.callTool({ name: t.name, arguments: args });
      assert.deepEqual(JSON.parse(result.content[0].text), { result: service.id });
      const call = calls.pop();
      assert.equal(call.url.protocol, "https:");
      assert.equal(call.url.origin, new URL(service.probe.url).origin);
      assert.equal(call.redirect, "error");
      assert.ok([...call.headers.values()].some(v => v.includes(token)));
      assert.ok(!call.url.href.includes(token));
      if (call.method === "POST") {
        const body = JSON.parse(call.body);
        if (service.id === "lucidchart") assert.equal(body.keywords, args.query);
        else assert.match(body.query, /^query /);
      } else assert.equal(call.method, "GET");
    }
    await client.close();
  }
});

test("no arbitrary operations, path traversal, or credentials in replies", async () => {
  assert.throws(() => createServer("custom", token));
  let calls = 0;
  const client = await connect("lucidchart", () => { calls++; return Response.json({ text: token }); });
  for (const args of [{documentId:".."}, {documentId:"abc?"}, {documentId:"a", url:"b"}]) {
    assert.ok((await client.callTool({ name: "get_document", arguments: args })).isError);
  }
  assert.ok((await client.callTool({ name: "delete_document" })).isError);
  assert.equal(calls, 0);
  const result = await client.callTool({ name: "get_document", arguments: { documentId: "abc" } });
  assert.equal(calls, 1);
  assert.ok(result.isError && !JSON.stringify(result).includes(token));
  await client.close();
});

test("an empty error list is a success, a filled one is a refusal with a fixed sentence", async () => {
  // Cloudflare answers every success with "errors": [].
  const reply = { success: true, errors: [], messages: [], result: [{ name: "example.invalid" }] };
  const ok = await connect("cloudflare", () => Response.json(reply));
  const { tools } = await ok.listTools();
  const args = Object.fromEntries(tools[0].inputSchema.required.map(k => [k, "123"]));
  const listed = await ok.callTool({ name: tools[0].name, arguments: args });
  assert.ok(!listed.isError, JSON.stringify(listed));
  assert.match(listed.content[0].text, /example\.invalid/);
  const refused = await connect("cloudflare", () => Response.json({ success: false, errors: [{ code: 10000, message: "private-fixture" }] }));
  const failed = await refused.callTool({ name: tools[0].name, arguments: args });
  assert.deepEqual([failed.isError, failed.content[0].text], [true, "The provider rejected the request."]);
  // A status chooses the sentence. The provider's own words stay behind.
  const limited = await connect("cloudflare", () => new Response("private-fixture", { status: 429 }));
  const slowed = await limited.callTool({ name: tools[0].name, arguments: args });
  assert.deepEqual([slowed.isError, slowed.content[0].text], [true, "The provider is limiting requests, or the plan's quota is used up. Try again later."]);
});
