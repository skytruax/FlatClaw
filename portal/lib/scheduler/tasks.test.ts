import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { after, before, beforeEach, mock, test } from "node:test";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { composerToBody } from "@/components/scheduler/ScheduledTaskComposer";

const origin = "https://portal.invalid";
const secret = randomBytes(32).toString("hex");
const headers = new Headers({ host: "portal.invalid" });
const grant = { enabled: true, modelIds: ["fixture"], defaultModelId: "fixture", services: [],
  instructions: "", workspaceIds: [], weeklyTokenLimit: null };
const form = { name: "Report", description: "", instruction: "Summarize my notes.", timezone: "UTC",
  frequency: { kind: "weekly", days: [1, 4], hour: 8, minute: 5 }, thinking: "medium", announce: false } as const;
const job = { id: "first", agentId: "agent-one", name: "Report", enabled: true, sessionTarget: "isolated",
  payload: { kind: "agentTurn", message: form.instruction }, schedule: { kind: "every", everyMs: 60000 },
  createdAtMs: 1000, updatedAtMs: 1200 };
const run = { jobId: job.id, runId: "cron:first:123:cron-slot-v1.example_token", sessionKey: "agent:agent-one:cron:first:run:abc",
  sessionId: "abc", ts: 123, status: "ok", summary: "Report ready" };
const calls: { method: string; args: Record<string, unknown> }[] = [];
let store: typeof import("../db/client");
let access: typeof import("../flatcode/access");
let portal: typeof import("@/app/api/portal/scheduled-tasks/[[...path]]/route");
let device: typeof import("@/app/api/flatcode/v1/scheduled-tasks/[[...path]]/route");
let status: typeof import("@/app/api/portal/scheduled-tasks/status/route");
let key: string;
let entries: object[];
let historyBinding: object;
let during: ((method: string) => void) | undefined;

before(async () => {
  Object.assign(process.env, { PORTAL_DB_PATH: ":memory:", PORTAL_SECRETS_KEY: randomBytes(32).toString("hex"),
    PORTAL_PUBLIC_URL: origin, AUTH_URL: origin, AUTH_SECRET: secret, PORTAL_GATEWAY_TOKEN: "unused", FLATCLAW_GATEWAY_MODE: "shared" });
  store = await import("../db/client");
  const { db, schema } = store;
  migrate(db, { migrationsFolder: "./lib/db/migrations" });
  for (const id of ["admin", "one", "two", "unassigned"]) db.insert(schema.users).values({
    id, email: `${id}@example.invalid`, passwordHash: "unused", role: id === "admin" ? "admin" : "user",
    agentId: id === "unassigned" ? null : `agent-${id}`,
  }).run();
  mock.method(createRequire(import.meta.url)("next/headers"), "headers", async () => headers);
  access = await import("../flatcode/access");
  portal = await import("@/app/api/portal/scheduled-tasks/[[...path]]/route");
  device = await import("@/app/api/flatcode/v1/scheduled-tasks/[[...path]]/route");
  status = await import("@/app/api/portal/scheduled-tasks/status/route");
  const { getGatewayClient } = await import("../openclaw/adapter");
  mock.method(getGatewayClient(), "call", async (method: string, args: Record<string, unknown>) => {
    calls.push({ method, args });
    during?.(method);
    switch (method) {
      case "cron.status": return { enabled: true };
      case "cron.list": return args.offset === 0 ? { hasMore: true, nextOffset: 2, jobs: [
        { ...job, id: "other", agentId: "agent-two" }, { ...job, id: "monitor", declarationKey: "heartbeat:agent-one" },
      ] } : { jobs: [job, { ...job, id: "finished", enabled: false, deleteAfterRun: true,
        schedule: { kind: "at", at: "2020-01-01T00:00:00Z" }, state: { lastRunStatus: "ok" } }] };
      case "cron.add": return { ...job, ...args };
      case "cron.update": return { ...job, id: args.id, ...args.patch as object };
      case "cron.remove": return { removed: true };
      case "cron.run": return { ok: true, enqueued: true, runId: "cron-request.123", processInstanceId: "private" };
      case "cron.runs": return { entries };
      case "cron.history": return { ...historyBinding, messages: [{ role: "system", content: "private" },
        { role: "user", content: "Instructions" }, { role: "assistant", content: [{ type: "thinking", thinking: "private" },
          { type: "toolCall", arguments: { key: "private" } }, { type: "text", text: "The answer" }] },
        { role: "toolResult", content: "private" }], nextCursor: "private" };
      default: throw new Error(`Unexpected RPC ${method}`);
    }
  });
});

async function signIn(id: string, role = "user") {
  const { encode } = await import("next-auth/jwt");
  const salt = "__Secure-authjs.session-token";
  headers.set("cookie", `${salt}=${await encode({ token: { id, role }, secret, salt })}`);
}

beforeEach(async () => {
  calls.length = 0;
  entries = [run];
  historyBinding = {};
  during = undefined;
  await signIn("one");
  access.saveAccess("one", "admin", grant);
  key = access.createKey("one", "admin", "disposable", null);
});

after(() => { mock.restoreAll(); store.db.$client.close(); });

async function request(api: typeof portal | typeof device, method: "GET" | "POST" | "PATCH" | "DELETE", path = "",
  body?: unknown, expected = 200, extra: Record<string, string> = {}) {
  const base = api === portal ? "/api/portal" : "/api/flatcode/v1";
  const auth: Record<string, string> = api === portal ? { origin } : { authorization: `Bearer ${key}`, "x-flatcode-panel": "7.9.3", "x-flatcode-device": "test" };
  const req = new Request(`${origin}${base}/scheduled-tasks${path}`, {
    method, headers: new Headers({ ...(body !== undefined && { "content-type": "application/json" }), ...auth, ...extra }),
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  const route = path.split("?")[0];
  const response = await api[method](req, { params: Promise.resolve({ path: route ? route.slice(1).split("/").map(decodeURIComponent) : undefined }) });
  const result = await response.json();
  assert.equal(response.status, expected, `${method} ${path} ${JSON.stringify(result)}`);
  assert.equal(response.headers.get("cache-control"), "no-store");
  return result;
}

test("Portal requires a current user, same-origin writes and live admin delegation; devices never inherit a role", async () => {
  headers.delete("cookie");
  await request(portal, "GET", "", undefined, 401);
  await signIn("deleted", "admin");
  await request(portal, "GET", "?targetUserId=one", undefined, 401);
  await signIn("one", "admin");
  await request(portal, "GET", "?targetUserId=two", undefined, 403);
  assert.equal((await status.GET()).status, 403);
  await signIn("admin");
  await request(portal, "POST", "/first/run", { targetUserId: "one" }, 403);
  await signIn("admin", "admin");
  await request(portal, "POST", "/first/run", {}, 403, { origin: "https://other.invalid" });
  await request(portal, "DELETE", "/first", undefined, 403, { "sec-fetch-site": "cross-site" });
  await request(portal, "PATCH", "/first", {}, 415, { "content-type": "text/plain" });
  await request(portal, "GET", "?targetUserId=unassigned", undefined, 400);
  access.saveAccess("admin", "admin", grant);
  key = access.createKey("admin", "admin", "admin device", null);
  await request(device, "GET", "?targetUserId=one", undefined, 400);
  await request(device, "POST", "/first/run", { targetUserId: "one" }, 400);
  await request(device, "GET", "", undefined, 403, { "x-flatclaw-workspace": "unassigned" });
  await request(device, "GET", "", undefined, 400, { "x-flatclaw-workspace": "personal" });
  await request(device, "POST", "/first/run", {}, 400, { "x-flatclaw-workspace": "personal" });
  assert.equal(calls.length, 0);
  assert.deepEqual((await request(device, "GET")).tasks, []);
  assert.equal((await status.GET()).status, 200);
  const { tasks } = await request(portal, "GET", "?targetUserId=one");
  assert.deepEqual(tasks.map((t: { id: string }) => t.id), ["first", "finished"]);
  assert.equal(tasks[1].oneOff, true);
});

test("malformed bodies, extra options, wrong segments and duplicate targets never trigger a mutation", async () => {
  for (const api of [portal, device]) {
    for (const body of ["{", false, [], null, 0, { targetUserId: null }, { targetUserId: [] }, { mode: "force" },
      { sessionKey: run.sessionKey }, { runId: run.runId }, { agentId: "agent-two" }, '{"__proto__":{}}']) {
      await request(api, "POST", "/first/run", body, 400);
    }
    await request(api, "DELETE", "/first", { targetUserId: "two" }, 400);
    await request(api, "POST", "/first/run?targetUserId=two", {}, 400);
    await request(api, "GET", "?targetUserId=one&targetUserId=two", undefined, 400);
    await request(api, "GET", "/first/runs?sessionKey=foreign", undefined, 400);
    for (const path of ["/bad%2Fid/runs", "/first/runs/..", "/first/runs/%2Fbad", "/first/runs/", "/first/runs/id/extra"]) {
      await request(api, "GET", path, undefined, 404);
    }
    await request(api, "POST", "/first/run/bad", {}, 404);
    await request(api, "PATCH", "/first/run", { enabled: true }, 404);
    await request(api, "POST", "", { ...form, frequency: { kind: "other" } }, 400);
    await request(api, "POST", "", { ...form, frequency: { kind: "once", at: "2000-01-01T00:00:00Z" } }, 400);
    await request(api, "POST", "", { ...form, payload: { kind: "script" } }, 400);
  }
  assert.equal(calls.length, 0);
});

test("browser composer and desktop requests share isolated schedules, partial edits, retention, enqueue and audit", async () => {
  await signIn("admin", "admin");
  const body = composerToBody({ ...form, frequency: { ...form.frequency, days: [1, 4] } }, "one");
  await request(portal, "POST", "", body);
  assert.deepEqual(calls.at(-1)?.args, { name: "Report", agentId: "agent-one", enabled: true, deleteAfterRun: false,
    schedule: { kind: "cron", expr: "5 8 * * 1,4", tz: "UTC" }, sessionTarget: "isolated", wakeMode: "now",
    payload: { kind: "agentTurn", message: form.instruction, thinking: "medium" }, delivery: { mode: "none" } });
  const once = { kind: "once", at: new Date(Date.now() + 3600000).toISOString() };
  const result = await request(device, "POST", "", { name: "Today", instruction: "Prepare notes.", frequency: once });
  assert.equal(result.task.oneOff, true);
  assert.equal(calls.at(-1)?.args.deleteAfterRun, false);
  await request(portal, "PATCH", "/first", { targetUserId: "one", frequency: once });
  assert.deepEqual(calls.at(-1)?.args.patch, { schedule: { kind: "at", at: once.at }, deleteAfterRun: false });
  await request(device, "PATCH", "/first", { enabled: false });
  assert.deepEqual(calls.at(-1)?.args, { id: "first", patch: { enabled: false } });
  await request(device, "PATCH", "/finished", { name: "Archived report" });
  assert.deepEqual(calls.at(-1)?.args.patch, { name: "Archived report", deleteAfterRun: false });
  await request(device, "PATCH", "/first", { instruction: "Different notes." });
  assert.deepEqual(calls.at(-1)?.args.patch, { payload: { kind: "agentTurn", message: "Different notes." } });
  assert.deepEqual(await request(portal, "POST", "/first/run", { targetUserId: "one" }), { ok: true, ran: false, enqueued: true, reason: null });
  assert.deepEqual(calls.at(-1)?.args, { id: "first", mode: "force" });
  await request(portal, "DELETE", "/first?targetUserId=one");
  const rows = store.db.select().from(store.schema.auditLog).all().filter(r => r.action.startsWith("scheduler."));
  assert.equal(rows.length, 8);
  assert(rows.every(row => row.targetUserId === "one"));
  assert.equal(rows[0].actorUserId, "admin");
  assert.match(JSON.stringify(rows[1].metadata), /desktop/);
  assert.doesNotMatch(JSON.stringify(rows), /notes|private/i);
});

test("ownership checks cover disabled jobs, monitors, foreign runs, exact session bindings and transcript projection", async () => {
  for (const api of [portal, device]) {
    for (const [id, code] of [["other", 403], ["monitor", 404], ["missing", 404]] as const) {
      await request(api, "PATCH", `/${id}`, { enabled: true }, code);
      await request(api, "DELETE", `/${id}`, undefined, code);
      await request(api, "POST", `/${id}/run`, {}, code);
      await request(api, "GET", `/${id}/runs`, undefined, code);
      await request(api, "GET", `/${id}/runs/id`, undefined, code);
    }
    const path = `/first/runs/${encodeURIComponent(run.runId)}`;
    for (const bad of [{ jobId: "other" }, { agentId: "agent-two" }, { sessionId: "different" }, { runId: "cron:other:123" },
      { sessionKey: "agent:agent-two:cron:first:run:abc" }, { sessionKey: "agent:agent-one:cron:other:run:abc" },
      { sessionKey: "agent:agent-one:main" }]) {
      entries = [{ ...run, ...bad }];
      assert.deepEqual((await request(api, "GET", "/first/runs")).runs, []);
      await request(api, "GET", path, undefined, 404);
    }
    for (entries of [[], [run, run], [{ ...run, runId: "other" }], [{ ...run, sessionId: null, sessionKey: null }]]) {
      await request(api, "GET", path, undefined, 404);
    }
    assert(calls.every(c => ["cron.runs", "cron.list"].includes(c.method)));
    entries = [run];
    await request(api, "GET", "/first/runs?limit=1");
    assert.deepEqual(calls.at(-1)?.args, { id: "first", limit: 1, sortDir: "desc" });
    const detail = await request(api, "GET", path);
    assert.deepEqual(detail, { runId: run.runId, messages: [{ role: "user", text: "Instructions" }, { role: "assistant", text: "The answer" }], truncated: true });
    assert.deepEqual(calls.at(-1), { method: "cron.history", args: { id: job.id, runId: run.runId } });
    for (historyBinding of [{ jobId: "other" }, { runId: "different" }, { sessionKey: "agent:agent-two:main" }, { sessionId: "xyz" }]) {
      await request(api, "GET", path, undefined, 404);
    }
    historyBinding = {};
    calls.length = 0;
  }
});

test("revocation during the ownership lookup or transcript fetch blocks the write or result", async () => {
  during = method => { if (method === "cron.list") access.saveAccess("one", "admin", { ...grant, enabled: false }); };
  await request(device, "POST", "/first/run", {}, 403);
  assert(!calls.some(c => c.method === "cron.run"));
  access.saveAccess("one", "admin", grant);
  during = method => { if (method === "cron.history") access.revokeKey("one", "admin", key.split("_")[1]); };
  await request(device, "GET", `/first/runs/${run.runId}`, undefined, 403);
  await request(device, "GET", "", undefined, 401);
  await signIn("admin", "admin");
  during = method => { if (method === "cron.runs") store.db.$client.prepare("UPDATE users SET role = 'user' WHERE id = 'admin'").run(); };
  await request(portal, "GET", "/first/runs?targetUserId=one", undefined, 403);
});
