import { createHash, createHmac, randomBytes } from "node:crypto";
import { publicUrl } from "@/lib/http/public-origin";
import type { ManagedMcpService } from "@/lib/openclaw/managed-mcp";

export const oauthHeaders = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

export function browserAuth(svc?: ManagedMcpService) {
  return svc?.browserAuth ?? (svc?.auth.kind === "oauth" ? svc.auth : undefined);
}

export function browserCallback(req: Request, service: string) {
  const url = publicUrl(`/api/portal/oauth/${service}/callback`, req);
  const secure = url.protocol === "https:";
  const allowed = secure || (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
  return {
    redirectUri: allowed ? url.href : null,
    cookie: { name: `fc-oauth-${service}`, httpOnly: true, secure, sameSite: "lax" as const, path: url.pathname },
  };
}

// Bind the signed, expiring state to the browser that initiated consent.
// No provider credential, account ID or redirect URL goes in the cookie.
export function browserBinding(state: string, member: boolean, verifier?: string) {
  const context = `${member ? "member" : "admin"}:${state}`;
  if (!verifier) return createHash("sha256").update(context).digest("base64url");
  const key = process.env.AUTH_SECRET;
  if (!key) throw new Error("Missing OAuth signing key");
  const mac = createHmac("sha256", key).update(`browser:${context}:${verifier}`).digest("base64url");
  return `${mac}.${verifier}`;
}

// The verifier stays in the short-lived, callback-only HttpOnly cookie.
// Only its S256 challenge goes to the provider in the authorization URL.
export function startPkce(url: URL) {
  const verifier = randomBytes(32).toString("base64url");
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("code_challenge", createHash("sha256").update(verifier).digest("base64url"));
  return verifier;
}
