import { admin, json } from "@/lib/flatcode/admin";
import { browserAuth, browserCallback } from "@/lib/credentials/oauth-browser";
import "@/lib/openclaw/services"; // register plugins
import { getManagedMcpService } from "@/lib/openclaw/managed-mcp";
import {
  setOauthApp,
  readOauthApp,
  readOauthAppStatus,
  deleteOauthApp,
} from "@/lib/credentials/oauth-app";
import { db, schema } from "@/lib/db/client";
import { randomUUID } from "node:crypto";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Tenant-level OAuth app configuration. Admin-only.
 *
 *   GET    /api/portal/services/<service>/oauth-app
 *     → { ok, configured, clientId, redirectUri, updatedAt }
 *
 *   PATCH  /api/portal/services/<service>/oauth-app
 *     body: { clientId, clientSecret, redirectUri }
 *     → { ok, configured: true }
 *
 *   DELETE /api/portal/services/<service>/oauth-app
 *     → { ok: true }   (removes the app, not individual user grants)
 *
 * Each plugin that uses OAuth (gmail, slack, notion, …) has exactly one row
 * here. The client_secret is encrypted at rest. The redirect URI must
 * match what the OAuth provider's app is registered with — typically
 * `<portal-base>/api/portal/oauth/<service>/callback`.
 */

export async function GET(
  req: Request,
  { params }: { params: Promise<{ service: string }> },
) {
  const actor = await admin(req);
  if (actor instanceof Response) return actor;
  const { service } = await params;
  const oauth = browserAuth(getManagedMcpService(service));
  if (!oauth) return json({ error: "Unknown OAuth service." }, 404);
  const status = await readOauthAppStatus(service);
  return json({
    ok: true,
    service,
    provider: oauth.provider,
    providerLabel: oauth.providerLabel,
    scopes: oauth.scopes,
    configured: status.configured,
    clientId: status.clientId,
    redirectUri: status.redirectUri,
    updatedAt: status.updatedAt,
  });
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ service: string }> },
) {
  const actor = await admin(req);
  if (actor instanceof Response) return actor;
  const { service } = await params;
  if (!browserAuth(getManagedMcpService(service))) return json({ error: "Unknown OAuth service." }, 404);
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return json({ error: "Invalid form." }, 400);
  const clientId = typeof body.clientId === "string" ? body.clientId.trim() : "";
  const redirectUri =
    typeof body.redirectUri === "string" ? body.redirectUri.trim() : "";
  const clientSecretRaw =
    typeof body.clientSecret === "string" ? body.clientSecret.trim() : "";

  if (!/^[\x21-\x7e]{1,512}$/.test(clientId) || clientId.includes(":") ||
      !redirectUri || redirectUri !== browserCallback(req, service).redirectUri) {
    return json({ error: "Enter a client ID and the exact callback URL on this Portal." }, 400);
  }
  if ((body.clientSecret !== undefined && typeof body.clientSecret !== "string") ||
      !/^[\x21-\x7e]{0,4096}$/.test(clientSecretRaw)) {
    return json({ error: "Enter the OAuth client secret as a single value." }, 400);
  }

  // If the secret is omitted on PATCH, preserve the existing one (rotation
  // of clientId / redirectUri without re-supplying the secret is a common
  // operator action).
  let clientSecret = clientSecretRaw;
  if (!clientSecret) {
    const existing = await readOauthApp(service);
    if (!existing) {
      return json({ error: "Client secret required for initial configuration." }, 400);
    }
    clientSecret = existing.clientSecret;
  }

  await setOauthApp(service, { clientId, clientSecret, redirectUri });

  await db.insert(schema.auditLog).values({
    id: randomUUID(),
    actorUserId: actor,
    action: `service.${service}.oauth-app.set`,
    targetUserId: null,
    metadata: { secretRotated: clientSecretRaw !== "" },
  });

  return json({ ok: true, configured: true });
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ service: string }> },
) {
  const actor = await admin(req);
  if (actor instanceof Response) return actor;
  const { service } = await params;
  if (!browserAuth(getManagedMcpService(service))) return json({ error: "Unknown OAuth service." }, 404);
  await deleteOauthApp(service);
  await db.insert(schema.auditLog).values({
    id: randomUUID(),
    actorUserId: actor,
    action: `service.${service}.oauth-app.delete`,
    targetUserId: null,
    metadata: null,
  });
  return json({ ok: true });
}
