import { and, count, eq, gt, gte, isNull, lt, or, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { deviceRows } from "./access";

const usage = schema.flatcodeUsage;
const DAY = 86_400_000;
const date = (time: number) => new Date(time).toISOString().slice(0, 10);

function week(now: number) {
  const daysSinceMonday = (new Date(now).getUTCDay() + 6) % 7;
  const monday = Math.floor(now / DAY) * DAY - daysSinceMonday * DAY;
  return { start: date(monday), end: monday + 7 * DAY };
}

function weeklyTotals(now: number, userId?: string) {
  const { start, end } = week(now);
  return db.select({
    userId: usage.userId,
    total: sql<number>`sum(${usage.inputTokens} - ${usage.cachedTokens} + ${usage.outputTokens})`.as("tokens"),
  }).from(usage).where(and(userId === undefined ? undefined : eq(usage.userId, userId),
    gte(usage.day, start), lt(usage.day, date(end)))).groupBy(usage.userId);
}

export function weeklyUsage(userId: string): number {
  return weeklyTotals(Date.now(), userId).get()?.total ?? 0;
}

export function gatewayAccounts(now = Date.now()) {
  const { users, flatcodeAccess: access, flatcodeKeys: keys } = schema;
  // Count current keys separately: usage on a revoked key still counts this week.
  const devices = db.select({ userId: keys.userId, active: count().as("active_keys") }).from(keys)
    .where(and(deviceRows, isNull(keys.revokedAt), or(isNull(keys.expiresAt), gt(keys.expiresAt, new Date(now)))))
    .groupBy(keys.userId).as("devices");
  const totals = weeklyTotals(now).as("totals");
  return db.select({
    id: users.id, email: users.email, enabled: access.enabled, modelIds: access.modelIds, defaultModelId: access.defaultModelId,
    limit: access.weeklyTokenLimit, used: totals.total, keys: devices.active,
  }).from(users).leftJoin(access, eq(access.userId, users.id))
    .leftJoin(devices, eq(devices.userId, users.id)).leftJoin(totals, eq(totals.userId, users.id))
    .orderBy(users.email).all();
}

export type Counts = { inputTokens: number; cachedTokens: number; outputTokens: number };
type Account = { userId: string; keyId: string; modelId: string; day: string };

export function recordUsage(account: Account, refused: boolean, counts?: Counts) {
  const { inputTokens = 0, cachedTokens = 0, outputTokens = 0 } = counts ?? {};
  db.insert(usage).values({ ...account, requests: 1, refused: Number(refused), inputTokens, cachedTokens, outputTokens })
    .onConflictDoUpdate({
      target: [usage.day, usage.keyId, usage.modelId],
      set: {
        requests: sql`${usage.requests} + 1`,
        refused: sql`${usage.refused} + ${Number(refused)}`,
        inputTokens: sql`${usage.inputTokens} + ${inputTokens}`,
        cachedTokens: sql`${usage.cachedTokens} + ${cachedTokens}`,
        outputTokens: sql`${usage.outputTokens} + ${outputTokens}`,
      },
    }).run();
}

// One Portal process. Reserve before yielding so two devices cannot both
// spend the last of a user's budget. Only settled counts go into SQLite.
const pending = new Map<string, number>();

export function reserveBudget(userId: string, limit: number | null, input: number, output: number) {
  const now = Date.now();
  const { start, end } = week(now);
  const key = `${start}:${userId}`;
  const held = pending.get(key) ?? 0;
  if (limit !== null) {
    const left = limit - weeklyUsage(userId) - input;
    if (left <= 0) return { denied: "limit_reached", retryAfter: Math.ceil((end - now) / 1000) } as const;
    if (left <= held) return { denied: "busy", retryAfter: 2 } as const;
    output = Math.min(output, left - held);
  }
  const amount = input + output;
  pending.set(key, held + amount);
  return {
    output,
    release() {
      const rest = pending.get(key)! - amount;
      if (rest) pending.set(key, rest);
      else pending.delete(key);
    },
  };
}
