import { json } from "@/lib/flatcode/admin";
import { canConnect, memberService, serviceActor } from "@/lib/credentials/service-access";
import { revokeCapabilityToken } from "@/lib/oauth/capability-tokens";
import "@/lib/openclaw/services"; // ensure plugins are registered
import {
  getManagedMcpService,
  provisionManagedMcpForUser,
  deprovisionManagedMcpForUser,
  isServiceEnabled,
  seedRoleToolAccessForUser,
} from "@/lib/openclaw/managed-mcp";
import { db, schema } from "@/lib/db/client";
import { randomUUID } from "node:crypto";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Generic admin API for the per-user "service connection" pattern (form auth).
 *
 *   GET    /api/portal/users/<userId>/services/<service>
 *     → { ok, service, status: { connected, identity, ... } }
 *   POST   /api/portal/users/<userId>/services/<service>
 *     ONLY for plugins where `auth.kind === "form"`. OAuth-kind plugins
 *     return 400 with a redirect hint to /services/<svc>/oauth/start.
 *     body: the service's auth.fields shape (keyed by field.name)
 *     → { ok, provisioned: { serverName } | null }
 *   DELETE /api/portal/users/<userId>/services/<service>
 *     → { ok: true }
 *
 * The route delegates to the plugin descriptor for everything that varies
 * by service:
 *   - the credential validator (descriptor.auth.fields)
 *   - the vault writer (descriptor.setCredential)
 *   - the status reader (descriptor.readStatus)
 *   - the vault deleter (descriptor.deleteCredential)
 *
 * Provisioning + deprovisioning are 100% generic — the dispatcher in
 * `managed-mcp.ts` mints capability tokens, registers `mcp.servers.<name>`,
 * and recomputes RBAC deny lists. No per-service code in this file.
 */

/** Coerce a payload field into the type the descriptor declares. */
function coerceField(
  raw: unknown,
  fieldType: "text" | "secret" | "url" | "number" | "boolean",
): unknown {
  if (raw === undefined || raw === null) return undefined;
  switch (fieldType) {
    case "number":
      if (typeof raw === "number") return raw;
      if (typeof raw === "string" && raw.trim() !== "") return Number(raw);
      return undefined;
    case "boolean":
      if (typeof raw === "boolean") return raw;
      if (raw === "true" || raw === "on" || raw === "1") return true;
      if (raw === "false" || raw === "off" || raw === "0") return false;
      return raw;
    default:
      return typeof raw === "string" ? raw : undefined;
  }
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ userId: string; service: string }> },
) {
  const { userId, service } = await params;
  const guard = await serviceActor(req, userId);
  if (guard instanceof Response) return guard;
  const svc = getManagedMcpService(service);
  if (!svc || (!guard.isAdmin && !await canConnect(guard, userId, svc))) return json({ error: "Unavailable service." }, 404);

  const status = await svc.readStatus(userId);
  const authShape =
    svc.auth.kind === "form"
      ? { kind: "form" as const, fields: svc.auth.fields }
      : {
          kind: "oauth" as const,
          provider: svc.auth.provider,
          providerLabel: svc.auth.providerLabel,
          scopes: svc.auth.scopes,
        };
  return json({
    ok: true,
    service: {
      service: svc.service,
      label: svc.label,
      emoji: svc.emoji ?? null,
      description: svc.description,
      auth: authShape,
    },
    status,
  });
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ userId: string; service: string }> },
) {
  const { userId, service } = await params;
  const guard = await serviceActor(req, userId);
  if (guard instanceof Response) return guard;
  const svc = getManagedMcpService(service);
  if (!svc || !await canConnect(guard, userId, svc)) return json({ error: "Unavailable service." }, 403);
  if (svc.auth.kind !== "form" || !svc.setCredential) return json({ error: "Use browser authorization." }, 400);

  const fields = new Set(svc.auth.fields.map((f) => f.name));
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some((key) => !fields.has(key))) return json({ error: "Invalid credentials form." }, 400);
  const payload: Record<string, unknown> = {};
  for (const f of svc.auth.fields) {
    const coerced = coerceField(body[f.name], f.type);
    if (coerced !== undefined) payload[f.name] = coerced;
    else if (f.defaultValue !== undefined) payload[f.name] = f.defaultValue;
  }
  // Required-field check.
  for (const f of svc.auth.fields) {
    const required = f.required ?? true;
    if (!required) continue;
    const v = payload[f.name];
    if (v === undefined || v === "" || v === null) {
      return json({ error: `field '${f.name}' is required` }, 400);
    }
  }

  if (svc.remoteToken && (typeof payload.token !== "string" || !/^[\x21-\x7e]{1,8192}$/.test(payload.token.trim()))) {
    return json({ error: "Invalid MCP access token." }, 400);
  }
  try {
    await svc.setCredential(userId, payload);
  } catch {
    return json({ error: "Could not verify or save the credentials. Check the account, permissions and service settings." }, 400);
  }

  // The per-user MCP only goes up if the tenant admin has enabled this
  // service. Otherwise the credential sits in the vault waiting for an
  // admin enable, which will then trigger a sync that picks this user up.
  let provisioned: { serverName: string } | null = null;
  let serviceEnabled = false;
  let provisionError: string | null = null;
  try {
    serviceEnabled = await isServiceEnabled(svc.service);
    if (serviceEnabled && !svc.crateOnly) {
      const r = await provisionManagedMcpForUser(svc.service, userId);
      if (!r) throw new Error("No agent");
      provisioned = { serverName: r.serverName };
      // The role on the form may have changed (read-only → read-write):
      // rewrite this user's role-derived tool denies from the new role now,
      // not only on the next tenant-wide sync. (2026-10-07: a user connected
      // read-only then re-connected read-write kept every write tool denied.)
      if (typeof svc.roleDeniedGroups === "function") await seedRoleToolAccessForUser(userId);
    }
  } catch {
    provisionError = "Ask your administrator to check the service settings and sync your agent.";
    console.warn(`[services/${svc.service}] provisioning failed after saving credentials`);
  }

  // Audit. We log payload field NAMES but not values — secrets must never
  // hit the audit log.
  await db.insert(schema.auditLog).values({
    id: randomUUID(),
    actorUserId: guard.actorId,
    action: `service.${svc.service}.credentials.set`,
    targetUserId: userId,
    metadata: {
      fields: Object.keys(payload),
      tenantEnabled: serviceEnabled,
      provisioned: !!provisioned,
    },
  });

  return json({
    ok: true,
    provisioned,
    tenantEnabled: serviceEnabled,
    provisionError,
    note: provisionError
      ? `Credentials saved, but setup failed. ${provisionError}`
      : !serviceEnabled
        ? "Credentials saved; the per-user MCP will be provisioned automatically once an admin enables this service tenant-wide."
        : null,
  });
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ userId: string; service: string }> },
) {
  const { userId, service } = await params;
  const guard = await serviceActor(req, userId);
  if (guard instanceof Response) return guard;
  const svc = getManagedMcpService(service);
  // Owners can remove their own credentials even after losing membership.
  if (!svc || (!guard.isAdmin && !memberService(svc))) return json({ error: "Unavailable service." }, 403);
  // A remote bearer also lives in the agent's registered MCP server. Do
  // not claim disconnection while that server may still have the token.
  try {
    if (!svc.crateOnly) await deprovisionManagedMcpForUser(svc.service, userId);
    if (typeof svc.roleDeniedGroups === "function") await seedRoleToolAccessForUser(userId); // drops the stale role denies
  } catch {
    if (svc.remoteToken) {
      return json({ error: "The agent did not confirm removal. Disable the service, revoke the token at its source and retry." }, 502);
    }
    console.warn(`[services/${svc.service}] deprovision failed; revoking access locally`);
    await revokeCapabilityToken(userId, svc.capabilityScope);
  }
  await svc.deleteCredential(userId);

  await db.insert(schema.auditLog).values({
    id: randomUUID(),
    actorUserId: guard.actorId,
    action: `service.${svc.service}.credentials.delete`,
    targetUserId: userId,
    metadata: null,
  });

  return json({ ok: true });
}
