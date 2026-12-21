import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { after, before, beforeEach, mock, test } from "node:test";
import { eq, like } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { ListToolsResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import EssentialsPanel from "@/components/services/EssentialsPanel";
import type { ConfigBlob } from "@/lib/openclaw/agent-roster";
import type { EssentialTool } from "./essentials-settings";

const origin = "https://portal.invalid";
const secret = randomBytes(32).toString("hex");
const headers = new Headers({ host: "portal.invalid" });
const names: EssentialTool[] = ["create_pdf", "run_python", "count_text", "summarize_numbers"];
const optIn = { "x-flatclaw-essentials": "1" };
const crate = { "x-flatclaw-workspace": `crate-${randomBytes(16).toString("hex")}` };
const grant = { enabled: true, modelIds: ["small"], defaultModelId: "small", instructions: "", services: [], workspaceIds: [], weeklyTokenLimit: 10 };
const json = { "content-type": "application/json", accept: "application/json, text/event-stream" };
const message = (method: string, params = {}) => JSON.stringify({ jsonrpc: "2.0", id: 5, method, params });
const list = message("tools/list");
const call = (name: string, args: unknown) => message("tools/call", { name, arguments: args });
const count = call("count_text", { text: "private-marker" });
let store: typeof import("../db/client");
let access: typeof import("./access");
let settings: typeof import("@/app/api/portal/settings/essentials/route");
let session: typeof import("@/app/api/flatcode/v1/session/route");
let mcp: typeof import("@/app/api/flatcode/v1/mcp/[service]/route");
let portal: typeof import("@/app/api/portal/me/gateway/[...path]/route");
let key: string;
let agentPresent = true;

before(async () => {
  Object.assign(process.env, { PORTAL_DB_PATH: ":memory:", PORTAL_SECRETS_KEY: randomBytes(32).toString("hex"),
    PORTAL_PUBLIC_URL: origin, AUTH_URL: origin, AUTH_SECRET: secret, PORTAL_GATEWAY_TOKEN: "unused",
    FLATCLAW_GATEWAY_MODE: "shared", FLATCLAW_COMPANY_MCP: "" });
  store = await import("../db/client");
  const { db, schema } = store;
  migrate(db, { migrationsFolder: "./lib/db/migrations" });
  for (const id of ["member", "admin"]) db.insert(schema.users).values({ id, agentId: id, email: `${id}@example.invalid`,
    passwordHash: "unused", role: id === "admin" ? "admin" : "user" }).run();
  db.insert(schema.flatCrates).values({ id: crate["x-flatclaw-workspace"], name: "Reports" }).run();
  mock.method(createRequire(import.meta.url)("next/headers"), "headers", async () => headers);
  access = await import("./access");
  session = await import("@/app/api/flatcode/v1/session/route");
  mcp = await import("@/app/api/flatcode/v1/mcp/[service]/route");
  portal = await import("@/app/api/portal/me/gateway/[...path]/route");
  settings = await import("@/app/api/portal/settings/essentials/route");
  const inference = await import("../settings/inference");
  const { saveCatalog } = await import("./catalog");
  const { getGatewayClient } = await import("../openclaw/adapter");
  inference.saveInferenceSettings({ url: "https://private.invalid/v1", apiKey: "server-only-marker", api: "openai-completions",
    modelId: "upstream", contextWindow: 4096, maxOutputTokens: 512 });
  assert.equal(saveCatalog("admin", { spaces: [], models: [{ id: "small", name: "Small", upstream: "upstream",
    images: false, context: 4096, output: 512, places: 1 }] }), null);
  mock.method(getGatewayClient(), "call", async (method: string) => {
    if (method === "config.get") {
      const blob: ConfigBlob = { agents: { entries: agentPresent ? { member: {} } : {} } };
      inference.applyInferenceSettings(blob, inference.openClawInferenceSettings());
      return { parsed: blob };
    }
    assert.equal(method, "models.list");
    return { models: [{ provider: "openai", id: "upstream", manualSelectionAllowed: true }] };
  });
});

async function signIn(id: string, role = "user") {
  const { encode } = await import("next-auth/jwt");
  const salt = "__Secure-authjs.session-token";
  headers.set("cookie", `${salt}=${await encode({ token: { id, role }, secret, salt })}`);
}

beforeEach(async () => {
  const { db, schema } = store;
  db.delete(schema.portalSettings).where(like(schema.portalSettings.key, "flatcode.essentials.%")).run();
  db.delete(schema.flatcodeUsage).run();
  db.delete(schema.auditLog).run();
  db.insert(schema.flatCrateMembers).values({ userId: "member", crateId: crate["x-flatclaw-workspace"] }).onConflictDoNothing().run();
  db.update(schema.users).set({ role: "admin" }).where(eq(schema.users.id, "admin")).run();
  db.update(schema.users).set({ agentId: "member" }).where(eq(schema.users.id, "member")).run();
  agentPresent = true;
  access.saveAccess("member", "admin", grant);
  key = access.createKey("member", "admin", "Device", null);
  await signIn("member");
});

after(() => {
  mock.restoreAll();
  store.db.$client.close();
});

function late(body: string, act: () => void) {
  return new ReadableStream({ pull(controller) {
    act();
    controller.enqueue(new TextEncoder().encode(body));
    controller.close();
  } }, { highWaterMark: 0 });
}

function device(body?: BodyInit, extra = {}, service = "essentials") {
  const path = body ? `mcp/${service}` : "session";
  const req = new Request(`${origin}/api/flatcode/v1/${path}`, { method: body ? "POST" : "GET", body, duplex: "half", headers: {
    authorization: `Bearer ${key}`, "x-flatcode-panel": "7.9.5", "x-flatcode-device": "fixture", ...json, ...extra,
  } } as RequestInit);
  return body ? mcp.POST(req, { params: Promise.resolve({ service }) }) : session.GET(req);
}

function browser(body?: BodyInit, revision?: string, extra = {}) {
  const path = body ? "mcp/essentials" : "session";
  const method = body ? "POST" : "GET";
  const req = new Request(`${origin}/api/portal/me/gateway/${path}`, { method, body, duplex: "half", headers: {
    origin, "x-flatclaw-account": "member", "x-flatclaw-agent": "member", "x-flatclaw-workspace": "personal",
    ...(revision && { "x-flatclaw-revision": revision }), ...json, ...extra,
  } } as RequestInit);
  return portal[method](req, { params: Promise.resolve({ path: path.split("/") }) });
}

function admin(body?: BodyInit, extra = {}) {
  const method = body ? "PATCH" : "GET";
  return settings[method](new Request(`${origin}/api/portal/settings/essentials`, { method, body, duplex: "half",
    headers: { origin, ...json, ...extra } } as RequestInit));
}

async function rpc(response: Promise<Response>) {
  const res = await response;
  assert.equal(res.status, 200);
  assert.match(res.headers.get("cache-control") ?? "", /no-store/);
  assert.equal(res.headers.get("mcp-session-id"), null);
  const data = await res.json();
  assert.equal(data.id, 5);
  assert.equal(data.jsonrpc, "2.0");
  assert.ok(data.result);
  return data.result;
}

test("only opted-in devices and browser sessions discover built-ins, without expanding installed grants", async () => {
  const legacy = await device();
  const original = await legacy.json();
  assert.deepEqual(original.config.mcp, {});
  assert.equal(original.builtInTools, undefined);
  const cached = { "if-none-match": legacy.headers.get("etag")! };
  assert.equal((await device(undefined, { ...cached, "x-flatclaw-essentials": "true" })).status, 304);
  const current = await device(undefined, { ...cached, ...optIn });
  assert.equal(current.status, 200);
  assert.match(current.headers.get("vary")!, /x-flatclaw-essentials/i);
  const panel = await current.json();
  assert.deepEqual(panel.builtInTools, names);
  assert.deepEqual(panel.config.mcp, { essentials: { type: "remote", url: "${FLATCODE}/mcp/essentials", enabled: true, oauth: false } });
  assert.deepEqual((await (await browser()).json()).config.mcp, panel.config.mcp);
  assert.deepEqual(access.accessFor("member").services, []);
  assert.equal((await device(list, optIn, "other")).status, 403);
  const { panelConfig } = await import("./panel-config");
  const member = { ...access.deviceUser(key.split("_")[1])!, access: { ...grant, services: ["essentials", "mail"] } };
  const installed = [{ id: "essentials", revision: 123 }, { id: "mail" }, { id: "other" }];
  assert.deepEqual(Object.keys(panelConfig(member, [], installed, origin).config.mcp), ["mail"]);
  assert.deepEqual(Object.keys(panelConfig(member, [], installed, origin, ["count_text"]).config.mcp), ["essentials", "mail"]);
});

test("stateless SDK catalog exposes strict inputs and marks only the three calculations automatic", async () => {
  const init = message("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test", version: "1" }, capabilities: {} });
  assert.deepEqual((await rpc(device(init))).capabilities.tools, {});
  const { tools } = ListToolsResultSchema.parse(await rpc(device(list)));
  assert.deepEqual(tools.map(t => t.name), names);
  const expected = [["title", "text"], ["code"], ["text"], ["values"]];
  for (const [i, t] of tools.entries()) {
    assert.deepEqual(t._meta, i === 0 ? undefined : { "flatclaw/automatic": true });
    assert.deepEqual(t.inputSchema.required, expected[i]);
    assert.deepEqual(Object.keys(t.inputSchema.properties!), expected[i]);
    assert.equal(t.inputSchema.additionalProperties, false);
    assert.ok(t.description && t.description.length < 512);
  }
  assert.doesNotMatch(JSON.stringify(tools), /server-only-marker|private.invalid|flatcode_|upstream/);
  const revision = (await browser()).headers.get("x-flatclaw-revision")!;
  assert.deepEqual((await rpc(browser(list, revision))).tools, tools);
  assert.equal((await browser(init, revision)).status, 400);
  assert.equal((await browser(count, revision, { origin: "https://other.invalid" })).status, 403);
  assert.equal((await browser(count)).status, 409);
});

test("renders a private PDF, runs an isolated calculation and returns only bounded text and number summaries", async () => {
  const revision = (await browser()).headers.get("x-flatclaw-revision")!;
  const pdf = await rpc(browser(call("create_pdf", { title: "Report", text: "# Results\nprivate-marker" }), revision));
  const blob = pdf.content[1].resource.blob;
  assert.deepEqual(pdf, { content: [{ type: "text", text: "PDF prepared for local saving." },
    { type: "resource", resource: { uri: "flatclaw://document/report.pdf", mimeType: "application/pdf", blob } }] });
  const bytes = Buffer.from(blob, "base64");
  assert.equal(bytes.toString("base64"), blob);
  assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
  const python = await rpc(device(call("run_python", { code: "import math\nmath.factorial(5)" })));
  assert.deepEqual(python.content, [{ type: "text", text: "120" }]);
  const text = await rpc(device(call("count_text", { text: "a \u00e9\r\n\u{10437}" })));
  assert.deepEqual(JSON.parse(text.content[0].text), { words: 3, characters: 6, lines: 2, bytes: 10 });
  const stats = await rpc(browser(call("summarize_numbers", { values: [7, -3, 2, 4] }), revision));
  assert.deepEqual(JSON.parse(stats.content[0].text), { count: 4, sum: 10, min: -3, max: 7, mean: 2.5, median: 3 });
  const { db, schema } = store;
  assert.deepEqual(db.select().from(schema.flatcodeUsage).all(), []);
  assert.deepEqual(db.select().from(schema.flatcodeApprovals).all(), []);
  assert.doesNotMatch(JSON.stringify(db.select().from(schema.auditLog).all()), /private-marker|factorial|base64/);
});

test("fails closed with safe tool errors for unsupported calls, extra properties, bad data and size limits", async () => {
  for (const request of [call("other", {}), call("constructor", {}), call("create_pdf", { title: "", text: "private-marker" }),
    call("create_pdf", { title: "private-marker", text: "\u4e00" }), call("run_python", { code: "import os # private-marker" }),
    call("run_python", { code: "a".repeat(8001) }), call("count_text", { text: "\u00e9".repeat(32001) }),
    call("count_text", { text: "private-marker", ["__proto__"]: {} }), call("count_text", { text: "a", path: "private-marker" }),
    call("summarize_numbers", { values: ["private-marker"] }), call("summarize_numbers", { values: [] }),
    call("summarize_numbers", { values: Array(1001).fill(1) }), call("summarize_numbers", { values: [1e308, 1e308] })]) {
    const failure = await rpc(device(request));
    assert.equal(failure.isError, true);
    assert.equal(failure.content.length, 1);
    assert.ok(failure.content[0].text);
    assert.doesNotMatch(JSON.stringify(failure), /private-marker|import os|server-only-marker|stack|node_modules/);
  }
  assert.equal((await device(`[${count}]`)).status, 400);
  assert.equal((await device("{private-marker")).status, 400);
  assert.equal((await device(late(" ".repeat(128 * 1024) + list, () => {}))).status, 413);
});

test("admin API requires a live admin and same-origin JSON, including after reading the body", async () => {
  const { db, schema } = store;
  const toggle = JSON.stringify({ tool: "run_python", enabled: false });
  assert.equal((await admin()).status, 403);
  headers.delete("cookie");
  assert.equal((await admin(toggle)).status, 401);
  await signIn("member", "admin");
  assert.equal((await admin(toggle)).status, 403);
  await signIn("admin", "admin");
  assert.equal((await admin(toggle, { origin: "https://other.invalid" })).status, 403);
  assert.equal((await admin(toggle, { "sec-fetch-site": "cross-site" })).status, 403);
  assert.equal((await admin(toggle, { "content-type": "text/plain" })).status, 415);
  assert.equal((await admin(" ".repeat(1025))).status, 413);
  assert.equal((await admin(toggle.replace("run_python", "private-marker"))).status, 400);
  assert.equal((await admin(toggle.replace("false", "0"))).status, 400);
  assert.equal((await admin(late(toggle, () => db.update(schema.users).set({ role: "user" }).where(eq(schema.users.id, "admin")).run()))).status, 403);
  assert.equal((await admin()).status, 403);
  assert.deepEqual(db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "flatcode.essentials")).all(), []);
});

test("admin switches update both revisions and remove tools from discovery and calls without changing legacy sessions", async () => {
  const old = (await device()).headers.get("etag")!;
  const current = await device(undefined, optIn);
  const cached = { ...optIn, "if-none-match": current.headers.get("etag")! };
  const before = (await current.json()).toolRevision;
  const revision = (await browser()).headers.get("x-flatclaw-revision")!;
  await signIn("admin", "admin");
  assert.deepEqual((await (await admin()).json()).enabled, names);
  const disable = (tool: string) => admin(JSON.stringify({ tool, enabled: false }));
  const change = await disable("create_pdf");
  assert.equal(change.status, 200);
  const { enabled } = await change.json();
  assert.deepEqual(enabled, names.slice(1));
  const html = renderToStaticMarkup(createElement(EssentialsPanel, { initial: enabled }));
  assert.match(html, /id="built-in-tools".*href="\/admin\/gateway".*href="\/me\/flatcrates#device-keys"/);
  assert.equal(html.match(/role="switch"/g)?.length, 4);
  assert.equal(html.match(/aria-checked="true"/g)?.length, 3);
  const { db, schema } = store;
  const rows = db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "flatcode.essentials")).all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].actorUserId, "admin");
  assert.deepEqual(rows[0].metadata, { tool: "create_pdf", before: true, enabled: false });
  const next = await device(undefined, cached);
  assert.equal(next.status, 200);
  assert.notEqual((await next.json()).toolRevision, before);
  assert.equal((await device(undefined, { "if-none-match": old })).status, 304);
  assert.equal((await rpc(device(call("create_pdf", { title: "Report", text: "Body" })))).isError, true);
  assert.deepEqual((await rpc(device(list))).tools.map((t: { name: string }) => t.name), enabled);
  await signIn("member");
  assert.equal((await browser(count, revision)).status, 409);
  const fresh = (await browser()).headers.get("x-flatclaw-revision")!;
  assert.notEqual(fresh, revision);
  assert.equal((await rpc(browser(call("create_pdf", { title: "Report", text: "Body" }), fresh))).isError, true);
  await signIn("admin", "admin");
  for (const name of names.slice(1)) assert.equal((await disable(name)).status, 200);
  assert.deepEqual((await (await device(undefined, optIn)).json()).config.mcp, {});
  assert.deepEqual((await rpc(device(list))).tools, []);
  assert.equal((await rpc(device(count))).isError, true);
  assert.equal((await admin(JSON.stringify({ tool: "count_text", enabled: true }))).status, 200);
  assert.equal((await rpc(device(count))).isError, false);
});

test("requires a live key, agent, origin, grant and workspace through dispatch", async () => {
  const { db, schema } = store;
  assert.equal((await device(count, { origin: "https://other.invalid" })).status, 403);
  assert.equal((await device(count, { authorization: "" })).status, 401);
  agentPresent = false;
  assert.equal((await device(count)).status, 403);
  agentPresent = true;
  assert.equal((await rpc(device(count, crate))).isError, false);
  const team = (await browser(undefined, undefined, crate)).headers.get("x-flatclaw-revision")!;
  assert.equal((await browser(count, team)).status, 409);
  assert.equal((await browser(late(count, () => db.delete(schema.flatCrateMembers).run()), team, crate)).status, 403);
  assert.equal((await device(list, crate)).status, 403);
  assert.equal((await device(late(count, () => access.revokeKey("member", "admin", key.split("_")[1])))).status, 403);
  assert.equal((await device(list)).status, 401);
  key = access.createKey("member", "admin", "New", null);
  assert.equal((await device(late(count, () => access.saveAccess("member", "admin", { ...grant, enabled: false })))).status, 403);
  assert.equal((await device(count)).status, 403);
  access.saveAccess("member", "admin", grant);
  assert.equal((await device(late(count, () => db.update(schema.users).set({ agentId: null }).where(eq(schema.users.id, "member")).run()))).status, 403);
  assert.equal((await device(list)).status, 403);
});

test("checks one weekly budget across browser, other keys and FlatCrates, without charging tool calls", async () => {
  const { recordUsage, weeklyUsage } = await import("./usage");
  const other = access.createKey("member", "admin", "Second", null).split("_")[1];
  const account = { day: new Date().toISOString().slice(0, 10), userId: "member", keyId: other, modelId: "small" };
  recordUsage(account, false, { inputTokens: 7, cachedTokens: 2, outputTokens: 3 });
  const revision = (await browser()).headers.get("x-flatclaw-revision")!;
  assert.equal((await rpc(browser(count, revision))).isError, false);
  assert.equal(weeklyUsage("member"), 8);
  recordUsage({ ...account, keyId: access.browserUser("member")!.keyId }, false, { inputTokens: 1, cachedTokens: 0, outputTokens: 1 });
  for (const response of [await device(count, crate), await browser(count, revision)]) {
    assert.equal(response.status, 429);
    assert.ok(Number(response.headers.get("retry-after")) > 0);
    assert.equal((await response.json()).error.code, "limit_reached");
  }
  assert.equal(weeklyUsage("member"), 10);
});
