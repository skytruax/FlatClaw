import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, beforeEach, describe, it, mock } from "node:test";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type { ConfigBlob } from "../openclaw/agent-roster";
import { takePlace } from "./places";

const endpoint = "https://provider.invalid/v1";
const tenant = { url: `${endpoint}/`, modelId: "private/main", contextWindow: 4096, maxOutputTokens: 512, apiKey: randomBytes(24).toString("hex") };
const privateValues = new RegExp(`provider\\.invalid|private/|${tenant.apiKey}`);
const small = { id: "short", name: "Short", upstream: "private/fast", context: 1024, output: 128, images: false, places: 1 };
const models = [small, { ...small, id: "also-short" }, {
  ...small, id: "long", name: "Long", upstream: "private/large", context: 8192, output: 1024, images: true,
}];
const access = {
  modelIds: models.map((m) => m.id), defaultModelId: "short", enabled: true,
  services: [], workspaceIds: [], instructions: "", weeklyTokenLimit: null,
};
const usage = { prompt_tokens: 100, prompt_tokens_details: { cached_tokens: 32 }, completion_tokens: 16 };
const marker = "UNSTORED_PROMPT";
const answer = "UNSTORED_ANSWER";
const chat = { model: "short", messages: [{ role: "user", content: marker }] };
const metadata = { model: small.upstream, id: "private/response", system_fingerprint: endpoint, provider: tenant.apiKey };
const response = () => Response.json({
  ...metadata, choices: [{ message: { role: "assistant", content: answer, ...metadata }, finish_reason: "stop" }], usage,
}, { headers: { "x-internal": endpoint } });
const sse = (body: BodyInit) => new Response(body, { headers: { "Content-Type": "text/event-stream" } });
const event = (data: object) => `data: ${JSON.stringify({ ...metadata, ...data })}\r\n\r\n`;

let route: typeof import("@/app/api/flatcode/v1/openai/[...path]/route");
let database: typeof import("@/lib/db/client");
let auth: typeof import("./access");
let settings: typeof import("@/lib/settings/inference");
let weeklyUsage: typeof import("./usage").weeklyUsage;
let first: string, second: string, other: string;
let provider: () => Response;
let calls: Request[];
let policy: "allow" | "deny" | "missing" | "unavailable" | "mismatch" | "agent-removed" | "offline" = "allow";

before(async () => {
  process.env.PORTAL_DB_PATH = ":memory:";
  process.env.PORTAL_SECRETS_KEY = "test".repeat(10);
  process.env.FLATCLAW_GATEWAY_MODE = "shared";
  process.env.FLATCLAW_PRIVATE_MODEL_ID = "private/local";
  process.env.FLATCLAW_PRIVATE_INFERENCE_URL = "http://local.invalid/v1";
  process.env.FLATCLAW_PRIVATE_INFERENCE_API_KEY = "local-test-only";
  process.env.FLATCLAW_PRIVATE_CONTEXT_WINDOW = "8192";
  process.env.FLATCLAW_PRIVATE_MAX_OUTPUT_TOKENS = "256";
  delete process.env.PROD_INFERENCE_API_KEY;
  delete process.env.PROD_INFERENCE_API;
  database = await import("@/lib/db/client");
  const { db, schema } = database;
  migrate(db, { migrationsFolder: "./lib/db/migrations" });
  auth = await import("./access");
  settings = await import("@/lib/settings/inference");
  ({ weeklyUsage } = await import("./usage"));
  route = await import("@/app/api/flatcode/v1/openai/[...path]/route");
  const { saveCatalog } = await import("./catalog");
  const { getGatewayClient } = await import("../openclaw/adapter");
  mock.method(getGatewayClient(), "call", async (method: string, params: { agentId?: string; view?: string }) => {
    if (policy === "offline") throw new Error(tenant.apiKey);
    const config = settings.openClawInferenceSettings();
    const blob: ConfigBlob = { agents: { entries: policy === "agent-removed" ? {} : { one: {}, two: {} } } };
    settings.applyInferenceSettings(blob, config);
    if (method === "config.get") {
      if (policy === "mismatch") return { parsed: JSON.parse(JSON.stringify(blob).replace("local.invalid", "elsewhere.invalid")) };
      return { parsed: blob };
    }
    assert.equal(method, "models.list");
    assert.equal(params.view, "provider-config");
    assert.ok(params.agentId === "one" || params.agentId === "two");
    return { models: [
      ...models.map(m => ({ provider: "openai", id: m.upstream, manualSelectionAllowed: true })),
      ...["hf:Amazon-FMR/Ergo", "hf:moonshotai/Kimi-K3.1-Pro"].map(id => ({ provider: "openai", id, manualSelectionAllowed: policy === "allow" })),
      { provider: "flatclaw-private", id: "private/local", available: policy !== "unavailable",
        manualSelectionAllowed: policy === "missing" ? undefined : policy !== "deny" },
    ] };
  });
  for (const id of ["one", "two"]) {
    db.insert(schema.users).values({ id, email: `${id}@example.invalid`, passwordHash: "unused", agentId: id }).run();
  }
  assert.equal(saveCatalog("one", { models: [...models, { ...small, id: "local", upstream: "private/local", provider: "flatclaw-private", context: 8192, output: 1024 }], spaces: [] }), null);
  first = auth.createKey("one", "one", "Panel", null);
  second = auth.createKey("one", "one", "Desktop", null);
  other = auth.createKey("two", "one", "Panel", null);
  auth.saveAccess("two", "one", { ...access, modelIds: ["long"], defaultModelId: "long" });
  mock.method(globalThis, "fetch", async (url: URL, options: RequestInit) => {
    calls.push(new Request(url, options));
    return provider();
  });
});

after(() => mock.restoreAll());

beforeEach(() => {
  policy = "allow";
  database.db.delete(database.schema.flatcodeUsage).run();
  auth.saveAccess("one", "one", access);
  settings.saveInferenceSettings(tenant);
  calls = [];
  provider = response;
});

function send(body?: object | string, key = first, signal?: AbortSignal, path = body ? "chat/completions" : "models") {
  const request = new Request(`https://portal.invalid/api/flatcode/v1/openai/${path}`, {
    method: body ? "POST" : "GET", headers: {
      authorization: `Bearer ${key}`, "x-flatcode-panel": "7.9.3", "x-flatcode-device": "example", "x-other": marker,
      "content-type": "application/json",
    }, body: typeof body === "string" ? body : JSON.stringify(body), signal,
  });
  return (body ? route.POST : route.GET)(request, { params: Promise.resolve({ path: path.split("/") }) });
}

async function error(res: Response, status: number, code: string) {
  assert.equal(res.status, status);
  const text = await res.text();
  assert.equal(JSON.parse(text).error.code, code);
  assert.doesNotMatch(text, privateValues);
  assert.ok(!text.includes(marker));
  if (status === 429) assert.ok(Number(res.headers.get("retry-after")) > 0);
}

const rows = () => database.db.select().from(database.schema.flatcodeUsage).all();

describe("FlatCode and FlatCoworker Chat Completions", () => {
  it("imports only tool-capable Synthetic models without a key and pins each user to their assigned upstream", async (t) => {
    const { syntheticModels } = await import("./synthetic");
    const { catalog, saveCatalog } = await import("./catalog");
    const { GET } = await import("@/app/api/flatcode/v1/session/route");
    const original = catalog().filter(m => m.id !== "default");
    const oldAccess = auth.accessFor("two");
    t.after(() => {
      auth.saveAccess("one", "one", access);
      auth.saveAccess("two", "one", oldAccess);
      settings.saveInferenceSettings(tenant);
      assert.equal(saveCatalog("one", { models: original, spaces: [] }), null);
    });
    const url = settings.SYNTHETIC_URL;
    const syntheticKey = randomBytes(24).toString("hex");
    const ergo = "hf:Amazon-FMR/Ergo", kimi = "hf:moonshotai/Kimi-K3.1-Pro";
    assert.throws(() => settings.saveInferenceSettings({ url, modelId: ergo }), /Synthetic API key/);
    assert.equal(settings.readInferenceSettings().apiKey, tenant.apiKey);
    const configured = settings.saveInferenceSettings({ url, apiKey: syntheticKey, modelId: ergo, contextWindow: 16384 });
    const item = { id: ergo, display_name: "Ergo", input_modalities: ["text"], output_modalities: ["text"],
      context_length: 524288, max_output_length: 65536, supported_features: ["tools"] };
    provider = () => Response.json({ data: [item, { ...item, id: kimi, input_modalities: ["text", "image"] },
      { ...item, id: "other", supported_features: [] }, item, { id: "invalid" }] });
    const choices = await syntheticModels(configured);
    assert.equal(calls[0].url, `${url}/models`);
    assert.equal(calls[0].headers.has("authorization"), false);
    assert.deepEqual(choices.map(m => [m.id, m.passthrough, m.images, m.context, m.output]), [
      ["ergo", "synthetic", false, 16384, 8192], ["kimi", "synthetic", true, 16384, 8192],
    ]);
    assert.equal(saveCatalog("one", { models: [...original, ...choices], spaces: [] }), null);
    provider = response;
    for (const [id, device, alias, upstream, denied] of [["one", first, "ergo", ergo, "kimi"], ["two", other, "kimi", kimi, "ergo"]]) {
      const rule = alias === "ergo" ? { level: "max" as const, locked: true } : { level: "high" as const, locked: false };
      auth.saveAccess(id, "one", { ...access, modelIds: [alias], defaultModelId: alias, reasoning: { [alias]: rule } });
      const session = await GET(new Request("https://portal.invalid/api/flatcode/v1/session", {
        headers: { authorization: `Bearer ${device}`, "x-flatcode-panel": "7.9.3", "x-flatcode-device": "test" },
      }));
      const text = await session.text();
      assert.equal(session.status, 200);
      assert.ok(!text.includes(syntheticKey) && !text.includes(url) && !text.includes(upstream));
      assert.equal(JSON.parse(text).config.model, `flatclaw/${alias}`);
      assert.deepEqual(JSON.parse(text).reasoning, { [alias]: {
        levels: rule.locked ? ["max"] : ["low", "high", "max"], default: rule.level, locked: rule.locked,
      } });
      assert.deepEqual(Object.keys(JSON.parse(text).config.provider.flatclaw.models), [alias]);
      assert.deepEqual((await (await send(undefined, device)).json()).data.map((m: { id: string }) => m.id), [alias]);
      await error(await send({ ...chat, model: denied }, device), 403, "model_not_allowed");
      const result = await send({ ...chat, model: alias }, device);
      assert.equal((await result.json()).model, alias);
      const sent = calls.at(-1)!;
      assert.equal(sent.url, `${url}/chat/completions`);
      assert.equal(sent.headers.get("authorization"), `Bearer ${syntheticKey}`);
      const forwarded = await sent.json();
      assert.equal(forwarded.model, upstream);
      assert.equal(forwarded.reasoning_effort, rule.level);
      assert.equal(weeklyUsage(id), 84);
      assert.equal((await send({ ...chat, model: alias, reasoning_effort: "low" }, device)).status, 200);
      assert.equal((await calls.at(-1)!.json()).reasoning_effort, rule.locked ? "max" : "low");
      if (!rule.locked) await error(await send({ ...chat, model: alias, reasoning_effort: "medium" }, device), 400, "invalid_reasoning");
    }
    policy = "deny";
    await error(await send({ ...chat, model: "ergo" }), 403, "model_not_allowed");
    policy = "allow";
    const changed = settings.saveInferenceSettings({ url: endpoint, modelId: ergo });
    assert.equal(changed.apiKey, null);
    assert.ok(!settings.openClawInferenceSettings().additionalModels?.some(m => m.id === kimi));
    await error(await send({ ...chat, model: "ergo" }), 502, "upstream_error");
    assert.equal(calls.length, 5);
  });

  it("authenticates, lists only assigned aliases, and refuses other routes and models locally", async () => {
    await error(await send(chat, "invalid"), 401, "unknown_key");
    const listed = await (await send()).text();
    assert.doesNotMatch(listed, privateValues);
    assert.deepEqual(JSON.parse(listed).data.map((m: { id: string }) => m.id), access.modelIds);
    assert.equal((await (await send(undefined, other)).json()).data.length, 1);
    await error(await send(chat, first, undefined, "responses"), 404, "not_found");
    await error(await send(chat, other), 403, "model_not_allowed");
    await error(await send({ ...chat, model: marker }), 403, "model_not_allowed");
    assert.equal(rows()[0].refused, 1);
    assert.ok(!JSON.stringify(rows()).includes(marker));
    assert.equal(calls.length, 0);
  });

  it("routes only through the selected OpenClaw provider, even if the primary is unavailable", async () => {
    auth.saveAccess("one", "one", { ...access, modelIds: ["short", "local"] });
    const local = { ...chat, model: "local", provider: "openai", api_key: marker, baseURL: endpoint };
    assert.equal((await send(local)).status, 200);
    assert.equal(calls[0].url, "http://local.invalid/v1/chat/completions");
    assert.equal(calls[0].headers.get("authorization"), "Bearer local-test-only");
    assert.deepEqual(await calls[0].json(), { messages: chat.messages, stream: false, model: "private/local", max_tokens: 256 });
    assert.equal((await send(chat)).status, 200);
    assert.equal(calls[1].headers.get("authorization"), `Bearer ${tenant.apiKey}`);
    assert.equal(weeklyUsage("one"), 168);
    assert.equal(weeklyUsage("two"), 0);
    provider = () => new Response(null, { status: 503 });
    await error(await send(local), 502, "upstream_error");
    assert.equal(calls.length, 3);
    assert.equal(calls[2].url, calls[0].url);
    settings.saveInferenceSettings({ ...tenant, url: null });
    provider = response;
    assert.equal((await send(local)).status, 200);
    assert.equal(calls[3].url, calls[0].url);
  });

  it("rechecks native permission and refuses incomplete, stale or unavailable OpenClaw routes", async () => {
    auth.saveAccess("one", "one", { ...access, modelIds: ["short", "local"] });
    for (policy of ["deny", "missing", "unavailable", "mismatch", "agent-removed", "offline"] as const) {
      const list = await send();
      if (policy === "agent-removed" || policy === "offline") await error(list, 503, "inference_unavailable");
      else assert.deepEqual((await list.json()).data.map((m: { id: string }) => m.id), ["short"]);
      const blocked = await send({ ...chat, model: "local" });
      if (policy === "deny" || policy === "missing") await error(blocked, 403, "model_not_allowed");
      else await error(blocked, 502, "upstream_error");
    }
    assert.equal(calls.length, 0);
    assert.equal(rows()[0].refused, 6);
  });

  it("uses only the owning gateway and follows its agent default in per-user mode", async (t) => {
    const { saveGatewayRecord, clientForRecord, deleteGatewayRecord } = await import("../gateways/registry");
    const record = { agentId: "one", userId: "one", stateDir: "/unused", port: 18801, token: "fixture",
      uid: null, gid: null, unixUser: null };
    process.env.FLATCLAW_GATEWAY_MODE = "per-user";
    t.after(async () => {
      process.env.FLATCLAW_GATEWAY_MODE = "shared";
      await deleteGatewayRecord(record.agentId);
    });
    await error(await send(chat), 502, "upstream_error");
    await saveGatewayRecord({ ...record, userId: "two" });
    await error(await send(chat), 502, "upstream_error");
    assert.equal(calls.length, 0);
    await deleteGatewayRecord(record.agentId);
    await saveGatewayRecord(record);
    const blob = { agents: { entries: { one: { model: { primary: "flatclaw-private/private/local" } } } } };
    settings.applyInferenceSettings(blob, settings.openClawInferenceSettings());
    t.mock.method(clientForRecord(record), "call", async (method: string) => method === "config.get" ? { parsed: blob } : {
      models: [{ provider: "flatclaw-private", id: "private/local", manualSelectionAllowed: true }],
    });
    auth.saveAccess("one", "one", { ...access, modelIds: ["default"], defaultModelId: "default" });
    assert.equal((await send({ ...chat, model: "default" })).status, 200);
    assert.equal(calls[0].url, "http://local.invalid/v1/chat/completions");
    assert.equal((await calls[0].json()).model, "private/local");
  });

  it("uses the tenant provider key, filters fields and headers, and keeps text out of storage and logs", async (t) => {
    const logs: unknown[][] = [];
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      t.mock.method(console, method, (...args: unknown[]) => logs.push(args));
    }
    const tools = [{ type: "function", function: { name: "read" } }];
    const res = await send({ ...chat, tools, max_tokens: 999, tool_choice: "auto", seed: 4, n: 99, store: true,
      stream_options: { include_usage: false }, api_key: marker, baseURL: "https://elsewhere.invalid" });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-internal"), null);
    const text = await res.text();
    assert.doesNotMatch(text, privateValues);
    assert.equal(JSON.parse(text).model, "short");
    assert.equal(JSON.parse(text).choices[0].message.content, answer);
    assert.equal(calls[0].url, `${endpoint}/chat/completions`);
    assert.equal(calls[0].redirect, "error");
    assert.equal(calls[0].cache, "no-store");
    assert.equal(calls[0].headers.get("authorization"), `Bearer ${tenant.apiKey}`);
    assert.equal(calls[0].headers.get("x-other"), null);
    assert.deepEqual(await calls[0].json(), { ...chat, model: small.upstream, stream: false, tools, tool_choice: "auto", seed: 4, max_tokens: 128 });
    settings.saveInferenceSettings({ ...tenant, apiKey: null });
    assert.equal((await send({ ...chat, model: "long" })).status, 200);
    assert.equal(calls[1].url, calls[0].url);
    assert.equal(calls[1].headers.get("authorization"), null);
    const next = await calls[1].json();
    assert.equal(next.model, "private/large");
    assert.equal(next.max_tokens, 512);
    for (const value of [marker, answer, first, tenant.apiKey]) {
      assert.ok(!database.db.$client.serialize().includes(value));
      assert.ok(!JSON.stringify(logs).includes(value));
    }
    assert.equal(weeklyUsage("one"), 168);
  });

  it("bounds chunked JSON, context, tools, image sources and output options before fetching", async () => {
    await error(await send("{"), 400, "invalid_request");
    await error(await send("x".repeat(8 * 1024 * 1024 + 1)), 413, "request_too_large");
    await error(await send({ ...chat, tools: ["x".repeat(4096)] }), 413, "context_length_exceeded");
    await error(await send({ ...chat, model: "long", messages: [{ role: "user", content: "y".repeat(16384) }] }), 413, "context_length_exceeded");
    await error(await send({ ...chat, max_completion_tokens: -1 }), 400, "invalid_request");
    const image = (url: string) => [{ role: "user", content: [{ type: "image_url", image_url: { url } }] }];
    const inline = image("data:image/png;base64,AABB");
    await error(await send({ ...chat, messages: inline }), 400, "invalid_request");
    await error(await send({ model: "long", messages: image(endpoint) }), 400, "invalid_request");
    assert.equal(calls.length, 0);
    assert.equal((await send({ model: "long", messages: inline, max_completion_tokens: 999, max_tokens: 31 })).status, 200);
    const body = await calls[0].json();
    assert.equal(body.max_completion_tokens, 31);
    assert.equal(body.max_tokens, undefined);
  });

  it("does not guess a URL or translate the Responses API", async () => {
    settings.saveInferenceSettings({ ...tenant, url: null });
    await error(await send(chat), 502, "upstream_error");
    settings.saveInferenceSettings({ ...tenant, api: "openai-responses" });
    await error(await send(chat), 502, "upstream_error");
    assert.equal(calls.length, 0);
  });

  it("passes deltas immediately and counts cumulative usage once across byte-split UTF-8 and SSE frames", async (t) => {
    let wire!: ReadableStreamDefaultController<Uint8Array>;
    provider = () => sse(new ReadableStream({ start(c) { wire = c; } }));
    const res = await send({ ...chat, stream: true, stream_options: { include_usage: false, extra: true } });
    assert.equal(res.status, 200);
    assert.deepEqual((await calls[0].json()).stream_options, { include_usage: true });
    const reader = res.body!.getReader();
    t.after(() => reader.cancel());
    const firstFrame = event({ choices: [{ delta: { role: "assistant", content: "caf\u00e9" } }] });
    for (const byte of Buffer.from(`: ${endpoint}\r\n\r\n${firstFrame}`)) wire.enqueue(Uint8Array.of(byte));
    const firstText = new TextDecoder().decode((await reader.read()).value);
    assert.ok(firstText.includes("caf\u00e9"));
    assert.ok(firstText.includes('"model":"short"'));
    const tool = { index: 0, id: "call1", type: "function", function: { name: "read", arguments: "{}" } };
    wire.enqueue(Buffer.from(event({ choices: [{ delta: { tool_calls: [tool] }, finish_reason: "tool_calls" }],
      usage: { ...usage, completion_tokens: 8 } })));
    for (const byte of Buffer.from(event({ choices: [], usage }) + "data: [DONE]\n\n")) wire.enqueue(Uint8Array.of(byte));
    wire.close();
    let tail = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      tail += new TextDecoder().decode(value);
    }
    assert.ok(tail.includes("call1"));
    assert.ok(tail.endsWith("data: [DONE]\n\n"));
    assert.doesNotMatch(firstText + tail, privateValues);
    assert.equal(weeklyUsage("one"), 84);
    assert.deepEqual(rows().map((r) => [r.requests, r.inputTokens, r.cachedTokens, r.outputTokens]), [[1, 100, 32, 16]]);
  });

  it("stops the provider on both cancellation paths and frees the place shared by aliases", async () => {
    let closed!: () => void;
    provider = () => sse(new ReadableStream({
      cancel: () => new Promise<void>((resolve) => { closed = resolve; }),
    }));
    const controller = new AbortController();
    const open = await send({ ...chat, stream: true }, first, controller.signal);
    const queued = send({ ...chat, stream: true, model: "also-short" }, second);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(calls.length, 1);
    controller.abort();
    assert.ok(calls[0].signal.aborted);
    assert.match(await open.text(), /upstream_error/);
    const next = await queued;
    assert.equal(next.status, 200);
    const closing = next.body!.cancel();
    assert.ok(calls[1].signal.aborted);
    closed();
    await closing;
    provider = response;
    assert.equal((await send(chat)).status, 200);
    assert.equal(rows().reduce((n, r) => n + r.requests, 0), 3);
  });

  it("returns busy before starting a stream when the queue is full, and removes aborted waiters", async () => {
    const stop = new AbortController();
    const take = () => takePlace(endpoint, small.upstream, 1, stop.signal);
    const release = await take();
    assert.ok(release);
    const waiting = Array.from({ length: 8 }, take);
    try {
      await error(await send({ ...chat, stream: true }), 429, "busy");
      assert.equal(calls.length, 0);
      stop.abort();
      assert.ok((await Promise.all(waiting)).every((r) => r === null));
    } finally {
      release();
    }
    assert.equal((await send(chat)).status, 200);
  });

  it("retries a brief provider 429 and reports longer waits without disclosing the provider response", async () => {
    provider = () => calls.length === 1 ? new Response(marker, { status: 429 }) : response();
    assert.equal((await send(chat)).status, 200);
    assert.equal(calls.length, 2);
    provider = () => new Response(marker, { status: 429, headers: { "Retry-After": "20" } });
    const busy = await send({ ...chat, stream: true });
    await error(busy, 429, "busy");
    assert.equal(busy.headers.get("retry-after"), "20");
    assert.deepEqual(rows().map((r) => [r.requests, r.refused]), [[2, 1]]);
  });

  it("redacts HTTP, network, JSON and mid-stream provider failures", async () => {
    for (const fail of [
      () => new Response(`${endpoint} ${marker}`, { status: 400 }),
      () => { throw new Error(`${tenant.apiKey} ${marker}`); },
      () => new Response(marker),
      () => Response.json({ error: { message: marker }, ...metadata }),
    ]) {
      provider = fail;
      await error(await send(chat), 502, "upstream_error");
    }
    provider = () => sse(event({ error: { message: marker } }));
    const text = await (await send({ ...chat, stream: true })).text();
    assert.match(text, /upstream_error/);
    assert.doesNotMatch(text, privateValues);
    assert.ok(!text.includes(marker));
    assert.equal(weeklyUsage("one"), 0);
    assert.equal(rows()[0].refused, 5);
  });

  it("counts partial output without retaining the text if a stream ends before usage arrives", async () => {
    provider = () => sse(event({ choices: [{ delta: { content: answer } }] }));
    const text = await (await send({ ...chat, stream: true })).text();
    assert.ok(text.includes(answer));
    assert.match(text, /upstream_error/);
    assert.equal(rows()[0].outputTokens, Math.ceil(answer.length / 4));
    assert.ok(rows()[0].inputTokens > 0);
    assert.ok(!database.db.$client.serialize().includes(answer));
  });

  it("sums uncached input plus output across devices and models from Monday UTC, isolating users", async (t) => {
    const now = Date.parse("2026-12-20T23:59:57Z");
    t.mock.method(Date, "now", () => now);
    database.db.insert(database.schema.flatcodeUsage).values([
      { day: "2026-12-13", userId: "one", keyId: first.split("_")[1], modelId: "short", inputTokens: 2000 },
      { day: "2026-12-14", userId: "one", keyId: second.split("_")[1], modelId: "long", inputTokens: 20, cachedTokens: 12 },
      { day: "2026-12-21", userId: "one", keyId: first.split("_")[1], modelId: "short", outputTokens: 2000 },
    ]).run();
    assert.equal(weeklyUsage("one"), 8);
    auth.saveAccess("one", "one", { ...access, weeklyTokenLimit: 92 });
    assert.equal((await send(chat)).status, 200);
    assert.ok((await calls[0].json()).max_tokens < 84);
    assert.equal(weeklyUsage("one"), 92);
    const limited = await send({ ...chat, model: "long" }, second);
    await error(limited, 429, "limit_reached");
    assert.equal(limited.headers.get("retry-after"), "3");
    assert.equal(weeklyUsage("two"), 0);
    assert.equal((await send({ ...chat, model: "long" }, other)).status, 200);
    assert.equal(calls.length, 2);
  });

  it("does not let parallel devices spend the same remaining budget", async () => {
    auth.saveAccess("one", "one", { ...access, weeklyTokenLimit: 128 });
    provider = () => sse(new ReadableStream());
    const active = await send({ ...chat, stream: true });
    await error(await send({ ...chat, model: "long" }, second), 429, "busy");
    assert.equal(calls.length, 1);
    await active.body!.cancel();
    provider = response;
    assert.equal((await send({ ...chat, model: "long" }, second)).status, 200);
  });
});
