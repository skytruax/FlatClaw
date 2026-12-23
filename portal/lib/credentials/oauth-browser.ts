import { createHash, createHmac, randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { publicOrigin } from "@/lib/http/public-origin";
import type { ManagedMcpService } from "@/lib/openclaw/managed-mcp";
import { googleClientId } from "./google-oauth";
import { readOauthAppStatus } from "./oauth-app";

export const oauthHeaders = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

export function browserAuth(svc?: ManagedMcpService) {
  return svc?.browserAuth ?? (svc?.auth.kind === "oauth" ? svc.auth : undefined);
}

export function browserCallback(req: Request, service: string) {
  const path = `/api/portal/oauth/${service}/callback`;
  const fixed = process.env.PORTAL_PUBLIC_URL?.trim();
  // Never register an arbitrary forwarded host as Google's redirect target.
  // Without an explicit public origin, only local development is supported.
  const source = fixed || publicOrigin(req);
  const url = URL.canParse(source) ? new URL(source) : null;
  const secure = url?.protocol === "https:";
  const local = !!url && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  const directLocal = local && url.host === (req.headers.get("host") ?? new URL(req.url).host);
  const allowed = url && !url.username && !url.password &&
    (secure || (local && url.protocol === "http:")) && (service !== "google" || fixed || directLocal);
  return {
    redirectUri: allowed ? new URL(path, url.origin).href : null,
    cookie: { name: `fc-oauth-${service}`, httpOnly: true, secure, sameSite: "lax" as const, path },
  };
}

// Project the same safe, actionable status for the admin page, API and start.
export async function browserAppStatus(req: Request, service: string) {
  const saved = await readOauthAppStatus(service);
  const { redirectUri } = browserCallback(req, service);
  const invalidClient = service === "google" && saved.configured && !googleClientId(saved.clientId ?? "");
  const clientId = invalidClient ? null : saved.clientId;
  return {
    configured: !!clientId && !!redirectUri && saved.redirectUri === redirectUri,
    saved: saved.configured, clientId, redirectUri, updatedAt: saved.updatedAt, invalidClient,
    callbackChanged: saved.configured && saved.redirectUri !== redirectUri,
  };
}

// A browser round trip must not resurrect a disconnect, replace a newer
// grant or cross an OAuth client rotation. Only the MAC goes in the cookie.
export function consentRevision(userId: string, service: string) {
  const { serviceOauthApps: apps, serviceOauthTokens: tokens, serviceCredentials: forms, jiraCredentials: jira } = schema;
  const app = db.select({ client: apps.clientId, uri: apps.redirectUri, revision: apps.clientSecretIv })
    .from(apps).where(eq(apps.service, service)).get();
  // The time of consent, not of the last token refresh: a refresh that lands
  // while the member is on the provider's consent page changes nothing here.
  const grant = db.select({ id: tokens.id, revision: tokens.createdAt }).from(tokens)
    .where(and(eq(tokens.service, service), eq(tokens.userId, userId))).get();
  const form = service === "jira"
    ? db.select({ id: jira.id, revision: jira.iv }).from(jira).where(eq(jira.userId, userId)).get()
    : db.select({ id: forms.id, revision: forms.updatedAt }).from(forms)
      .where(and(eq(forms.userId, userId), eq(forms.service, service))).get();
  return JSON.stringify([app, grant, form]);
}

// Bind the signed, expiring state to the browser that initiated consent.
// No provider credential, account ID or redirect URL goes in the cookie.
export function browserBinding(state: string, member: boolean, verifier?: string, revision = "") {
  const context = `${member ? "member" : "admin"}:${state}`;
  if (!verifier) return createHash("sha256").update(context).digest("base64url");
  const key = process.env.AUTH_SECRET;
  if (!key) throw new Error("Missing OAuth signing key");
  const mac = createHmac("sha256", key).update(`browser:${context}:${verifier}`).update(revision).digest("base64url");
  return `${mac}.${verifier}`;
}

// The verifier stays in the short-lived, callback-only HttpOnly cookie.
// Only its S256 challenge goes to the provider in the authorization URL.
export function startPkce(url: URL | null) {
  const verifier = randomBytes(32).toString("base64url");
  url?.searchParams.set("code_challenge_method", "S256");
  url?.searchParams.set("code_challenge", createHash("sha256").update(verifier).digest("base64url"));
  return verifier;
}
