import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db/client";
import { accessFor, createKey, deviceRows, policy, revokeKey } from "./access";
import { json } from "./admin";
import { readJson } from "./completion";
import { liveMember, memberRequest } from "./member-access";
import { modelRoutes, modelSelection } from "./model-policy";
import { modelSource, sourceLabels } from "./model-groups";
import { SYNTHETIC_URL } from "@/lib/settings/inference-config";
import { isDeepStrictEqual } from "node:util";

const create = z.strictObject({
  label: z.string().trim().min(1).max(80).regex(/^[^\p{Cc}\p{Cf}]+$/u),
  expiresAt: z.iso.datetime().nullish(),
});
const revoke = z.strictObject({ id: z.string().regex(/^[a-f0-9]{10}$/) });

function deviceKeys(userId: string) {
  const keys = schema.flatcodeKeys;
  return db.select({ id: keys.id, label: keys.label, expiresAt: keys.expiresAt,
    lastUsedAt: keys.lastUsedAt, revokedAt: keys.revokedAt })
    .from(keys).where(and(deviceRows, eq(keys.userId, userId))).orderBy(desc(keys.createdAt)).all();
}

export async function memberKeys(req: Request, sessionId: string | undefined) {
  const member = memberRequest(req, sessionId, "application/json");
  if (member instanceof Response) return member;
  const { userId, agentId } = member;
  const reading = req.method === "GET" || req.method === "HEAD";
  let body: unknown;
  if (!reading) {
    try {
      body = await readJson(req);
    } catch (error) {
      if (error instanceof RangeError) return json({ error: "Request too large." }, 413);
      if (error instanceof SyntaxError || error instanceof TypeError) return json({ error: "Invalid JSON." }, 400);
      throw error;
    }
  }
  const issue = req.method === "POST" ? create.safeParse(body) : null;
  const remove = req.method === "DELETE" ? revoke.safeParse(body) : null;
  if (issue && !issue.success) return json({ error: "Enter a device name and an optional expiration date." }, 400);
  if (remove && !remove.success) return json({ error: "Select a device key." }, 400);

  const access = policy.safeParse(accessFor(userId)).data;
  const result = !remove && agentId && access?.enabled ? await modelRoutes(member, access.modelIds) : null;
  const selection = access && result && !result.problem ? modelSelection(access, result.routes) : null;
  const models = selection?.routes.map(({ model, url }) => {
    const rule = selection.access.reasoning?.[model.id];
    return {
      name: model.name, preferred: model.id === selection.access.defaultModelId,
      source: sourceLabels[modelSource(model, url === SYNTHETIC_URL)],
      ...(rule?.locked && { locked: rule.level }),
    };
  }) ?? [];
  const model = models.find(m => m.preferred)?.name;
  // A slow gateway check can straddle an administrator disabling access or
  // reassigning the agent. Check again in the same transaction as the audit.
  return db.transaction(() => {
    const current = liveMember(userId);
    if (!current) return json({ error: "Sign in to the Portal." }, 401);
    const latest = policy.safeParse(accessFor(userId)).data;
    const ready = model && current.agentId === agentId && latest?.enabled && isDeepStrictEqual(access, latest);
    if (reading) return json({ model: ready ? model : null, models: ready ? models : [], keys: deviceKeys(userId) });
    if (remove) {
      if (!revokeKey(userId, userId, remove.data.id)) return json({ error: "No active key with that ID." }, 404);
      return json({ keys: deviceKeys(userId) });
    }
    if (!ready) return json({ error: "Ask your administrator to check Gateway access, your agent and default model." }, 403);
    if (!issue) return json({ error: "Unsupported request." }, 405);
    const expiry = issue.data.expiresAt ? new Date(issue.data.expiresAt) : null;
    if (expiry && !(expiry.getTime() > Date.now())) return json({ error: "Choose a future expiration date." }, 400);
    const key = createKey(userId, userId, issue.data.label, expiry);
    return json({ key, keys: deviceKeys(userId) }, 201);
  });
}
