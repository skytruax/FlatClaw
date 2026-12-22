import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { and, eq, isNull, notLike } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db/client";
import { cratesFor, groupedServices } from "./crates";
import { personalServices } from "./addon-access";
import { reasoningRules } from "./reasoning";

const { flatcodeAccess, flatcodeKeys, users } = schema;
export const minimumPanel = "7.9.1";
const ids = z.array(z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/)).max(128)
  .refine((values) => new Set(values).size === values.length);
export const policy = z.strictObject({
  enabled: z.boolean(), modelIds: ids, defaultModelId: z.string().max(40),
  reasoning: reasoningRules.optional(),
  services: ids, workspaceIds: ids, instructions: z.string().trim().max(4000),
  weeklyTokenLimit: z.number().int().positive().nullable(),
}).refine((p) => (!p.enabled || p.modelIds.includes(p.defaultModelId)) && Object.keys(p.reasoning ?? {}).every(id => p.modelIds.includes(id)));
export type Access = z.infer<typeof policy>;
export interface GatewayUser {
  crateId?: string;
  crateRevision?: number;
  userId: string;
  agentId: string | null;
  keyId: string;
  name: string;
  access: Access;
}

export function accessFor(userId: string): Access {
  const row = db.select().from(flatcodeAccess).where(eq(flatcodeAccess.userId, userId)).get();
  if (!row) return {
    enabled: false, modelIds: [], defaultModelId: "", services: [],
    workspaceIds: [], weeklyTokenLimit: null, instructions: "",
  };
  const { enabled, modelIds, defaultModelId, services, workspaceIds, weeklyTokenLimit, instructions } = row;
  return { enabled, modelIds, defaultModelId, services, workspaceIds, weeklyTokenLimit, instructions,
    ...(Object.keys(row.reasoning).length && { reasoning: row.reasoning }) };
}

export function audit(actorUserId: string, action: string, targetUserId: string | null, metadata: object) {
  db.insert(schema.auditLog).values({ id: randomUUID(), actorUserId, targetUserId, action, metadata }).run();
}

export function saveAccess(userId: string, actorId: string, access: Access) {
  const values = { ...policy.parse(access), reasoning: access.reasoning ?? {}, updatedAt: new Date(), updatedBy: actorId };
  db.transaction(() => {
    const before = accessFor(userId);
    db.insert(flatcodeAccess).values({ userId, ...values })
      .onConflictDoUpdate({ target: flatcodeAccess.userId, set: values }).run();
    audit(actorId, "flatcode.access", userId, {
      before: { ...before, instructions: undefined }, after: { ...access, instructions: undefined },
      instructionsChanged: before.instructions !== access.instructions,
    });
  });
}

const hash = (secret: string) => createHash("sha256").update(secret).digest();

// Usage and sealed approvals reference flatcode_keys. A browser has an
// accounting identity, not a credential: no secret and no valid device ID.
const browserPrefix = "browser:";
const browserId = (userId: string) => browserPrefix + hash(userId).toString("hex");
export const deviceRows = notLike(flatcodeKeys.id, `${browserPrefix}%`);

export function browserUser(userId: string) {
  return principal({ id: browserId(userId), userId });
}

export function registerBrowserUsage(userId: string) {
  db.insert(flatcodeKeys).values({ id: browserId(userId), userId, label: "Portal browser",
    secretHash: "", createdAt: new Date() }).onConflictDoNothing().run();
}

export function createKey(userId: string, actorId: string, label: string, expiresAt: Date | null) {
  const id = randomBytes(5).toString("hex");
  const secret = randomBytes(32).toString("base64url");
  db.transaction(() => {
    db.insert(flatcodeKeys).values({ id, userId, label, expiresAt, createdBy: actorId,
      createdAt: new Date(), secretHash: hash(secret).toString("hex") }).run();
    audit(actorId, "flatcode.key.created", userId, { id, expiresAt });
  });
  return `flatcode_${id}_${secret}`;
}

export function revokeKey(userId: string, actorId: string, id: string) {
  return db.transaction(() => {
    const changed = db.update(flatcodeKeys).set({ revokedAt: new Date() }).where(and(
      deviceRows, eq(flatcodeKeys.userId, userId), eq(flatcodeKeys.id, id), isNull(flatcodeKeys.revokedAt),
    )).run().changes;
    if (changed) audit(actorId, "flatcode.key.revoked", userId, { id });
    return changed === 1;
  });
}

function activeKey(id: string) {
  const key = db.select().from(flatcodeKeys).where(eq(flatcodeKeys.id, id)).get();
  if (!key || key.revokedAt || (key.expiresAt && key.expiresAt.getTime() <= Date.now())) return null;
  return key;
}

function principal(key: { id: string; userId: string }): GatewayUser | null {
  const access = accessFor(key.userId);
  if (!access.enabled) return null;
  const user = db.select({ name: users.identityName, email: users.email, agentId: users.agentId })
    .from(users).where(eq(users.id, key.userId)).get();
  if (!user) return null;
  return { userId: key.userId, agentId: user.agentId, keyId: key.id, name: user.name || user.email, access };
}

/** Recheck the initiating identity and live policy. Never authenticate a request by ID. */
export function gatewayOwner(keyId: string): GatewayUser | null {
  const key = activeKey(keyId);
  if (key && keyId.startsWith(browserPrefix) && (key.secretHash !== "" || key.id !== browserId(key.userId))) return null;
  return key && principal(key);
}

export function deviceUser(keyId: string): GatewayUser | null {
  return keyId.startsWith(browserPrefix) ? null : gatewayOwner(keyId);
}

export function scopedUser(user: GatewayUser, id?: string | null): GatewayUser | null {
  if (!id || id === "personal") {
    const grouped = groupedServices();
    const legacy = user.access.services.filter(s => !grouped.has(s));
    return { ...user, access: { ...user.access, services: [...new Set([...legacy, ...personalServices(user.userId)])] } };
  }
  const group = cratesFor(user.userId).find(c => c.id === id);
  if (!group) return null;
  return { ...user, crateId: id, crateRevision: group.revision, access: { ...user.access, services: group.services.map(s => s.id) } };
}

export function refused(status: number, code: string, message: string) {
  return Response.json({ error: { type: status === 401 ? "auth" : "policy", code, message } },
    { status, headers: { "Cache-Control": "no-store" } });
}

export function authorize(req: Request): GatewayUser | Response {
  const token = /^Bearer flatcode_([a-f0-9]{10})_([\w-]{43})$/i.exec(req.headers.get("authorization") ?? "");
  const key = token && activeKey(token[1]);
  if (!key || !timingSafeEqual(hash(token[2]), Buffer.from(key.secretHash, "hex"))) {
    return refused(401, "unknown_key", "This key is not valid. Ask your administrator for a new one.");
  }
  const user = principal(key);
  if (!user) return refused(403, "flatcode_off", "Your administrator has disabled FlatClaw Gateway access.");
  const panel = req.headers.get("x-flatcode-panel") ?? "";
  const device = req.headers.get("x-flatcode-device") ?? "";
  const version = panel.split(".").map(Number);
  const diff = minimumPanel.split(".").map((n, i) => version[i] - Number(n)).find((n) => n !== 0);
  if (!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(panel) || (diff ?? 0) < 0) {
    return refused(426, "panel_too_old", "Update your FlatClaw client and reconnect.");
  }
  if (!/^[\w-]{1,80}$/.test(device)) return refused(400, "invalid_device", "The client must provide its device ID.");
  if (!key.lastUsedAt || Date.now() - key.lastUsedAt.getTime() >= 60_000) {
    db.update(flatcodeKeys).set({ lastUsedAt: new Date(), lastPanel: panel, lastDevice: device })
      .where(eq(flatcodeKeys.id, key.id)).run();
  }
  const id = req.headers.get("x-flatclaw-workspace");
  const scoped = id === "" ? null : scopedUser(user, id);
  return scoped ?? refused(403, "workspace_not_allowed", "This FlatCrate is unavailable. Refresh your workspaces.");
}
