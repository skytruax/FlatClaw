import { admin, json } from "@/lib/flatcode/admin";
import { browserAppStatus, browserAuth, browserCallback } from "@/lib/credentials/oauth-browser";
import { googleClientId } from "@/lib/credentials/google-oauth";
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
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Grants belong to a client ID, not just the service. Don't strand users or
// let the token bridge reuse an old access token under a different client.
function googleGrantsExist() {
  const tokens = schema.serviceOauthTokens;
  return !!db.select({ id: tokens.id }).from(tokens).where(eq(tokens.service, "google")).get();
}

const disconnectFirst = "Disconnect existing Google Workspace accounts before changing or clearing the client ID. You can rotate the secret for the same client.";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ service: string }> },
) {
  const actor = await admin(req);
  if (actor instanceof Response) return actor;
  const { service } = await params;
  const oauth = browserAuth(getManagedMcpService(service));
  if (!oauth) return json({ error: "Unknown OAuth service." }, 404);
  return json({
    ok: true,
    service,
    provider: oauth.provider,
    providerLabel: oauth.providerLabel,
    scopes: oauth.scopes,
    ...await browserAppStatus(req, service),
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
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "Invalid form." }, 400);
  const clientId = typeof body.clientId === "string" ? body.clientId.trim() : "";
  const { redirectUri } = browserCallback(req, service);
  const clientSecretRaw =
    typeof body.clientSecret === "string" ? body.clientSecret.trim() : "";

  if (service === "google" && (!googleClientId(clientId) || "installed" in body ||
      (body.clientType !== undefined && body.clientType !== "web"))) {
    return json({ error: "Use a Google Web application OAuth client ID ending in .apps.googleusercontent.com, not a Desktop client, API key or JSON file." }, 400);
  }
  if (!/^[\x21-\x7e]{1,512}$/.test(clientId) || clientId.includes(":") ||
      !redirectUri || (body.redirectUri !== undefined && body.redirectUri !== redirectUri)) {
    return json({ error: "Enter a client ID and the exact callback URL on this Portal." }, 400);
  }
  if ((body.clientSecret !== undefined && typeof body.clientSecret !== "string") ||
      !/^[\x21-\x7e]{0,4096}$/.test(clientSecretRaw) ||
      (service === "google" && (googleClientId(clientSecretRaw) || clientSecretRaw.startsWith("{")))) {
    return json({ error: "Enter the OAuth client secret as a single value." }, 400);
  }

  const saved = await readOauthAppStatus(service);
  if (saved.clientId !== clientId && !clientSecretRaw) {
    return json({ error: "Enter the matching client secret when setting or changing the client ID." }, 400);
  }
  if (service === "google" && saved.clientId !== clientId && googleGrantsExist()) {
    return json({ error: disconnectFirst }, 409);
  }
  let clientSecret = clientSecretRaw;
  if (!clientSecret) {
    const existing = await readOauthApp(service);
    if (!existing?.clientSecret || existing.clientId !== clientId) {
      return json({ error: "The app changed. Reload and enter the matching client secret." }, 409);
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

  return json({ ok: true, ...await browserAppStatus(req, service) });
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ service: string }> },
) {
  const actor = await admin(req);
  if (actor instanceof Response) return actor;
  const { service } = await params;
  if (!browserAuth(getManagedMcpService(service))) return json({ error: "Unknown OAuth service." }, 404);
  if (service === "google" && googleGrantsExist()) return json({ error: disconnectFirst }, 409);
  await deleteOauthApp(service);
  await db.insert(schema.auditLog).values({
    id: randomUUID(),
    actorUserId: actor,
    action: `service.${service}.oauth-app.delete`,
    targetUserId: null,
    metadata: null,
  });
  return json({ ok: true, ...await browserAppStatus(req, service) });
}
