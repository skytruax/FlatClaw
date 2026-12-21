import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

test("Canvas: in-memory tenant, plugin and HTTP requests only", async t => {
  process.env.PORTAL_DB_PATH = ":memory:";
  const origin = process.env.PORTAL_PUBLIC_URL = "https://portal.example.org";
  const { db, schema } = await import("@/lib/db/client");
  const { users, flatCrates: crates, flatCrateServices: services, flatCrateMembers: members,
    serviceSettings: settings, flatcodeAccess: access } = schema;
  migrate(db, { migrationsFolder: "./lib/db/migrations" });
  const { canvasStatus, canvasCall, canvasTools, disconnectCanvas, canvasArgs } = await import("./index");
  const { memberPairing, pluginBridge } = await import("./http");
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const service = "figma_canvas", first = `crate-${"1".repeat(32)}`, second = `crate-${"2".repeat(32)}`;
  for (const userId of ["one", "two"]) {
    db.insert(users).values({ id: userId, agentId: `agent-${userId}`, email: `${userId}@example.org`, passwordHash: "unused" }).run();
    db.insert(access).values({ userId, enabled: true, defaultModelId: "mock", modelIds: ["mock"], services: [],
      workspaceIds: [], instructions: "", updatedAt: new Date() }).run();
  }
  db.insert(settings).values({ service, enabled: true, hidden: false, updatedAt: new Date() }).run();
  for (const crateId of [first, second]) {
    db.insert(crates).values({ id: crateId, name: crateId === first ? "First" : "Second", revision: 1 }).run();
    db.insert(members).values([{ crateId, userId: "one" }, { crateId, userId: "two" }]).run();
    db.insert(services).values({ crateId, userId: "one", service, mode: crateId === first ? "write" : "read" }).run();
  }
  db.insert(services).values({ crateId: first, userId: "two", service, mode: "read" }).run();
  const url = `${origin}/api/portal/me/figma-canvas`;
  const member = (userId: string | undefined, body: object, extra = {}) => memberPairing(new Request(url, {
    method: "POST", headers: { origin, "Content-Type": "application/json", ...extra }, body: JSON.stringify(body),
  }), userId);
  const plugin = (key: string, body: object, extra = {}) => pluginBridge(new Request(`${url}/bridge`, {
    method: "POST", headers: { origin: "null", "Content-Type": "application/json", authorization: `Bearer ${key}`, ...extra },
    body: JSON.stringify(body),
  }));
  const issue = async (userId: string, crateId: string): Promise<string> => {
    const response = await member(userId, { crateId });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control")!, /no-store/);
    assert.equal(response.headers.has("access-control-allow-origin"), false);
    const { code, expiresAt } = await response.json();
    assert.equal(expiresAt, now + 300_000);
    assert.ok(/^fc_canvas_pair_[\w-]{32}$/.test(code));
    return code;
  };
  const poll = async (key: string) => {
    const response = await plugin(key, { op: "poll" });
    assert.equal(response.status, 200);
    const { job } = await response.json();
    return job;
  };
  const activate = async (userId = "one", crateId = first): Promise<string> => {
    const code = await issue(userId, crateId);
    const response = await plugin(code, { op: "pair" });
    assert.equal(response.status, 200);
    const { token, member, workspace, mode } = await response.json();
    assert.equal(member, `${userId}@example.org`);
    assert.equal(workspace, crateId === first ? "First" : "Second");
    if (userId === "two" || crateId === second) assert.equal(mode, "read");
    assert.equal(canvasStatus(userId, crateId).connected, false);
    assert.equal(await poll(token), null);
    assert.equal(canvasStatus(userId, crateId).connected, true);
    assert.ok(!JSON.stringify(canvasStatus(userId)).includes(token));
    return token;
  };

  await t.test("strict schema, explicit write flags and no arbitrary channels, functions or URLs", () => {
    assert.equal(new Set(canvasTools.map(({ tool }) => tool.name)).size, 40);
    assert.equal(canvasTools.filter(({ write }) => write).length, 26);
    for (const { tool, write } of canvasTools) {
      assert.equal(tool.annotations?.readOnlyHint, !write);
      assert.equal(tool.inputSchema.additionalProperties, false);
      assert.throws(() => canvasArgs(tool.name, { url: "https://example.org" }));
    }
    assert.throws(() => canvasArgs("join_channel", { channel: "someone-else" }));
    assert.throws(() => canvasArgs("create_component_instance", { x: 0, y: 0 }));
    assert.throws(() => canvasArgs("set_fill_color", { nodeId: "1:2", r: 2, g: 1, b: 0 }));
    assert.throws(() => canvasArgs("get_selection", { script: "1+1" }));
    assert.throws(() => canvasArgs("constructor", {}));
    assert.deepEqual(canvasArgs("get_node_info", { nodeId: "I4:5;5:6" }), { nodeId: "I4:5;5:6" });
  });

  await t.test("member-only, CSRF, CORS without cookies, live assignment and body limits", async () => {
    const body = { crateId: first };
    assert.equal((await member(undefined, body)).status, 401);
    assert.equal((await member("one", body, { origin: "https://other.example.org" })).status, 403);
    assert.equal((await member("one", body, { "sec-fetch-site": "cross-site" })).status, 403);
    assert.equal((await member("one", body, { "x-forwarded-proto": "http" })).status, 403);
    assert.equal((await member("one", body, { "x-forwarded-host": "untrusted.example.org" })).status, 403);
    assert.equal((await member("one", { ...body, userId: "two" })).status, 400);
    assert.equal((await member("one", { data: "X".repeat(1025) })).status, 413);
    assert.equal((await member("two", { crateId: second })).status, 403); // files only, same team
    const preflight = await pluginBridge(new Request(url + "/bridge", { method: "OPTIONS", headers: { origin: "null" } }));
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "null");
    assert.ok(!preflight.headers.has("access-control-allow-credentials"));
    const code = await issue("one", first);
    assert.equal((await plugin(code, { op: "pair" }, { cookie: "test" })).status, 403);
    assert.equal((await plugin(code, { op: "pair" }, { origin })).status, 403);
    assert.equal((await plugin(code, { op: "pair", crateId: second })).status, 400);
    const attempts = await Promise.all([plugin(code, { op: "pair" }), plugin(code, { op: "pair" })]);
    assert.deepEqual(attempts.map(item => item.status).sort(), [200, 403]);
    disconnectCanvas("one");
  });

  await t.test("expiry, replacement, rate limit, revision changes and disconnect revoke outstanding codes", async () => {
    now += 61_000;
    const old = await issue("one", first), replacement = await issue("one", first);
    assert.equal((await plugin(old, { op: "pair" })).status, 403);
    db.update(crates).set({ revision: 2 }).where(eq(crates.id, first)).run();
    assert.equal((await plugin(replacement, { op: "pair" })).status, 403);
    const unused = await issue("one", first);
    disconnectCanvas("one");
    assert.equal((await plugin(unused, { op: "pair" })).status, 403);
    await issue("one", first);
    const last = await issue("one", first);
    assert.equal((await member("one", { crateId: first })).status, 429);
    now += 300_000;
    assert.equal((await plugin(last, { op: "pair" })).status, 403);
  });

  await t.test("one-shot delivery bound to a single plugin, user, crate and approval generation", async () => {
    const owner = await activate();
    const generation = canvasStatus("one", first).updatedAt!;
    assert.equal(canvasStatus("one", second).connected, false);
    assert.equal(canvasStatus("two").connected, false);
    await assert.rejects(canvasCall("two", first, "get_selection", {}));
    await assert.rejects(canvasCall("one", second, "get_selection", {}));
    const other = await activate("two"), readOnly = await activate("one", second);
    const args = { nodeId: "1:2", text: "private" };
    await assert.rejects(canvasCall("one", second, "set_text_content", args));
    await assert.rejects(canvasCall("two", first, "set_text_content", args));
    const result = canvasCall("one", first, "set_text_content", args, generation);
    await assert.rejects(canvasCall("one", first, "get_selection", {}), /busy/);
    assert.equal(await poll(other), null);
    assert.equal(await poll(readOnly), null);
    const job = await poll(owner);
    assert.deepEqual(job.args, args);
    assert.equal(await poll(owner), null);
    const data = { op: "result", id: job.id, ok: true, result: { updated: true } };
    for (const key of [readOnly, other]) assert.equal((await plugin(key, data)).status, 403);
    assert.equal((await plugin(owner, data)).status, 200);
    assert.deepEqual(await result, data.result);
    assert.equal((await plugin(owner, data)).status, 403);
    const fresh = await activate();
    assert.equal((await plugin(owner, { op: "poll" })).status, 403);
    await assert.rejects(canvasCall("one", first, "set_text_content", args, generation));
    const interrupted = assert.rejects(canvasCall("one", first, "get_selection", {}));
    disconnectCanvas("one");
    await interrupted;
    assert.equal(canvasStatus("one").connected, false);
    assert.equal((await plugin(fresh, { op: "poll" })).status, 403);
    assert.equal(await poll(other), null);
    assert.equal((await plugin(other, { op: "disconnect" })).status, 200);
    assert.equal(canvasStatus("two").connected, false);
  });

  await t.test("paired write and follow-up read traverse the actual host dispatcher", async context => {
    now += 61_000;
    const key = await activate();
    const generation = canvasStatus("one", first).updatedAt;
    const layer = { id: "2:3", type: "RECTANGLE", fills: [] };
    let reply: { id: string; ok: boolean; result?: object } | undefined;
    const ui = {
      postMessage(value: typeof reply) { reply = value; },
      onmessage: undefined as ((message: unknown) => Promise<void>) | undefined,
    };
    Object.assign(globalThis, { __html__: "synthetic", figma: {
      ui, showUI() {}, getNodeByIdAsync: async (id: string) => id === layer.id ? layer : null,
    } });
    context.after(() => {
      Reflect.deleteProperty(globalThis, "figma");
      Reflect.deleteProperty(globalThis, "__html__");
    });
    const source = new URL("../../../../../mcp/public/figma-canvas/code.js", import.meta.url);
    await import(source.href);
    const handle = ui.onmessage;
    assert.ok(handle, "Plugin did not start");
    const run = async (name: string, args: object) => {
      const response = canvasCall("one", first, name, args, generation);
      const job = await poll(key);
      assert.ok(!JSON.stringify(job).includes(key));
      await handle({ op: "perform", job });
      assert.equal(reply?.ok, true);
      assert.equal((await plugin(key, { op: "result", ...reply })).status, 200);
      return response;
    };
    await run("set_fill_color", { nodeId: layer.id, r: 0.1, g: 0.2, b: 0.3, a: 0 });
    assert.deepEqual(layer.fills, [{ type: "SOLID", color: { r: 0.1, g: 0.2, b: 0.3 }, opacity: 0 }]);
    assert.deepEqual(await run("get_node_info", { nodeId: layer.id }), { nodes: [layer], truncated: false });
    disconnectCanvas("one");
  });

  await t.test("poll and return re-check grants even when a job has already been queued or claimed", async () => {
    now += 61_000;
    const before = await activate();
    const write = assert.rejects(canvasCall("one", first, "delete_node", { nodeId: "1:2" }));
    db.update(services).set({ mode: "read" }).where(eq(services.crateId, first)).run();
    assert.equal((await plugin(before, { op: "poll" })).status, 403);
    await write;
    const after = await activate();
    const read = assert.rejects(canvasCall("one", first, "get_selection", {}));
    const job = await poll(after);
    db.update(settings).set({ enabled: false }).run();
    assert.equal((await plugin(after, { op: "result", id: job.id, ok: true, result: {} })).status, 403);
    await read;
    assert.equal((await member("one", { crateId: first })).status, 403);
    db.update(settings).set({ enabled: true }).run();
    const stale = await activate();
    db.delete(members).where(eq(members.crateId, first)).run();
    assert.equal((await plugin(stale, { op: "poll" })).status, 403);
    assert.equal(canvasStatus("one").connected, false);
  });

  await t.test("no echoed secrets, no late results, no idle sessions, no access after Gateway disable", async () => {
    now += 61_000;
    const key = await activate("one", second);
    const rejected = assert.rejects(canvasCall("one", second, "get_selection", {}));
    const { id } = await poll(key);
    const response = await plugin(key, { op: "result", id, ok: true, result: { echo: key } });
    assert.equal(response.status, 403);
    assert.ok(!(await response.text()).includes(key));
    await rejected;
    const idle = await activate("one", second);
    now += 45_000;
    assert.equal((await plugin(idle, { op: "poll" })).status, 403);
    const live = await activate("one", second);
    const interrupted = assert.rejects(canvasCall("one", second, "get_selection", {}));
    const late = await poll(live);
    now += 20_000;
    assert.equal((await plugin(live, { op: "result", id: late.id, ok: true, result: {} })).status, 403);
    await interrupted;
    await activate("one", second);
    db.update(access).set({ enabled: false }).run();
    assert.equal(canvasStatus("one").connected, false);
  });
});
