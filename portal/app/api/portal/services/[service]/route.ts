import { admin, json } from "@/lib/flatcode/admin";
import "@/lib/openclaw/services"; // registers plugins
import {
  getManagedMcpService,
  isServiceEnabled,
  setServiceEnabled,
  isServiceHidden,
  setServiceHidden,
} from "@/lib/openclaw/managed-mcp";
import { db, schema } from "@/lib/db/client";
import { randomUUID } from "node:crypto";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Tenant-level service controls. Admin-only.
 *
 *   GET   /api/portal/services/<service>
 *     → { ok, service, enabled }
 *   PATCH /api/portal/services/<service>
 *     body: { enabled: boolean }
 *     → { ok, enabled, sync: { provisioned: [...userIds], deprovisioned: [...] } }
 *
 * The PATCH atomically writes the tenant flag AND syncs every user — if
 * we just enabled the service, every user with creds in the vault gets
 * their per-user MCP provisioned. If we disabled, every per-user MCP for
 * this service comes down. RBAC deny-lists recompute as a side effect.
 */

export async function GET(
  req: Request,
  { params }: { params: Promise<{ service: string }> },
) {
  const { service } = await params;
  const actor = await admin(req);
  if (actor instanceof Response) return actor;

  const svc = getManagedMcpService(service);
  if (!svc)
    return json({ error: "Unknown service." }, 404);
  const [enabled, hidden] = await Promise.all([
    isServiceEnabled(service),
    isServiceHidden(service),
  ]);
  return json({ ok: true, service, enabled, hidden });
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ service: string }> },
) {
  const { service } = await params;
  const actor = await admin(req);
  if (actor instanceof Response) return actor;

  const svc = getManagedMcpService(service);
  if (!svc)
    return json({ error: "Unknown service." }, 404);

  const body = (await req.json().catch(() => ({}))) as {
    enabled?: boolean;
    hidden?: boolean;
  };
  if (!body || (typeof body.enabled !== "boolean" && typeof body.hidden !== "boolean")) {
    return json({ error: "Specify whether to enable or hide the service." }, 400);
  }

  // `hidden` is a UI-only visibility toggle (admin Settings page) — no
  // provisioning. `enabled` is the tenant on/off that provisions/deprovisions.
  if (typeof body.hidden === "boolean") {
    try {
      await setServiceHidden(service, body.hidden);
    } catch {
      return json({ error: "Failed to update visibility." }, 502);
    }
    await db.insert(schema.auditLog).values({
      id: randomUUID(),
      actorUserId: actor,
      action: `service.${service}.${body.hidden ? "hide" : "show"}`,
      targetUserId: null,
      metadata: { hidden: body.hidden },
    });
  }

  let sync;
  if (typeof body.enabled === "boolean") {
    try {
      sync = await setServiceEnabled(service, body.enabled);
      sync.skipped = sync.skipped.map(({ userId }) => ({ userId, reason: "Setup incomplete." }));
    } catch {
      return json({ error: "Failed to sync this service." }, 502);
    }
    await db.insert(schema.auditLog).values({
      id: randomUUID(),
      actorUserId: actor,
      action: `service.${service}.${body.enabled ? "enable" : "disable"}`,
      targetUserId: null,
      metadata: {
        provisioned: sync.provisioned,
        deprovisioned: sync.deprovisioned,
        skipped: sync.skipped,
      },
    });
  }

  return json({
    ok: true,
    enabled: body.enabled,
    hidden: body.hidden,
    sync,
  });
}
