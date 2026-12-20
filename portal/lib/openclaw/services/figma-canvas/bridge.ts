import { createHash, randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db/client";
import { crateId as cratePattern } from "@/lib/flatcode/crates";
import { canvasOperation } from "./catalog";

const minute = 60_000;
const idle = 45_000;
const commandLifetime = 20_000;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

// One snapshot, including the revision: removing and re-adding the same
// membership or upgrading a read grant must not revive an old session.
function grant(userId: string, crateId: string) {
  if (!userId || !cratePattern.test(crateId)) return;
  const { users, flatcodeAccess: access, flatCrates: crates, flatCrateMembers: members,
    flatCrateServices: services, serviceSettings: settings } = schema;
  const row = db.select({ mode: services.mode, revision: crates.revision, workspace: crates.name,
    member: users.email, agent: users.agentId, hidden: settings.hidden, changed: settings.updatedAt })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .innerJoin(access, eq(access.userId, users.id))
    .innerJoin(crates, eq(crates.id, members.crateId))
    .innerJoin(services, eq(services.crateId, members.crateId))
    .innerJoin(settings, eq(settings.service, services.service))
    .where(and(eq(members.userId, userId), eq(members.crateId, crateId), eq(services.service, "figma_canvas"),
      eq(settings.enabled, true), eq(access.enabled, true))).get();
  if (!row?.agent || (row.mode !== "read" && row.mode !== "write")) return;
  return { ...row, version: JSON.stringify([row.revision, row.mode, row.agent, row.changed]) };
}

type Binding = { userId: string; crateId: string; version: string; expiresAt: number };
type Job = ReturnType<typeof canvasOperation> & {
  id: string; deadline: number; claimed: boolean;
  finish: (result?: unknown) => void;
};
type Session = Binding & {
  key: string; updatedAt: number; lastSeen: number; active: boolean; job?: Job;
};

// Next can load a route and the MCP handler in separate module bundles.
// Share only ephemeral state in the single tenant Node process. A restart
// drops all grants and commands. No disk, global listener or shared channel.
function newStore() {
  return { codes: new Map<string, Binding>(), sessions: new Map<string, Session>(),
    limits: new Map<string, { until: number; count: number }>(), lastPair: 0 };
}
const root = globalThis as typeof globalThis & { flatclawFigmaCanvas?: ReturnType<typeof newStore> };
const store = root.flatclawFigmaCanvas ??= newStore();

export class CanvasError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
const denied = () => new CanvasError(403, "This Figma Canvas pairing is not available.");
const limited = () => new CanvasError(429, "Too many requests. Try again in a minute.");

function limit(key: string, count: number) {
  const bucket = store.limits.get(key);
  if (!bucket || bucket.until <= Date.now()) store.limits.set(key, { until: Date.now() + minute, count: 1 });
  else if (++bucket.count > count) throw limited();
}

function revoke(session: Session) {
  store.sessions.delete(session.key);
  session.job?.finish();
}

function expired(session: Session) {
  const now = Date.now();
  return session.expiresAt <= now || session.lastSeen + idle <= now || (session.job && session.job.deadline <= now);
}

function sweep(userId?: string, crateId?: string) {
  const matches = (binding: Binding) => binding.userId === userId && (crateId === undefined || crateId === binding.crateId);
  for (const [key, code] of store.codes) if (matches(code) || code.expiresAt <= Date.now()) store.codes.delete(key);
  for (const session of store.sessions.values()) if (matches(session) || expired(session)) revoke(session);
  for (const [key, bucket] of store.limits) if (bucket.until <= Date.now()) store.limits.delete(key);
}

export function disconnectCanvas(userId: string, crateId?: string): void {
  sweep(userId, crateId);
}

export function issueCode(userId: string, crateId: string) {
  limit(`issue:${userId}`, 5);
  const current = grant(userId, crateId);
  if (!current || current.hidden) throw denied();
  sweep(userId, crateId);
  if (store.codes.size >= 256) throw limited();
  const code = `fc_canvas_pair_${randomBytes(24).toString("base64url")}`;
  const expiresAt = Date.now() + 5 * minute;
  store.codes.set(hash(code), { userId, crateId, version: current.version, expiresAt });
  return { code, expiresAt };
}

function pair(key: string) {
  const code = store.codes.get(key);
  store.codes.delete(key); // synchronous, one use even under concurrent redemption
  if (!code || code.expiresAt <= Date.now()) throw denied();
  const { userId, crateId, version } = code;
  const current = grant(userId, crateId);
  if (!current || current.hidden || current.version !== version) throw denied();
  sweep(userId, crateId);
  if (store.sessions.size >= 256) throw limited();
  const token = `fc_canvas_session_${randomBytes(32).toString("base64url")}`;
  const now = Date.now(), expiresAt = now + 60 * minute;
  const updatedAt = store.lastPair = Math.max(store.lastPair + 1, now);
  const session = { key: hash(token), userId, crateId, version, expiresAt, active: false, updatedAt, lastSeen: now };
  store.sessions.set(session.key, session);
  return { token, expiresAt, workspace: current.workspace, member: current.member, mode: current.mode };
}

function live(session: Session) {
  const current = grant(session.userId, session.crateId);
  if (expired(session) || current?.version !== session.version || (session.job?.write && current.mode !== "write")) {
    revoke(session);
    return;
  }
  return current;
}

export function canvasStatus(userId: string, crateId?: string): { connected: boolean; updatedAt?: number; identity?: string } {
  let updatedAt = 0;
  for (const session of store.sessions.values()) {
    if (session.userId === userId && (crateId === undefined || session.crateId === crateId) && live(session) && session.active) {
      updatedAt = Math.max(updatedAt, session.updatedAt);
    }
  }
  return updatedAt ? { connected: true, updatedAt, identity: "Paired Figma plugin" } : { connected: false };
}

export function canvasArgs(name: string, args: unknown): Record<string, unknown> {
  return canvasOperation(name, args).args;
}

export async function canvasCall(userId: string, crateId: string, name: string, args: unknown, expectedUpdatedAt?: number): Promise<unknown> {
  const command = canvasOperation(name, args);
  const session = Array.from(store.sessions.values()).find(s => s.userId === userId && s.crateId === crateId);
  if (!session?.active || (expectedUpdatedAt !== undefined && expectedUpdatedAt !== session.updatedAt)) throw denied();
  const current = live(session);
  if (!current || (command.write && current.mode !== "write")) throw denied();
  if (session.job) throw new CanvasError(409, "Figma Canvas is busy.");
  const deadline = Math.min(Date.now() + commandLifetime, session.expiresAt);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => revoke(session), deadline - Date.now());
    session.job = { ...command, id: randomBytes(16).toString("hex"), claimed: false, deadline,
      finish(result) {
        clearTimeout(timer);
        delete session.job;
        if (result === undefined) reject(new Error("Figma operation interrupted. Check the document before retrying."));
        else resolve(result);
      },
    };
  });
}

const id = z.string().regex(/^[0-9a-f]{32}$/);
const message = z.union([
  z.strictObject({ op: z.literal("pair") }),
  z.strictObject({ op: z.literal("disconnect") }),
  z.strictObject({ op: z.literal("poll") }),
  z.strictObject({ op: z.literal("result"), id, ok: z.literal(false) }),
  z.strictObject({ op: z.literal("result"), id, ok: z.literal(true), result: z.record(z.string(), z.unknown()) }),
]);

// No caller-provided user, crate, endpoint or command is accepted here. Check
// the bearer before reading a large body, then re-check the grant after it.
export async function pluginRequest(authorization: string, read: (maxBytes: number) => Promise<unknown>) {
  const token = /^Bearer (fc_canvas_(?:pair_[\w-]{32}|session_[\w-]{43}))$/.exec(authorization)?.[1];
  const key = hash(token ?? "");
  const session = store.sessions.get(key);
  if (!session) {
    // No trusted peer address is available in Next. Failed guesses must not
    // exhaust a legitimate member's redemption quota.
    if (!store.codes.has(key)) {
      limit("invalid", 120);
      throw denied();
    }
    limit(`redeem:${key}`, 5);
  } else {
    limit(`plugin:${key}`, 150);
  }
  const parsed = message.safeParse(await read(session?.job?.claimed ? 2 * 1024 * 1024 : 1024));
  if (!parsed.success) throw new CanvasError(400, "Invalid plugin message.");
  const data = parsed.data;
  if (!session && data.op === "pair") return pair(key);
  if (!session || store.sessions.get(key) !== session || data.op === "pair") throw denied();
  if (data.op === "disconnect") {
    revoke(session);
    return { disconnected: true };
  }
  if (!live(session)) throw denied();
  const { job } = session;
  if (data.op === "poll") {
    session.active = true;
    session.lastSeen = Date.now();
    if (!job || job.claimed) return { job: null };
    job.claimed = true; // a lost response is never redelivered, including writes
    return { job: { id: job.id, name: job.name, args: job.args, ttlMs: job.deadline - Date.now() } };
  }
  if (!job?.claimed || job.id !== data.id) throw denied();
  if (data.ok && /fc_canvas_(pair|session)_/.test(JSON.stringify(data.result))) {
    revoke(session);
    throw denied();
  }
  session.lastSeen = Date.now();
  job.finish(data.ok ? data.result : undefined);
  return { received: true };
}
