import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db/client";
import { accessFor, createKey, deviceRows, policy, revokeKey, saveAccess } from "@/lib/flatcode/access";
import { admin, json } from "@/lib/flatcode/admin";
import { catalog, spaces } from "@/lib/flatcode/catalog";
import { connectedServices, serviceChoices } from "@/lib/flatcode/connections";
import { modelRoutes, userModelChoices, validReasoning } from "@/lib/flatcode/model-policy";
import { weeklyUsage } from "@/lib/flatcode/usage";

type Context = { params: Promise<{ userId: string }> };
const newDevice = z.strictObject({
  label: z.string().trim().min(1).max(80), expiresAt: z.iso.datetime().nullish(),
});
const assignment = z.strictObject({ modelIds: policy.shape.modelIds.min(1), defaultModelId: policy.shape.defaultModelId, reasoning: policy.shape.reasoning });

async function handle(req: Request, { params }: Context) {
  const actor = await admin(req);
  if (actor instanceof Response) return actor;
  const { userId } = await params;
  const { users, flatcodeKeys: keys } = schema;
  const user = db.select({ agentId: users.agentId }).from(users).where(eq(users.id, userId)).get();
  if (!user) return json({ error: "No such user." }, 404);
  const body = req.method === "GET" ? undefined : await req.json().catch(() => null);
  const owner = { userId, agentId: user.agentId };
  // Issuing and revoking a key must not depend on a running agent or model server.
  if (req.method === "DELETE") {
    const key = z.strictObject({ id: z.string().regex(/^[a-f0-9]{10}$/) }).safeParse(body);
    if (!key.success || !revokeKey(userId, actor, key.data.id)) return json({ error: "No active key with that ID." }, 404);
    return json({ ok: true });
  }
  if (req.method === "POST") {
    if (!user.agentId) return json({ error: "Provision an OpenClaw agent before issuing a key." }, 409);
    if (!accessFor(userId).enabled) return json({ error: "Enable access before issuing a key." }, 409);
    const parsed = newDevice.safeParse(body);
    if (!parsed.success) return json({ error: "Provide a label and an optional expiry date." }, 400);
    const expiry = parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null;
    if (expiry && expiry.getTime() <= Date.now()) return json({ error: "Choose a future expiry date." }, 400);
    return json({ key: createKey(userId, actor, parsed.data.label, expiry) }, 201);
  }
  const saved = accessFor(userId);
  const unsupported = () => json({ error: "Select a supported reasoning level for each assigned model." }, 400);
  if (req.method === "PATCH" || req.method === "PUT") {
    // An older editor must not silently clear a newer reasoning lock.
    if (body && Array.isArray(body.modelIds) && body.reasoning === undefined && saved.reasoning) {
      body.reasoning = Object.fromEntries(Object.entries(saved.reasoning).filter(([id]) => body.modelIds.includes(id)));
    }
    if (Array.isArray(body?.modelIds) && body.modelIds.includes("default") && !saved.modelIds.includes("default")) {
      return json({ error: "Choose a model from the catalog, not an inherited default." }, 400);
    }
  }
  if (req.method === "PATCH") {
    const input = assignment.safeParse(body);
    if (!input.success || !input.data.modelIds.includes(input.data.defaultModelId)) return json({ error: "Select models and star an assigned default." }, 400);
    const { routes, problem } = await modelRoutes(owner, input.data.modelIds);
    if (problem || routes.length !== input.data.modelIds.length) {
      return json({ error: problem ?? "The agent cannot use every selected model. Reopen the model list." }, 409);
    }
    if (!validReasoning(routes, input.data.reasoning)) return unsupported();
    // Preserve concurrent changes to device access, limits, connections and folders.
    saveAccess(userId, actor, { ...accessFor(userId), ...input.data });
    return json({ ok: true });
  }
  if (req.method === "PUT") {
    const input = policy.safeParse(body);
    if (!input.success) return json({ error: "Select an assigned default model and a valid weekly limit." }, 400);
    const data = input.data;
    if (data.enabled || Object.keys(data.reasoning ?? {}).length && !saved.enabled) {
      const { routes, problem } = await modelRoutes(owner, data.modelIds);
      if (problem || routes.length !== data.modelIds.length) {
        return json({ error: problem ?? "Select only models allowed by this OpenClaw agent. Refresh the list and try again." }, 409);
      }
      if (!validReasoning(routes, data.reasoning)) return unsupported();
    }
    const services = data.enabled && user.agentId && data.services.length ? await connectedServices(userId) : [];
    if (data.enabled && data.services.some((id) => !services.some((s) => s.id === id))) {
      return json({ error: "Connect the service for this user and enable it in the Portal first." }, 409);
    }
    const models = catalog(), folders = spaces();
    if (data.modelIds.some((id) => id !== "default" && !models.some((m) => m.id === id)) || data.workspaceIds.some((id) => !folders.some((s) => s.id === id))) {
      return json({ error: "The catalog has changed. Reload the user page." }, 409);
    }
    saveAccess(userId, actor, data);
    return json({ ok: true });
  }
  return json({
    ...await userModelChoices(owner, saved), used: weeklyUsage(userId), spaces: spaces(),
    hasAgent: Boolean(user.agentId),
    ...(user.agentId ? await serviceChoices(userId, true) : { services: [], setup: [] }),
    keys: db.select({ id: keys.id, label: keys.label, expiresAt: keys.expiresAt, lastUsedAt: keys.lastUsedAt,
      lastPanel: keys.lastPanel, revokedAt: keys.revokedAt }).from(keys).where(and(deviceRows, eq(keys.userId, userId))).all(),
  });
}

export { handle as GET, handle as PUT, handle as PATCH, handle as POST, handle as DELETE };
