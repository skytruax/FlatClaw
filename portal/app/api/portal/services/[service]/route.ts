import { z } from "zod";
import { admin, json } from "@/lib/flatcode/admin";
import { readJson } from "@/lib/flatcode/completion";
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

// Tenant-level service controls. Only `enabled` triggers provisioning.
const change = z.strictObject({ enabled: z.boolean().optional(), hidden: z.boolean().optional() })
  .refine(body => body.enabled !== undefined || body.hidden !== undefined);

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

  if (req.headers.has("sec-fetch-site") && req.headers.get("sec-fetch-site") !== "same-origin") {
    return json({ error: "Use the Portal to make this change." }, 403);
  }
  let input: unknown;
  try {
    input = await readJson(req, 4096);
  } catch (error) {
    return json({ error: "Send the service setting as JSON." }, error instanceof RangeError ? 413 : 400);
  }
  const parsed = change.safeParse(input);
  if (!parsed.success) return json({ error: "Specify whether to enable or hide the service." }, 400);
  const body = parsed.data;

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
