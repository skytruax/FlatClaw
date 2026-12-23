import { z } from "zod";
import type { OauthTokenBundle } from "@/lib/openclaw/managed-mcp";
import { providerJson } from "@/lib/openclaw/services/provider-api";

// Web and Desktop IDs have the same shape. Google enforces the client type
// and registered HTTPS callback; don't accept API keys, JSON or account IDs.
export function googleClientId(value: string) {
  return /^[0-9]+(?:-[a-zA-Z0-9_-]+)?\.apps\.googleusercontent\.com$/.test(value) && value.length <= 512;
}

export class GoogleOAuthError extends Error {
  constructor(readonly reason: "setup" | "permissions" | "offline" | "identity" | "token" | "expired") {
    super(`Google authorization failed: ${reason}`);
  }
}

export function googleGrantComplete(scope: string | null | undefined, requested: string[]) {
  const granted = new Set(scope?.split(/\s+/));
  if (granted.has("email")) granted.add("https://www.googleapis.com/auth/userinfo.email");
  return requested.every(item => granted.has(item));
}

const token = z.string().regex(/^[A-Za-z0-9._~+/-]{1,4096}={0,2}$/);
const tokenResponse = z.object({
  access_token: token,
  expires_in: z.int().positive().max(86_400),
  token_type: z.string().regex(/^bearer$/i).optional(),
  refresh_token: token.optional(),
  scope: z.string().max(8192).optional(),
  error: z.never().optional(),
});

export async function googleTokenPost(body: Record<string, string>, scopes: string[]): Promise<OauthTokenBundle> {
  const refreshing = body.grant_type === "refresh_token";
  if (refreshing && !token.safeParse(body.refresh_token).success) throw new GoogleOAuthError("expired");
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", credentials: "omit", redirect: "error", cache: "no-store",
    signal: AbortSignal.timeout(15_000), headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
  }).catch(() => { throw new GoogleOAuthError("token"); });
  // Never forward raw provider errors or JSON parse errors (can contain credentials).
  const raw = await response.json().catch(() => { throw new GoogleOAuthError("token"); });
  if (!response.ok) {
    if (raw?.error === "invalid_grant") throw new GoogleOAuthError("expired");
    if (["invalid_client", "unauthorized_client", "redirect_uri_mismatch", "invalid_scope"].includes(raw?.error)) {
      throw new GoogleOAuthError("setup");
    }
    throw new GoogleOAuthError("token");
  }
  const parsed = tokenResponse.safeParse(raw);
  if (!parsed.success) throw new GoogleOAuthError("token");
  const data = parsed.data;
  if (!refreshing && !data.refresh_token) throw new GoogleOAuthError("offline");
  // A new consent must grant everything that was requested. Never synthesize a
  // complete grant from the scope parameter in the browser's callback URL.
  const complete = googleGrantComplete(data.scope, scopes);
  if (!refreshing && !complete) throw new GoogleOAuthError("permissions");
  const profile = await providerJson(new URL("https://openidconnect.googleapis.com/v1/userinfo"), {
    headers: { Authorization: `Bearer ${data.access_token}` },
  }, data.access_token).catch(() => { throw new GoogleOAuthError("identity"); });
  const email = z.email().max(254).safeParse(profile.email);
  if (!email.success || profile.email_verified !== true ||
      [body.code, body.code_verifier, body.client_secret, body.refresh_token, data.refresh_token]
        .some(secret => secret && email.data.includes(secret))) throw new GoogleOAuthError("identity");
  return {
    accessToken: data.access_token,
    // The vault keeps the previous refresh token only on a revision-checked refresh.
    refreshToken: data.refresh_token,
    expiresAt: new Date(Date.now() + data.expires_in * 1000),
    // A refresh may omit unchanged scopes. It may also return fewer than this
    // version asks for, when the member consented before a scope was added.
    // That grant keeps working for what it covers: its real scope is stored,
    // and the status asks the member to reconnect for the rest.
    scope: data.scope === undefined ? undefined : complete ? scopes.join(" ") : data.scope,
    identity: email.data,
  };
}
