import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, mock, test } from "node:test";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

const origin = "https://portal.invalid";
const secret = randomBytes(32).toString("hex");
const session = new Headers({ host: "portal.invalid" });
const grant = { enabled: true, modelIds: ["short"], defaultModelId: "short", services: [],
  instructions: "", workspaceIds: ["shared"], weeklyTokenLimit: 5000 };
const completion = "openai/chat/completions";
const chat = JSON.stringify({ model: "short", messages: [{ role: "user", content: "private input" }] });
let dir: string;
let store: typeof import("../db/client");
let access: typeof import("./access");
let route: typeof import("@/app/api/portal/me/gateway/[...path]/route");
let legacy: typeof import("@/app/api/runtime/chat-send/route");
let duringPolicy: (() => void) | undefined;
let sends = 0;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "browser-gateway-"));
  Object.assign(process.env, { PORTAL_DB_PATH: join(dir, "portal.db"), PORTAL_SECRETS_KEY: randomBytes(32).toString("hex"),
    PORTAL_PUBLIC_URL: origin, AUTH_URL: origin, AUTH_SECRET: secret, PORTAL_GATEWAY_TOKEN: "unused",
    PORTAL_OPENCLAW_STATE_DIR: join(dir, "state"), FLATCLAW_GATEWAY_MODE: "shared" });
  store = await import("../db/client");
  const { db, schema } = store;
  migrate(db, { migrationsFolder: "./lib/db/migrations" });
  for (const id of ["admin", "one", "two"]) db.insert(schema.users).values({
    id, email: `${id}@example.invalid`, passwordHash: "unused", role: id === "admin" ? "admin" : "user", agentId: id,
  }).run();
  mock.method(createRequire(import.meta.url)("next/headers"), "headers", async () => session);
  const { workspacePathFor } = await import("../gateways/paths");
  await mkdir(workspacePathFor("one"), { recursive: true });
  access = await import("./access");
  route = await import("@/app/api/portal/me/gateway/[...path]/route");
  legacy = await import("@/app/api/runtime/chat-send/route");
  const { saveCatalog } = await import("./catalog");
  const settings = await import("../settings/inference");
  settings.saveInferenceSettings({ url: "https://private.invalid/v1", apiKey: "only-on-server", api: "openai-completions",
    modelId: "upstream", contextWindow: 4096, maxOutputTokens: 512 });
  assert.equal(saveCatalog("admin", { models: [{ id: "short", name: "Short", upstream: "upstream",
    context: 4096, output: 512, places: 1, images: false }], spaces: [{ id: "shared", name: "Shared" }] }), null);
  const { getGatewayClient } = await import("../openclaw/adapter");
  mock.method(getGatewayClient(), "call", async (method: string) => {
    if (method === "chat.send") { sends++; return { ok: true }; }
    if (method === "config.get") {
      const blob = { agents: { entries: { one: {}, two: {}, other: {} } } };
      settings.applyInferenceSettings(blob, settings.openClawInferenceSettings());
      return { parsed: blob };
    }
    assert.equal(method, "models.list");
    duringPolicy?.();
    return { models: [{ provider: "openai", id: "upstream", manualSelectionAllowed: true }] };
  });
});

async function signIn(id: string, role = "user") {
  const { encode } = await import("next-auth/jwt");
  const salt = "__Secure-authjs.session-token";
  session.set("cookie", `${salt}=${await encode({ token: { id, role }, secret, salt })}`);
}

beforeEach(async () => {
  duringPolicy = undefined;
  access.saveAccess("one", "admin", grant);
  await signIn("one");
});

after(async () => {
  mock.restoreAll();
  store.db.$client.close();
  await rm(dir, { recursive: true, force: true });
});

async function call(path: string, revision?: string, body?: BodyInit, extra: Record<string, string> = {}) {
  const method = body === undefined ? "GET" : "POST";
  const req = new Request(`${origin}/api/portal/me/gateway/${path}`, { method, body, duplex: "half", headers: {
    origin, "sec-fetch-site": "same-origin", "x-flatclaw-account": "one", "x-flatclaw-agent": "one",
    ...(path !== "workspaces" && { "x-flatclaw-workspace": "personal" }),
    ...(revision && { "x-flatclaw-revision": revision }),
    "content-type": path.startsWith("workspaces/") ? "application/octet-stream" : "application/json", ...extra,
  } } as RequestInit);
  const response = await route[method](req, { params: Promise.resolve({ path: path.split("?")[0].split("/") }) });
  assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  return response;
}

async function connect(extra = {}) {
  const response = await call("session", undefined, undefined, extra);
  assert.equal(response.status, 200);
  const revision = response.headers.get("x-flatclaw-revision")!;
  assert.match(revision, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(await response.text(), /browser:|only-on-server|private.invalid|upstream/);
  return revision;
}

test("requires the signed-in identity, not a bearer, delegated role or stale tab", async () => {
  const key = access.createKey("one", "one", "fixture", null);
  session.delete("cookie");
  assert.equal((await call("workspaces", undefined, undefined, { authorization: `Bearer ${key}` })).status, 401);
  await signIn("admin", "admin");
  assert.equal((await call("session?targetUserId=one")).status, 409);
  await signIn("one");
  const invalid: Record<string, string>[] = [{ authorization: `Bearer ${key}` }, { origin: "https://other.invalid" }, { "sec-fetch-site": "cross-site" }];
  for (const headers of invalid) {
    assert.equal((await call("workspaces", undefined, undefined, headers)).status, 403);
  }
  assert.equal((await call("session", undefined, undefined, { "x-flatclaw-agent": "two" })).status, 409);
  assert.equal((await call("session", undefined, undefined, { "x-flatclaw-workspace": "" })).status, 403);
  assert.equal((await call(completion, undefined, chat, { origin: "" })).status, 403);
  assert.equal((await call(completion, undefined, chat, { "content-type": "text/plain" })).status, 415);
  assert.equal((await call("approvals/resolve", undefined, "{}")).status, 404);
  assert.equal((await call(completion, undefined, chat)).status, 409);
  assert.equal((await call("mcp/google", await connect(), "{}")).status, 403);
  access.saveAccess("one", "admin", { ...grant, enabled: false });
  assert.equal((await call("workspaces")).status, 403);
});

test("checks policy revisions and agent reassignment before and after gateway discovery", async () => {
  const first = await connect();
  access.saveAccess("one", "admin", { ...grant, weeklyTokenLimit: 10 });
  assert.equal((await call(completion, first, chat)).status, 409);
  const { db, schema } = store;
  const assign = (agentId: string) => db.update(schema.users).set({ agentId }).where(eq(schema.users.id, "one")).run();
  const second = await connect();
  duringPolicy = () => assign("other");
  assert.equal((await call("session")).status, 403);
  duringPolicy = undefined;
  assert.equal((await call("workspaces")).status, 409);
  assert.notEqual(await connect({ "x-flatclaw-agent": "other" }), second);
  assign("one");
});

test("charges browser usage to the same weekly budget without exposing a device key", async t => {
  const { gatewayAccounts, weeklyUsage } = await import("./usage");
  const { memberKeys } = await import("./member-keys");
  const overview = () => gatewayAccounts().find(a => a.id === "one")!;
  const keys = async () => (await (await memberKeys(new Request(origin), "one")).json()).keys;
  const devices = overview().keys;
  const before = await keys();
  const provider = t.mock.method(globalThis, "fetch", async (_url: URL, init: RequestInit) => {
    const headers = new Headers(init.headers);
    assert.equal(headers.get("authorization"), "Bearer only-on-server");
    assert.equal(headers.get("cookie"), null);
    assert.equal(headers.get("x-flatclaw-account"), null);
    return Response.json({ model: "upstream", choices: [{ message: { role: "assistant", content: "private output" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 12, completion_tokens: 5 } });
  });
  const revision = await connect();
  assert.equal((await call(completion, revision, chat.replace("short", "not-assigned"))).status, 403);
  const answer = await call(completion, revision, chat);
  assert.equal(answer.status, 200);
  assert.equal((await answer.json()).model, "short");
  assert.equal(weeklyUsage("one"), 17);
  assert.equal(overview().keys, devices);
  assert.deepEqual(await keys(), before);
  const { keyId } = access.browserUser("one")!;
  assert.equal(access.deviceUser(keyId), null);
  assert.equal(access.revokeKey("one", "admin", keyId), false);
  const { db, schema } = store;
  assert.doesNotMatch(JSON.stringify(db.select().from(schema.flatcodeUsage).all()), /private|not-assigned/);
  access.saveAccess("one", "admin", { ...grant, weeklyTokenLimit: 17 });
  assert.equal((await call(completion, await connect(), chat)).status, 429);
  assert.equal(provider.mock.callCount(), 1);
});

test("pins each file request to its workspace and rechecks write grants during upload", async () => {
  const { saveCrate } = await import("./crates");
  const id = saveCrate("admin", { name: "Reports", members: [{ userId: "one", files: "write", services: [] }] });
  const scope = { "x-flatclaw-workspace": id };
  const team = await connect(scope);
  const personal = await connect();
  assert.deepEqual((await (await call("workspaces")).json()).workspaces.map((s: { id: string }) => s.id), ["personal", "shared", id]);
  assert.equal((await call(`workspaces/${id}`, personal)).status, 403);
  assert.equal((await call(`workspaces/${id}`, personal, undefined, scope)).status, 409);
  assert.equal((await call("workspaces/personal", team, undefined, scope)).status, 403);
  for (const root of ["shared", "personal"]) assert.equal((await call(`workspaces/${root}?path=a.txt`, personal, root)).status, 201);
  const file = `workspaces/${id}?path=a.txt`;
  assert.equal((await call(file, team, "original", scope)).status, 201);
  assert.equal((await call(file, team, "overwrite", scope)).status, 409);
  const late = new ReadableStream({ pull(controller) {
    saveCrate("admin", { name: "Reports", members: [{ userId: "one", files: "read", services: [] }] }, { id, revision: 1 });
    controller.enqueue(new Uint8Array([1]));
    controller.close();
  } }, { highWaterMark: 0 });
  const next = `workspaces/${id}?path=b.txt`;
  assert.equal((await call(next, team, late, scope)).status, 403);
  assert.equal((await call(file, team, undefined, scope)).status, 409);
  const reader = await connect(scope);
  assert.equal((await call(next, reader, "denied", scope)).status, 403);
  assert.equal((await call(`${next}&download=1`, reader, undefined, scope)).status, 404);
  assert.equal(await (await call(`${file}&download=1`, reader, undefined, scope)).text(), "original");
});

test("only unmanaged self chat and live administrator Chat As may use chat.send", async () => {
  const send = async (targetUserId?: string, sessionKey?: string) => legacy.POST(new Request(`${origin}/api/runtime/chat-send`, {
    method: "POST", body: JSON.stringify({ targetUserId, sessionKey, message: "fixture" }),
  }));
  assert.equal((await send()).status, 403);
  assert.equal((await send("one")).status, 403);
  await signIn("one", "admin");
  assert.equal((await send("two")).status, 403);
  await signIn("admin", "admin");
  assert.equal((await send("one", "agent:two:main")).status, 403);
  assert.equal((await send("one")).status, 200);
  await signIn("two");
  assert.equal((await send()).status, 200);
  assert.equal(sends, 2);
});

test("signed-in browser Chat uses the same one-shot Gateway policy and never elevates personal access", async t => {
  const { db, schema } = store;
  const { setServiceCredential } = await import("../credentials/service-vault");
  const { disconnect } = await import("./connections-client");
  const { saveCrate } = await import("./crates");
  const service = "figma";
  db.insert(schema.serviceSettings).values({ service, enabled: true }).run();
  db.insert(schema.personalAddons).values({ userId: "one", service }).run();
  await setServiceCredential("one", service, { data: { identity: "member" }, secret: "offline-token" });
  const team = saveCrate("admin", { name: "Design", members: [{ userId: "one", files: "read", services: [{ id: service, mode: "write" }] }] });
  t.after(() => disconnect("one", service));
  const writes = t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(url.href, "https://api.figma.com/v1/files/test/comments");
    assert.equal(init.method, "POST");
    assert.equal(new Headers(init.headers).get("x-figma-token"), "offline-token");
    assert.deepEqual(JSON.parse(String(init.body)), { message: "private-marker" });
    return Response.json({ id: "comment", message: "private-marker" });
  });
  const scope = { "x-flatclaw-workspace": team, accept: "application/json, text/event-stream" };
  const params = { name: "post_comment", arguments: { fileKey: "test", message: "private-marker" },
    _meta: { "flatclaw/writeId": randomBytes(16).toString("hex") } };
  const run = async (revision: string, workspace = team) => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params });
    const response = await call("mcp/figma", revision, body, { ...scope, "x-flatclaw-workspace": workspace });
    assert.equal(response.status, 200);
    return (await response.json()).result;
  };
  const initial = await connect(scope);
  db.insert(schema.flatCrateToolReviews).values({ crateId: team, service, tool: params.name }).run();
  const manual = await connect(scope);
  assert.notEqual(manual, initial);
  assert.equal((await run(manual)).isError, true);
  db.delete(schema.flatCrateToolReviews).where(eq(schema.flatCrateToolReviews.crateId, team)).run();
  assert.equal((await run(await connect(), "personal")).isError, true);
  assert.equal(writes.mock.callCount(), 0);
  const revision = await connect(scope);
  assert.deepEqual(await run(revision), { isError: false, content: [{ type: "text", text: "Completed: figma / post_comment." }] });
  assert.equal((await run(revision)).isError, true);
  assert.equal(writes.mock.callCount(), 1);
  const row = db.select().from(schema.flatcodeApprovals).where(eq(schema.flatcodeApprovals.service, service)).get()!;
  assert.equal(row.keyId, access.browserUser("one")!.keyId);
  assert.equal(row.status, "done");
});
