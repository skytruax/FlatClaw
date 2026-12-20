import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, beforeEach, mock, test } from "node:test";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemberKeyList } from "@/components/flatcrates/MemberDevices";

const origin = "https://portal.invalid";
const grant = { enabled: true, modelIds: ["short"], defaultModelId: "short", services: [],
  instructions: "private instructions", workspaceIds: [], weeklyTokenLimit: null };
let store: typeof import("../db/client");
let access: typeof import("./access");
let memberKeys: typeof import("./member-keys").memberKeys;
let allowed = true;
let duringCheck: (() => void) | undefined;

before(async () => {
  process.env.PORTAL_DB_PATH = ":memory:";
  process.env.PORTAL_SECRETS_KEY = randomBytes(32).toString("hex");
  process.env.PORTAL_PUBLIC_URL = origin;
  process.env.PORTAL_GATEWAY_TOKEN = "unused";
  process.env.FLATCLAW_GATEWAY_MODE = "shared";
  store = await import("../db/client");
  const { db, schema } = store;
  migrate(db, { migrationsFolder: "./lib/db/migrations" });
  for (const id of ["admin", "one", "two", "unassigned"]) db.insert(schema.users).values({
    id, email: `${id}@example.invalid`, role: id === "admin" ? "admin" : "user", passwordHash: "unused",
    agentId: id === "unassigned" ? null : id,
  }).run();
  access = await import("./access");
  ({ memberKeys } = await import("./member-keys"));
  const { saveCatalog } = await import("./catalog");
  const settings = await import("../settings/inference");
  settings.saveInferenceSettings({ url: "https://private.invalid/v1", apiKey: "server-key", api: "openai-completions",
    modelId: "upstream", contextWindow: 4096, maxOutputTokens: 512 });
  assert.equal(saveCatalog("admin", { models: [{ id: "short", name: "Short", upstream: "upstream",
    context: 4096, output: 512, places: 1, images: false }], spaces: [] }), null);
  const { getGatewayClient } = await import("../openclaw/adapter");
  mock.method(getGatewayClient(), "call", async (method: string, params: { agentId?: string }) => {
    if (method === "config.get") {
      const blob = { agents: { entries: { one: {}, two: {} } } };
      settings.applyInferenceSettings(blob, settings.openClawInferenceSettings());
      return { parsed: blob };
    }
    assert.equal(method, "models.list");
    assert.equal(params.agentId, "one");
    duringCheck?.();
    return { models: [{ provider: "openai", id: "upstream", manualSelectionAllowed: allowed }] };
  });
});

beforeEach(() => {
  allowed = true;
  duringCheck = undefined;
  access.saveAccess("one", "admin", grant);
});

after(() => {
  mock.restoreAll();
  store.db.$client.close();
});

async function call(method: string, body?: object, userId = "one", headers: Record<string, string> = {}) {
  const req = new Request(`${origin}/api/portal/me/keys?userId=two&agentId=two`, {
    method, body: JSON.stringify(body), headers: { origin, "Content-Type": "application/json", ...headers },
  });
  const result = await memberKeys(req, userId || undefined);
  assert.match(result.headers.get("cache-control")!, /no-store/);
  return result;
}

test("requires a live session and same-origin JSON, including DELETE", async () => {
  for (const id of ["", "deleted"]) assert.equal((await call("GET", undefined, id)).status, 401);
  for (const method of ["POST", "DELETE"]) {
    for (const value of ["", "null", "https://other.invalid"]) {
      assert.equal((await call(method, {}, "one", { origin: value })).status, 403);
    }
    assert.equal((await call(method, {}, "one", { "sec-fetch-site": "cross-site" })).status, 403);
    assert.equal((await call(method, {}, "one", { "Content-Type": "text/plain" })).status, 415);
  }
});

test("rejects invalid input, delegation and self-grants", async () => {
  assert.equal((await call("POST")).status, 400);
  assert.equal((await call("POST", {}, "one", { "Content-Length": "9000000" })).status, 413);
  for (const body of [{ label: "   " }, { label: "A".repeat(81) }, { label: "A", userId: "two" },
    { label: "A", enabled: true }, { label: "A", expiresAt: "2001-01-01T00:00:00Z" }]) {
    assert.equal((await call("POST", body)).status, 400);
  }
  assert.equal((await call("DELETE", { id: "0123456789", userId: "two" })).status, 400);
});

test("requires enabled Gateway, assigned agent and live model, even across a slow policy check", async () => {
  access.saveAccess("unassigned", "admin", grant);
  const id = access.createKey("one", "admin", "Existing", null).split("_")[1];
  const issue = (user = "one") => call("POST", { label: "Laptop" }, user);
  assert.equal((await issue("two")).status, 403);
  assert.equal((await issue("unassigned")).status, 403);
  allowed = false;
  assert.equal((await issue()).status, 403);
  assert.equal((await call("DELETE", { id })).status, 200);
  assert.equal((await (await call("GET")).json()).model, null);
  allowed = true;
  duringCheck = () => access.saveAccess("one", "admin", { ...grant, enabled: false });
  assert.equal((await issue()).status, 403);
  const disabled = access.createKey("one", "admin", "Lost device", null).split("_")[1];
  assert.equal((await call("DELETE", { id: disabled })).status, 200);
  assert.equal(access.revokeKey("one", "admin", id), false);
});

test("only issues for the owner, never lists a secret, preserves admin revocation and audits both operations", async () => {
  const { db, schema } = store;
  const other = access.createKey("two", "admin", "Other device", null).split("_")[1];
  const created = await call("POST", { label: " Laptop " });
  assert.equal(created.status, 201);
  const { key, keys } = await created.json();
  assert.match(key, /^flatcode_[a-f0-9]{10}_[\w-]{43}$/);
  const id = key.split("_")[1];
  assert.equal(access.deviceUser(id)?.userId, "one");
  const row = db.select().from(schema.flatcodeKeys).where(eq(schema.flatcodeKeys.id, id)).get()!;
  assert.equal(row.createdBy, "one");
  const listed = await (await call("GET")).json();
  assert.deepEqual(listed, { model: "Short", models: [{ name: "Short", preferred: true, source: "SGLang or compatible endpoint" }], keys });
  assert.deepEqual(keys.find((k: { id: string }) => k.id === id), { id, label: "Laptop", revokedAt: null, lastUsedAt: null, expiresAt: null });
  assert.doesNotMatch(JSON.stringify(listed), /flatcode_|Other device|secretHash|server-key|private|upstream/);
  assert.equal((await call("DELETE", { id: other })).status, 404);
  assert.equal((await call("DELETE", { id })).status, 200);
  assert.equal((await call("DELETE", { id })).status, 404);
  assert.equal(access.deviceUser(id), null);
  assert.equal(access.revokeKey("two", "admin", other), true);
  const events = db.select().from(schema.auditLog).where(eq(schema.auditLog.actorUserId, "one")).all();
  assert.deepEqual(events.filter(e => (e.metadata as {id?:string})?.id === id).map(e => [e.action, e.targetUserId]), [["flatcode.key.created", "one"], ["flatcode.key.revoked", "one"]]);
  assert.ok(!JSON.stringify([events, row]).includes(key.slice(20)));
});

test("renders member controls only for a valid model and active device", () => {
  const key = { id: "1234567890", label: "Laptop", revokedAt: null, expiresAt: null, lastUsedAt: null };
  const render = (model: string | null) => renderToStaticMarkup(createElement(MemberKeyList, { initial: { model,
    models: model ? [{ name: model, preferred: true, source: "Synthetic passthrough", locked: "max" }] : [],
    keys: [key, { ...key, id: "0123456789", label: "Old", revokedAt: "2000-01-01T00:00:00Z" }] } }));
  assert.match(render("Short"), /New key.*Short.*Revoke Laptop/);
  assert.match(render("Short"), /Key issued.*Starting model: Short.*Reasoning locked: max/);
  assert.doesNotMatch(render("Short"), /Revoke Old|\/admin\//);
  assert.doesNotMatch(render(null), /New key/);
  assert.match(render(null), /Revoke Laptop/);
});
