import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { describe, before, it } from "node:test";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { eq } from "drizzle-orm";

process.env.PORTAL_DB_PATH = ":memory:";
process.env.PORTAL_SECRETS_KEY = randomBytes(32).toString("hex");
process.env.PORTAL_PUBLIC_URL = "https://control.example";
process.env.FLATCLAW_MCP_ORDERS_URL = "https://orders.example/mcp";
delete process.env.FLATCLAW_COMPANY_MCP;

function request(key: string, extra = {}) {
  return new Request("https://control.example/api/flatcode/v1/session", { headers: {
    authorization: `Bearer ${key}`, "x-flatcode-panel": "7.9.3", "x-flatcode-device": "office", ...extra,
  } });
}

describe("FlatClaw device gateway", () => {
  before(async () => {
    const { db, schema } = await import("../db/client");
    migrate(db, { migrationsFolder: "./lib/db/migrations" });
    for (const id of ["admin", "one", "two"]) db.insert(schema.users).values({
      id, email: `${id}@example.org`, passwordHash: "unused", role: id === "admin" ? "admin" : "user", agentId: id,
    }).run();
    const { saveInferenceSettings } = await import("../settings/inference");
    saveInferenceSettings({ url: "http://private-sglang:8000/v1", modelId: "upstream-default", api: "openai-completions",
      apiKey: "only-on-server", contextWindow: 8192, maxOutputTokens: 2048 });
  });

  it("offers opt-in Synthetic aliases only on its Chat Completions endpoint", async () => {
    const { modelPresets, catalogInput, catalog } = await import("./catalog");
    const { readInferenceSettings } = await import("../settings/inference");
    const tenant = readInferenceSettings();
    const synthetic = { ...tenant, url: "https://api.synthetic.new/openai/v1" };
    assert.deepEqual(modelPresets(tenant), []);
    assert.deepEqual(modelPresets({ ...synthetic, api: "openai-responses" }), []);
    const models = modelPresets(synthetic);
    assert.deepEqual(models.map(m => [m.id, m.upstream, m.images, m.context, m.output]), [
      ["ergo", "hf:Amazon-FMR/Ergo", false, 8192, 2048],
      ["kimi", "hf:moonshotai/Kimi-K3.1-Pro", true, 8192, 2048],
    ]);
    assert.ok(catalogInput.safeParse({ models, spaces: [] }).success);
    assert.deepEqual(catalog(), []);
  });

  it("disables by default and checks the live grant, version, expiry and revocation before ETags", async (t) => {
    const { createKey, saveAccess, accessFor, deviceUser, revokeKey } = await import("./access");
    const { GET } = await import("@/app/api/flatcode/v1/session/route");
    const { db, schema } = await import("../db/client");
    const { saveCatalog } = await import("./catalog");
    const { applyInferenceSettings, openClawInferenceSettings } = await import("../settings/inference");
    const { getGatewayClient } = await import("../openclaw/adapter");
    process.env.FLATCLAW_GATEWAY_MODE = "shared";
    let allowed = true;
    t.mock.method(getGatewayClient(), "call", async (method: string, params: {agentId?: string}) => {
      if (method === "config.get") {
        const blob = { agents: { entries: { one: {} } } };
        applyInferenceSettings(blob, openClawInferenceSettings());
        return { parsed: blob };
      }
      assert.equal(params.agentId, "one");
      return { models: ["private-model", "upstream-default"].map(id => ({ provider: "openai", id, manualSelectionAllowed: allowed })) };
    });
    const key = createKey("one", "admin", "Laptop", null);
    const keyId = key.split("_")[1];
    assert.equal((await GET(request(key))).status, 403);
    const model = { id: "fast", name: "Fast", upstream: "private-model", output: 4096, context: 65536, places: 1, images: false };
    assert.equal(saveCatalog("admin", { models: [model], spaces: [] }), null);
    const access = { ...accessFor("one"), enabled: true, defaultModelId: "fast", modelIds: ["fast"] };
    saveAccess("one", "admin", access);
    assert.equal((await GET(request(key, { "x-flatcode-panel": "7.9.0" }))).status, 426);
    assert.equal((await GET(request(key, { "x-flatcode-panel": "7.10.0" }))).status, 200);
    const expired = createKey("one", "admin", "Old", new Date(0));
    assert.equal((await GET(request(expired))).status, 401);
    const response = await GET(request(key));
    assert.equal(response.status, 200);
    const body = await response.json();
    const etag = { "if-none-match": response.headers.get("etag")! };
    assert.doesNotMatch(JSON.stringify(body), /flatcode_|private-|only-on-server|upstream-default/);
    assert.deepEqual(Object.keys(body.config.provider.flatclaw.models), ["fast"]);
    assert.deepEqual(body.config.provider.flatclaw.models.fast.limit, { context: 8192, input: 6144, output: 2048 });
    assert.equal(body.config.model, "flatclaw/fast");
    assert.equal(body.server.approvalsUrl, "https://control.example/me/approvals");
    assert.equal((await GET(request(key, etag))).status, 304);
    allowed = false;
    assert.equal((await GET(request(key, etag))).status, 503);
    allowed = true;
    assert.match(saveCatalog("admin", { models: [{ ...model, upstream: "changed" }], spaces: [] }) ?? "", /Unassign/);
    assert.equal(deviceUser(keyId)?.userId, "one");
    assert.ok(saveCatalog("admin", { models: [], spaces: [] }));
    saveAccess("one", "admin", { ...access, modelIds: ["default"], defaultModelId: "default" });
    const next = await GET(request(key, etag));
    assert.equal(next.status, 200);
    const assigned = (await next.json()).config.provider.flatclaw.models;
    assert.deepEqual(Object.keys(assigned), ["default"]);
    assert.equal(assigned.default.name, "Primary model");
    saveAccess("one", "admin", { ...access, enabled: false });
    assert.equal((await GET(request(key, etag))).status, 403);
    assert.equal(deviceUser(keyId), null);
    saveAccess("one", "admin", access);
    assert.equal(revokeKey("two", "admin", keyId), false);
    assert.equal(revokeKey("one", "admin", keyId), true);
    assert.equal((await GET(request(key, etag))).status, 401);
    assert.equal(deviceUser(keyId), null);
    const stored = db.select().from(schema.flatcodeKeys).where(eq(schema.flatcodeKeys.id, keyId)).get();
    assert.equal(stored?.lastDevice, "office");
    assert.equal(stored?.secretHash.length, 64);
    assert.ok(!JSON.stringify([stored, db.select().from(schema.auditLog).all()]).includes(key.slice(20)));
  });

  it("only advertises the intersection of permitted connections and connected services", async () => {
    const { panelConfig } = await import("./panel-config");
    const { accessFor } = await import("./access");
    const access = { ...accessFor("two"), enabled: true, modelIds: ["fast"], defaultModelId: "fast", services: ["orders", "mail"] };
    const user = { userId: "two", agentId: "agent", name: "Two", keyId: "laptop", access };
    const config = panelConfig(user, [], [{ id: "mail" }, { id: "other" }], "/me/approvals").config;
    assert.deepEqual(Object.keys(config.mcp), ["mail"]);
    assert.equal(config.mcp.mail.url, "${FLATCODE}/mcp/mail");
    const revision = (reviews: string[]) => panelConfig(user, [], [{ id: "mail", revision: 1, reviews }], "/me/approvals");
    assert.notEqual(revision(["send"]).toolRevision, revision([]).toolRevision);
    assert.deepEqual(revision(["send"]).config, revision([]).config);
  });

  it("counts valid keys separately from all devices' weekly usage in the Gateway overview", async () => {
    const { createKey, saveAccess, accessFor, revokeKey } = await import("./access");
    const { gatewayAccounts, recordUsage } = await import("./usage");
    const now = Date.parse("2026-12-18T12:00:00Z");
    const issue = (expiry: Date | null) => createKey("two", "admin", "Private device name", expiry).split("_")[1];
    saveAccess("two", "admin", { ...accessFor("two"), enabled: true, modelIds: ["default", "fast"], defaultModelId: "fast",
      weeklyTokenLimit: 500, instructions: "Private instructions" });
    const active = issue(null), old = issue(null);
    issue(new Date(now));
    issue(new Date(now + 1));
    const charge = (keyId: string, day: string) => recordUsage({ keyId, day, userId: "two", modelId: "default" },
      false, { inputTokens: 100, cachedTokens: 50, outputTokens: 10 });
    charge(active, "2026-12-13");
    charge(active, "2026-12-14");
    charge(old, "2026-12-18");
    charge(active, "2026-12-21");
    revokeKey("two", "admin", old);
    const rows = gatewayAccounts(now);
    assert.equal(rows.length, 3);
    assert.deepEqual(rows.find(row => row.id === "two"), {
      id: "two", email: "two@example.org", enabled: true, modelIds: ["default", "fast"], defaultModelId: "fast", limit: 500, keys: 2, used: 120,
    });
    assert.deepEqual(rows.find(row => row.id === "one")?.modelIds, ["fast"]);
    assert.equal(rows.find(row => row.id === "admin")?.used, null);
  });

  it("seals each company's user token, binds it to its endpoint and renews without a new device key", async () => {
    const { companyService } = await import("../openclaw/services/company.plugin");
    const { db, schema } = await import("../db/client");
    const definition = { id: "orders", name: "Orders", tools: ["list_orders"] };
    const service = companyService(definition);
    const token = randomBytes(32).toString("base64url");
    await service.setCredential!("two", { token });
    assert.equal((await service.readStatus("two")).connected, true);
    assert.ok(!JSON.stringify(db.select().from(schema.serviceCredentials).all()).includes(token));
    assert.equal(await service.remoteToken!("two"), token);
    await assert.rejects(service.remoteToken!("one"));
    await service.setCredential!("two", { token: token + "2" });
    assert.equal(await service.remoteToken!("two"), token + "2");
    process.env.FLATCLAW_MCP_ORDERS_URL = "https://different.example/mcp";
    await assert.rejects(service.remoteToken!("two"));
    assert.equal((await companyService(definition).readStatus("two")).connected, false);
    await service.deleteCredential("two");
    assert.equal((await service.readStatus("two")).connected, false);
  });
});
