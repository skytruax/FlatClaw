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
const reasoning = require("../../panel/reasoning.js");
const { startRelay } = require("../../panel/relay.js"), { Server, Refused, address } = require("../../panel/server.js"), engine = require("../../panel/engine.js"), provider = require("../../panel/provider.js");

// A server that repeats what it was sent.
const seen = [];
let agentAvailable = true;
const upstream = http.createServer(async (req, res) => {
  let body = ""; for await (const c of req) body += c;
  seen.push({ url: req.url, headers: req.headers, body });
  if (req.url.endsWith("/session")) {
    if (!agentAvailable) return res.writeHead(503, { "content-type": "application/json" }).end(JSON.stringify({ error: { code: "inference_unavailable", message: "Check your agent." } }));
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
    const r = await fetch(`${relay.url}/openai/chat/completions`, { method: "POST", headers: { authorization: "Bearer held-by-the-panel", "X-FlatClaw-Workspace": "crate-spoof", "X-FlatClaw-FlatCrates": "1" }, body: "{}" });
    assert.equal(seen.at(-1).headers["x-flatclaw-workspace"], undefined);
    assert.equal(seen.at(-1).headers["x-flatclaw-flatcrates"], undefined);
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

test("personal and assigned profiles revalidate before use and never retarget a running relay", async (t) => {
  const state = new Map(), secrets = new Map(), calls = [];
  const store = { get: (k) => state.get(k), update: async (k, v) => void state.set(k, v) };
  const context = { globalState: store, workspaceState: store, extension: { packageJSON: { version: "7.9.3" } },
    secrets: { get: async (k) => secrets.get(k), store: async (k, v) => void secrets.set(k, v) } };
  const id = `crate-${"a".repeat(32)}`;
  let member = true, user = "a", confirm = true;
  const gateway = http.createServer(async (req, res) => {
    const space = req.headers["x-flatclaw-workspace"];
    calls.push({ path: req.url, space });
    res.setHeader("content-type", "application/json");
    if (req.url.endsWith("/workspaces")) {
      assert.equal(req.headers["x-flatclaw-flatcrates"], "1");
      return res.end(JSON.stringify({ workspaces: [{ id: "personal" }, { id: "other" }, { id: "crate-fake", kind: "flatcrate" },
        ...(member ? [{ id, kind: "flatcrate", name: "Shared" }] : [])] }));
    }
    if (req.url.endsWith("/session")) return res.end(JSON.stringify({ workspaceId: confirm && space || "personal", user: { id: user.repeat(64), name: "Same" } }));
    if (req.url.includes("/workspaces/")) {
      const chunks = []; for await (const chunk of req) chunks.push(chunk);
      assert.deepEqual(Buffer.concat(chunks), Buffer.from([0, 255]));
    }
    res.end("{}");
  });
  await new Promise((resolve) => gateway.listen(0, "127.0.0.1", resolve));
  t.after(() => gateway.close());
  const first = new Server(context);
  await first.connect(`http://127.0.0.1:${gateway.address().port}`, "test");
  assert.deepEqual((await first.workspaces()).map(w => w.id), ["personal", id]);
  await assert.rejects(first.select(`crate-${"b".repeat(32)}`), { status: 403 });
  confirm = false;
  await assert.rejects(first.select(id), { status: 403 });
  confirm = true;
  await first.select(id);
  assert.equal(first.login().headers["x-flatclaw-workspace"], undefined);
  const second = new Server(context);
  await second.load();
  assert.notEqual(first.profile, second.profile);
  assert.equal(second.workspace.id, id);
  const relay = await startRelay(second, () => assert.fail());
  t.after(() => relay.close());
  for (const route of ["openai/models", "mcp/team"]) {
    await (await fetch(`${relay.url}/${route}`, { headers: { "X-FlatClaw-Workspace": "personal" } })).text();
    assert.equal(calls.at(-1).space, id);
  }
  await second.file("a & b", false, Buffer.from([0, 255]));
  assert.equal(calls.at(-1).path, `/api/flatcode/v1/workspaces/${id}?path=a+%26+b`);
  assert.throws(() => second.file("../outside"));
  member = false;
  await assert.rejects(new Server(context).load(), { status: 403 });
  user = "b";
  const third = new Server(context);
  await third.load();
  assert.equal(third.workspace.id, "personal");
  assert.notEqual(first.profile, third.profile);
  await assert.rejects(second.refresh(), { status: 403 });
});

test("an address is completed, and http is only for this computer", () => {
  assert.equal(address(" flatclaw.example.com/login "), "https://flatclaw.example.com"); assert.equal(address("http://localhost:4200"), "http://localhost:4200");
  assert.throws(() => address("http://flatclaw.example.com"), /https/);
  assert.throws(() => address("https://user@flatclaw.example.com"), /without sign-in details/);
});

test("interactive sign-in saves only an explicitly chosen, confirmed team for this account and project", async (t) => {
  const id = `crate-${"a".repeat(32)}`, team = { id, name: "Project team", kind: "flatcrate" };
  let mismatch = false, member = true, legacy = false, saves = 0, secret;
  const stub = http.createServer((req, res) => {
    const space = req.headers["x-flatclaw-workspace"];
    res.setHeader("content-type", "application/json");
    if (req.url.endsWith("/workspaces")) {
      assert.equal(space, undefined);
      assert.equal(req.headers["x-flatclaw-flatcrates"], "1");
      return res.end(JSON.stringify({ workspaces: [{ id: "share" }, { id: "personal" }, ...(member ? [team] : [])] }));
    }
    if (space && !member) { res.statusCode = 403; return res.end("{}"); }
    res.end(JSON.stringify({ user: legacy ? {} : { id: (space && mismatch ? "b" : "a").repeat(64) }, workspaceId: space ?? "personal" }));
  });
  await new Promise((ok) => stub.listen(0, "127.0.0.1", ok));
  t.after(() => stub.close());
  const origin = `http://127.0.0.1:${stub.address().port}`;
  const store = (data = new Map()) => ({ get: (k) => data.get(k), update: async (k, v) => void data.set(k, v) });
  const context = { globalState: store(), workspaceState: store(), extension: { packageJSON: { version: "test" } },
    secrets: { store: async (_, value) => { saves++; secret = value; }, get: async () => secret } };
  const first = new Server(context);
  const signIn = (pick, confirm) => first.connect(`${origin}/path?ignored=1#test`, "fixture", confirm, pick);
  await assert.rejects(signIn((choices) => {
    assert.deepEqual(choices.map((w) => w.id), ["personal", id]);
    assert.equal(first.login(), null);
  }), /canceled/);
  await assert.rejects(signIn(() => "share"), /canceled/);
  await assert.rejects(signIn(() => id, () => false), /canceled/);
  mismatch = true;
  await assert.rejects(signIn(() => id), { status: 403 });
  mismatch = false;
  await assert.rejects(signIn(() => { member = false; return id; }), { status: 403 });
  assert.equal(saves, 0);
  assert.equal(first.origin, undefined);
  member = true;
  assert.equal((await signIn(() => id)).workspaceId, id);
  assert.equal(first.origin, origin);
  assert.equal(first.login().headers["x-flatclaw-workspace"], id);
  await assert.rejects(new Server(context).connect(origin, "replacement", undefined, (_, saved) => { assert.equal(saved, id); }), /canceled/);
  assert.equal(saves, 1);
  const other = new Server({ ...context, workspaceState: store() });
  assert.equal((await other.load()).workspaceId, "personal");
  const restored = new Server(context);
  assert.equal((await restored.load()).workspaceId, id);
  assert.equal(restored.profile, first.profile);
  assert.notEqual(other.profile, first.profile);
  assert.equal((await signIn(() => "personal")).workspaceId, "personal");
  member = false;
  await signIn(() => assert.fail("no picker for a personal-only account"));
  legacy = true;
  member = true;
  await signIn(() => assert.fail("legacy sign-in stays personal"));
  first.close();
  assert.equal(first.origin, undefined);
});

test("only the managed service's own relay route is accepted before storing a key or refreshing", async (t) => {
  const entry = { type: "remote", url: "${FLATCODE}/mcp/figma_canvas", enabled: true, oauth: false };
  let connection = entry, stored = 0;
  const stub = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      managed: { mcp: true }, config: { mcp: { figma_canvas: connection } },
    }));
  });
  await new Promise((ok) => stub.listen(0, "127.0.0.1", ok));
  t.after(() => stub.close());
  const server = new Server({ extension: { packageJSON: { version: "test" } }, globalState: { get() {}, update() {} },
    secrets: { store() { stored++; } } });
  const connect = () => server.connect(`http://127.0.0.1:${stub.address().port}`, "fixture");
  for (const change of [{ type: "local", command: ["fixture"] }, { url: "https://example.invalid/mcp" },
    { url: "${FLATCODE}/mcp/figma" }, { oauth: true }, { headers: { authorization: "local" } }, { environment: {} }]) {
    connection = { ...entry, ...change };
    await assert.rejects(connect(), { status: 403, message: /invalid managed connection/ });
  }
  assert.equal(stored, 0);
  connection = entry;
  await connect();
  assert.equal(stored, 1);
  connection = { ...entry, command: ["local"] };
  await assert.rejects(server.refresh(), { status: 403 });
});

const policy = (rules) => ({
  managed: { providers: true }, reasoning: rules,
  config: { provider: { flatclaw: { models: { a: { name: "First" }, b: { name: "Second" }, plain: {} } } } },
});
const unlocked = { levels: ["low", "none", "medium", "high", "xhigh", "max", "invalid", "low"], default: "medium", locked: false };
const locked = { levels: ["low"], default: "low", locked: true };

test("reasoning follows authorized models, current locks and the exact account and workspace profile", async () => {
  const state = new Map();
  const context = { globalState: { get: (k) => state.get(k), update: async (k, v) => void state.set(k, v) } };
  let session = policy({ a: unlocked, b: locked, unassigned: unlocked });
  const preferences = (profile) => reasoning.create(engine.context(context, profile).globalState, () => session);
  const settings = preferences("userA-personal");
  const messages = [];
  const window = { showInformationMessage: (text) => messages.push(text), showQuickPick(items) {
    if (items[0].id) {
      assert.deepEqual(items.map((i) => i.id), ["a", "b"]);
      assert.equal(items[1].description, "Locked: low");
      return items[0];
    }
    assert.deepEqual(items.map((i) => i.label), ["Gateway default (medium)", "none", "low", "medium", "high", "xhigh", "max"]);
    return items[1];
  } };
  await settings.choose(window);
  assert.equal(preferences("userA-personal").effort("a"), "none");
  assert.equal(preferences("userB-personal").effort("a"), undefined);
  assert.equal(preferences("userA-shared").effort("a"), undefined);
  assert.equal(settings.effort("b"), undefined);
  session = policy({ a: locked });
  await settings.choose({ ...window, showQuickPick: () => assert.fail("locked model must not offer choices") });
  assert.match(messages.at(-1), /locked reasoning at low/);
  assert.equal(settings.effort("a"), undefined);
  session = policy({ a: { levels: ["max"], default: null, locked: false }, b: unlocked });
  assert.equal(settings.effort("a"), undefined);
  assert.equal(settings.effort("b"), undefined);
  session = policy({ a: unlocked });
  await assert.rejects(settings.choose({ ...window, showQuickPick(items) { session = policy({ a: locked }); return items[3]; } }), /settings changed/);
  for (session of [null, policy(undefined), policy({ unassigned: unlocked }), policy({ a: { ...locked, levels: ["unsupported"] } })]) {
    assert.equal(settings.available(), false);
    await settings.choose({ ...window, showQuickPick: () => assert.fail() });
  }
});

test("managed chat uses explicit top-level effort only; default, locked and unassigned omit it", async (t) => {
  let session = policy({ a: unlocked, b: locked });
  const state = new Map();
  const prefs = reasoning.create({ get: (k) => state.get(k), update: async (k, v) => void state.set(k, v) }, () => session);
  const choose = (effort) => prefs.choose({ showQuickPick: (items) => items[0].id ? items[0] : items.find((i) => i.value === effort), showInformationMessage() {} });
  const relay = await startRelay({ login: () => ({ address: home, headers: { "x-flatclaw-workspace": "fixture" } }) }, () => assert.fail(), prefs);
  t.after(() => relay.close());
  const post = (body, path = "openai/chat/completions") => fetch(`${relay.url}/${path}`, { method: "POST", body, headers: { "content-type": "application/json" } });
  const payload = { stream: true, messages: [{ content: "caf\u00e9", role: "user" }], reasoning_effort: "max" };
  const check = async (model, expected) => {
    const response = await post(JSON.stringify({ model, ...payload }));
    assert.equal(await response.text(), "data: 1\n\ndata: 2\n\n");
    const { body, headers } = seen.at(-1);
    assert.equal(Number(headers["content-length"]), Buffer.byteLength(body));
    assert.equal(headers["x-flatclaw-workspace"], "fixture");
    const result = JSON.parse(body);
    assert.equal(result.reasoning_effort, expected);
    assert.deepEqual(result.messages, payload.messages);
  };
  await check("a", undefined);
  await choose("xhigh");
  await check("a", "xhigh");
  for (const model of ["b", "plain", "unassigned"]) await check(model, undefined);
  await choose(undefined);
  await check("a", undefined);
  await choose("none");
  await check("a", "none");
  session = policy({ a: locked });
  await check("a", undefined);
  const raw = JSON.stringify({ model: "a", ...payload });
  await (await post(raw, "mcp/demo")).text();
  assert.equal(seen.at(-1).body, raw);
  const before = seen.length;
  const bad = await post("{invalid-prompt-content");
  assert.equal(bad.status, 400);
  assert.doesNotMatch(await bad.text(), /invalid-prompt-content/);
  assert.equal((await post("x".repeat(8 * 1024 * 1024 + 1))).status, 413);
  assert.equal(seen.length, before);
  session = policy(undefined);
  await check("a", "max"); // A legacy Gateway has no reasoning policy. Forward unchanged.
});

test("workspace files require explicit selection, binary transfers and a new download destination", async () => {
  const { browse } = require("../../panel/files.js");
  const target = join(folder, "binary.dat"), bytes = Buffer.from([255, 0, 97]);
  const item = { name: "sample.bin", path: "sample.bin", directory: false, size: bytes.length };
  const calls = [];
  const server = { workspace: { id: "personal", name: "My files" }, file(path, download, body) {
    if (!path) return Response.json({ files: [item] });
    calls.push({ path, download, body });
    return download ? new Response(bytes) : Response.json({});
  } };
  const local = { scheme: "file", fsPath: target };
  const window = { showQuickPick: (items) => items[1], showSaveDialog: () => local, showInformationMessage() {} };
  await browse(window, server);
  assert.deepEqual(readFileSync(target), bytes);
  await assert.rejects(browse(window, server), { code: "EEXIST" });
  let upload = true;
  await browse({ ...window, showQuickPick: (items) => upload ? items[0] : undefined, showOpenDialog: () => [local],
    showWarningMessage() { upload = false; return "Upload"; } }, server);
  assert.deepEqual(calls, [{ path: "sample.bin", download: true, body: undefined }, { path: "binary.dat", download: false, body: bytes }]);
});

test("a key is kept only when the server accepts it, and the rules are read again only when they changed", async () => {
  const state = new Map(), secrets = new Map(), context = { extension: { packageJSON: { version: "7.9.1" } }, globalState: { get: (k) => state.get(k), update: async (k, v) => void state.set(k, v) }, secrets: { get: async (k) => secrets.get(k), store: async (k, v) => void secrets.set(k, v), delete: async (k) => void secrets.delete(k) } };
  const server = new Server(context);
  await assert.rejects(server.connect(home, "bad"), (e) => e instanceof Refused && e.status === 401 && /not valid/.test(e.message)); assert.equal(secrets.size, 0); assert.equal(server.login(), null);
  assert.equal((await server.connect(home, " good ")).server.name, "Example"); assert.deepEqual(JSON.parse(secrets.get("key")), { origin: home, key: "good" }); assert.equal(await server.refresh(), null);
  assert.ok(![...state.values()].some((v) => JSON.stringify(v)?.includes("good")), "the key is only in the secret storage");
  agentAvailable = false;
  try { await assert.rejects(server.refresh(), { status: 503 }); }
  finally { agentAvailable = true; }
  assert.equal(JSON.parse(secrets.get("key")).key, "good");
  assert.equal((await server.refresh()).server.name, "Example");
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

test("a new workspace or tool revision reloads unchanged MCP URLs without leaking direct settings", async () => {
  const relay = "http://127.0.0.1:1/fixture";
  const session = { ...policy({}), instructions: "Example", workspaceRevision: 1, toolRevision: "first" };
  session.managed.mcp = true;
  session.config.mcp = { google: { type: "remote", url: "${FLATCODE}/mcp/google", oauth: false } };
  session.config.disabled_providers = ["managed-only"];
  const own = { disabledProviders: ["flatclaw"], mcp: ["google", "local"] };
  const inherited = { KILO_CONFIG_CONTENT: "direct", KILO_CONFIG: "direct.json", KILO_PERMISSION: "direct",
    KILO_AUTH_CONTENT: "direct", KILO_TEST_HOME: "unscoped", KILO_TEST_MANAGED_CONFIG_DIR: "direct" };
  const profile = join(folder, "profile");
  engine.prepare({ folder, database: join(profile, "sessions.db"), profile, relay });
  assert.equal(engine.write(session, own), true);
  const previous = readFileSync(join(folder, "kilo.json"), "utf8");
  const config = JSON.parse(previous);
  assert.deepEqual(config.disabled_providers, ["kilo", "managed-only"]);
  assert.deepEqual(config.mcp.local, { enabled: false });
  assert.equal(config.mcp.google.url, relay + "/mcp/google");
  for (const change of [{ workspaceRevision: 2 }, { toolRevision: "rotated" }, { toolRevision: undefined }]) {
    assert.equal(engine.write(session, own), false);
    Object.assign(session, change);
    assert.equal(engine.write(session, own), true);
    assert.equal(readFileSync(join(folder, "kilo.json"), "utf8"), previous);
  }
  const env = await engine.env(inherited);
  assert.equal(env.KILO_DISABLE_PROJECT_CONFIG, "1");
  assert.equal(env.HOME, profile);
  for (const key of Object.keys(inherited)) assert.notEqual(env[key], inherited[key]);
  engine.prepare({ folder, database: join(folder, "sessions.db"), relay });
  engine.write(null, own);
  const local = await engine.env(inherited);
  for (const key of Object.keys(inherited)) assert.equal(local[key], inherited[key]);
  assert.doesNotMatch(readFileSync(join(folder, "kilo.json"), "utf8"), /google|managed-only|fixture/);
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
  const edits = ["connectMcp", "disconnectMcp", "removeMcp", "signInMcp", "cancelMcpSignIn", "resetMcpAuth",
    "authorizeProviderOAuth", "completeProviderOAuth", "saveCustomProvider", "fetchCustomProviderModels"].map((type) => ({ type, name: "google", requestId: "test" }));
  for (const patch of [{ projectConfig: { mcp: {} } }, { projectUnset: [["mcp", "google"]] }, { globalUnset: [["permission"]] }]) {
    edits.push({ type: "updateConfig", ...patch });
  }
  edits.forEach(hear);
  assert.equal(heard.length, 4);
  assert.ok(answers.some((m) => m.type === "customProviderModelsFetched" && m.requestId === "test" && /manages/.test(m.error)));
  hear({ type: "requestMcpStatus" });
  assert.equal(heard.length, 5);
  session = null;
  edits.forEach((m) => hear({ ...m }));
  assert.deepEqual(heard.slice(5), edits);
});
