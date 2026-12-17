// Our own files in the panel, without VS Code and without Kilo. Run with: npm test
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import Module, { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const said = [];
const vscode = { window: { showInformationMessage: (t) => said.push(t) }, workspace: { getConfiguration: () => ({ get: () => ["intranet.example"] }) } };
const load = Module._load; Module._load = (id, ...rest) => (id === "vscode" ? vscode : load(id, ...rest));
const require = createRequire(import.meta.url);
const { startRelay } = require("../../panel/relay.js"), { Server, Refused, address } = require("../../panel/server.js"), engine = require("../../panel/engine.js"), provider = require("../../panel/provider.js");

// A server that repeats what it was sent.
const seen = [];
const upstream = http.createServer(async (req, res) => {
  let body = ""; for await (const c of req) body += c;
  seen.push({ url: req.url, headers: req.headers, body });
  if (req.url.endsWith("/session")) {
    if (req.headers.authorization !== "Bearer good") return res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: { code: "unknown_key", message: "This key is not valid." } }));
    if (req.headers["if-none-match"] === '"1"') return res.writeHead(304).end();
    return res.writeHead(200, { "content-type": "application/json", etag: '"1"' }).end(JSON.stringify({ server: { name: "Example" } }));
  }
  if (req.url.endsWith("/refused")) return res.writeHead(403, { "content-type": "application/json" }).end("{}");
  res.writeHead(200, { "content-type": "text/event-stream" }); res.write("data: 1\n\n"); setTimeout(() => res.end("data: 2\n\n"), 30);
});
await new Promise((ok) => upstream.listen(0, "127.0.0.1", ok));
const home = `http://127.0.0.1:${upstream.address().port}`, folder = mkdtempSync(join(tmpdir(), "flatcode-test-"));
after(() => { upstream.close(); upstream.closeAllConnections(); rmSync(folder, { recursive: true, force: true }); });

test("the relay adds the key, passes streams on, and lets nothing else through", async () => {
  let login = { address: home, headers: { authorization: "Bearer good", "x-flatcode-panel": "1" } }; const refused = [];
  const relay = await startRelay({ login: () => login }, (s) => refused.push(s)), root = new URL(relay.url).origin;
  try {
    const r = await fetch(`${relay.url}/openai/chat/completions`, { method: "POST", headers: { authorization: "Bearer held-by-the-panel" }, body: "{}" });
    assert.equal(await r.text(), "data: 1\n\ndata: 2\n\n");
    assert.equal(seen.at(-1).url, "/api/flatcode/v1/openai/chat/completions"); assert.equal(seen.at(-1).headers.authorization, "Bearer good");
    const before = seen.length;
    for (const url of [`${root}/openai/models`, `${root}/wrong/openai/models`, `${relay.url}/session`, `${relay.url}/mcp/../session`, `${relay.url}/api/portal/users`]) assert.equal((await fetch(url)).status, 404, url);
    const foreign = await new Promise((ok) => http.get(`${relay.url}/openai/models`, { headers: { host: "evil.example" } }, (a) => { a.resume(); ok(a.statusCode); })); assert.equal(foreign, 404);
    assert.equal(seen.length, before, "nothing of this reached the server");
    await (await fetch(`${relay.url}/mcp/refused`)).text(); assert.deepEqual(refused, [403]);
    login = null; assert.equal((await fetch(`${relay.url}/openai/models`)).status, 401);
    login = { address: "http://127.0.0.1:9", headers: {} }; const down = await fetch(`${relay.url}/openai/models`); assert.equal(down.status, 502); assert.match((await down.json()).error.message, /cannot be reached/);
  } finally { relay.close(); }
});

test("an address is completed, and http is only for this computer", () => {
  assert.equal(address(" flatclaw.example.com/login "), "https://flatclaw.example.com"); assert.equal(address("http://localhost:4200"), "http://localhost:4200");
  assert.throws(() => address("http://flatclaw.example.com"), /https/);
});

test("a key is kept only when the server accepts it, and the rules are read again only when they changed", async () => {
  const state = new Map(), secrets = new Map(), context = { extension: { packageJSON: { version: "7.9.1" } }, globalState: { get: (k) => state.get(k), update: async (k, v) => void state.set(k, v) }, secrets: { get: async (k) => secrets.get(k), store: async (k, v) => void secrets.set(k, v), delete: async (k) => void secrets.delete(k) } };
  const server = new Server(context);
  await assert.rejects(server.connect(home, "bad"), (e) => e instanceof Refused && e.status === 401 && /not valid/.test(e.message)); assert.equal(secrets.size, 0); assert.equal(server.login(), null);
  assert.equal((await server.connect(home, " good ")).server.name, "Example"); assert.equal(secrets.get("key"), "good"); assert.equal(await server.refresh(), null);
  assert.ok(![...state.values()].some((v) => JSON.stringify(v)?.includes("good")), "the key is only in the secret storage");
  await server.disconnect(); assert.equal(secrets.size, 0); assert.equal(server.login(), null);
});

test("the engine gets the rules without a key, and the person's own connections wait", async () => {
  engine.prepare({ folder, database: "/x/sessions.db", relay: "http://127.0.0.1:1/nonce" });
  const session = { instructions: "Your name is FlatCode.", managed: { mcp: true }, config: { mcp: { google: { url: "${FLATCODE}/mcp/google" } } } }, read = () => JSON.parse(readFileSync(join(folder, "kilo.json"), "utf8"));
  assert.equal(engine.write(session, { mcp: ["mine"], disabledProviders: ["openai"] }), true); assert.equal(engine.write(session, { mcp: ["mine"], disabledProviders: ["openai"] }), false);
  assert.deepEqual(read().mcp, { google: { url: "http://127.0.0.1:1/nonce/mcp/google" }, mine: { enabled: false } }); assert.deepEqual(read().disabled_providers, ["kilo", "openai"]); assert.equal(read().instructions.length, 1);
  engine.write(null, { mcp: ["mine"] }); assert.equal(read().mcp, undefined);
  const env = await engine.env(Promise.resolve({ A: "1" })); assert.equal(env.A, "1"); assert.equal(env.KILO_TELEMETRY_LEVEL, "off"); assert.equal(env.NO_PROXY, "intranet.example,127.0.0.1");
});

test("FlatClaw is a provider, and what it manages cannot be changed in the panel", async () => {
  const window = { registerWebviewViewProvider: (_id, p) => { window.provider = p; }, createWebviewPanel() {}, registerWebviewPanelSerializer() {} }, answers = [], heard = [], connects = [];
  let session = null, hear;
  provider.install(window, { session: () => session, connect: async (a, k) => { connects.push([a, k]); if (k !== "good") throw new Error("This key is not valid."); }, disconnect: async () => {}, own: () => {}, say: (t) => said.push(t) });
  const webview = { postMessage: (m) => answers.push(m), onDidReceiveMessage: (f) => { hear = f; return { dispose() {} }; } };
  window.registerWebviewViewProvider("v", { resolveWebviewView: (v) => v.webview.onDidReceiveMessage((m) => heard.push(m)) }); window.provider.resolveWebviewView({ webview });
  const tick = () => new Promise((r) => setImmediate(r));
  webview.postMessage({ type: "providersLoaded", providers: { kilo: {}, anthropic: {} }, authMethods: {} });
  assert.deepEqual(Object.keys(answers[0].providers).sort(), ["anthropic", "flatclaw"]); assert.equal(answers[0].authMethods.flatclaw[0].prompts[0].key, "address");
  hear({ type: "connectProvider", requestId: "1", providerID: "flatclaw", apiKey: "bad", metadata: { address: "https://x" } }); await tick(); assert.deepEqual([answers.at(-1).type, answers.at(-1).message], ["providerActionError", "This key is not valid."]);
  hear({ type: "connectProvider", requestId: "2", providerID: "flatclaw", apiKey: "good", metadata: { address: "https://x" } }); await tick(); assert.deepEqual(answers.at(-1), { type: "providerConnected", requestId: "2", providerID: "flatclaw" }); assert.deepEqual(connects.at(-1), ["https://x", "good"]);
  hear({ type: "connectProvider", requestId: "3", providerID: "anthropic", apiKey: "k" }); hear({ type: "updateConfig", config: { mcp: {} } }); assert.equal(heard.length, 2, "without FlatClaw everything goes to Kilo");
  session = { server: { name: "Example" }, managed: { providers: true, mcp: true, rules: true } };
  hear({ type: "connectProvider", requestId: "4", providerID: "anthropic", apiKey: "k" }); assert.match(answers.at(-1).message, /Example manages this/);
  for (const config of [{ mcp: {} }, { permission: {} }, { provider: {} }]) { hear({ type: "updateConfig", requestId: "5", config }); assert.equal(answers.at(-1).type, "configUpdateFailed"); }
  webview.postMessage({ type: "autoApproveState", active: true }); assert.equal(answers.at(-1).blocked, "managed"); hear({ type: "toggleAutoApprove" });
  hear({ type: "updateConfig", config: { username: "Ana" } }); hear({ type: "sendMessage" }); assert.equal(heard.length, 4, "the rest still goes to Kilo");
});
