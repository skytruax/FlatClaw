import { z } from "zod";
import type { ManagedMcpAuth, OauthTokenBundle } from "@/lib/openclaw/managed-mcp";
import { providerJson } from "@/lib/openclaw/services/provider-api";

// Pin the advertised user OAuth endpoints, scopes and MCP resource indicators.
// Figma uses its REST API, not the separate Canvas pairing service.
const providers = {
  slack: {
    label: "Slack",
    authorizationUrl: "https://slack.com/oauth/v2_user/authorize",
    tokenUrl: "https://slack.com/api/oauth.v2.user.access",
    resource: "https://mcp.slack.com",
    scopes: [
      "canvases:read", "canvases:write", "channels:history", "channels:read", "channels:write",
      "chat:write", "emoji:read", "files:read", "files:write", "groups:history", "groups:read",
      "groups:write", "im:history", "im:read", "im:write", "lists:read", "lists:write",
      "mpim:history", "mpim:read", "mpim:write", "pins:read", "pins:write", "reactions:read",
      "reactions:write", "search:read.files", "search:read.im", "search:read.mpim", "search:read.private",
      "search:read.public", "search:read.users", "todos:read", "todos:write", "users:read", "users:read.email",
    ],
  },
  fireflies: {
    label: "Fireflies",
    authorizationUrl: "https://api.fireflies.ai/authorize",
    tokenUrl: "https://api.fireflies.ai/token",
    resource: "https://api.fireflies.ai/mcp",
    scopes: ["profile", "email", "meetings.upload", "askfred.read", "askfred.write"],
  },
  figma: {
    label: "Figma",
    authorizationUrl: "https://www.figma.com/oauth",
    tokenUrl: "https://api.figma.com/v1/oauth/token",
    resource: null,
    scopes: [
      "current_user:read", "file_content:read", "file_comments:read", "file_comments:write",
      "file_dev_resources:read", "file_dev_resources:write", "file_variables:read", "file_variables:write",
    ],
  },
};

const token = z.string().regex(/^[A-Za-z0-9._~+/-]{8,4096}={0,2}$/);
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,160}$/);
const tokenResponse = z.object({
  access_token: token,
  refresh_token: token.optional(),
  token_type: z.string().regex(/^bearer$/i),
  expires_in: z.int().positive().max(31_536_000).optional(),
  scope: z.string().max(4096).optional(),
  user_id_string: id.optional(),
  team: z.object({ id }).nullish(),
  error: z.never().optional(),
  ok: z.literal(true).optional(),
});

export function crateOAuth(service: "slack" | "fireflies" | "figma"): Extract<ManagedMcpAuth, { kind: "oauth" }> {
  const { label, authorizationUrl, tokenUrl, resource, scopes } = providers[service];

  async function exchange(clientId: string, clientSecret: string, body: URLSearchParams): Promise<OauthTokenBundle> {
    const refreshing = body.has("refresh_token");
    const headers = new Headers({ "Content-Type": "application/x-www-form-urlencoded" });
    let url = tokenUrl;
    if (resource) {
      body.set("resource", resource);
      body.set("client_id", clientId);
      body.set("client_secret", clientSecret);
      if (refreshing) body.set("grant_type", "refresh_token");
    } else {
      headers.set("Authorization", `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`);
      if (refreshing) url = "https://api.figma.com/v1/oauth/refresh";
    }
    // Do not expose an upstream JSON parser error with fragments of a token.
    const raw = await providerJson(new URL(url), { method: "POST", headers, body }, clientSecret)
      .catch(() => { throw new Error("OAuth token request failed"); });
    const parsed = tokenResponse.safeParse(raw);
    if (!parsed.success) throw new Error("Invalid OAuth response");
    const data = parsed.data;
    // Only Slack's non-rotating user tokens can have no expiry. The user
    // endpoint returns a top-level user token, never an app/bot grant.
    if (service === "slack" && (data.ok !== true || !/^(?:xoxe\.)?xoxp-/.test(data.access_token) || raw.bot_user_id)) {
      throw new Error("Expected Slack user authorization");
    }
    if (!data.expires_in && (service !== "slack" || refreshing || !data.access_token.startsWith("xoxp-") || data.refresh_token)) {
      throw new Error("Missing OAuth expiry");
    }
    if (data.scope !== undefined) {
      const granted = new Set(data.scope.split(/[ ,]+/));
      if (!scopes.every((scope) => granted.has(scope))) throw new Error("Incomplete OAuth grant");
    }
    // Only a bounded provider identifier is safe to display, never token
    // response text, a decoded JWT claim or a credential echoed as an ID.
    const account = id.safeParse(service === "figma" ? data.user_id_string : raw.user_id);
    const identity = account.success
      ? service === "slack" && data.team ? `${account.data} @ ${data.team.id}` : account.data
      : null;
    if (identity && [data.access_token, data.refresh_token, body.get("code"), body.get("code_verifier"), body.get("refresh_token")]
      .some((secret) => secret && identity.includes(secret))) throw new Error("Invalid OAuth identity");
    return {
      accessToken: data.access_token, refreshToken: data.refresh_token,
      expiresAt: data.expires_in ? new Date(Date.now() + data.expires_in * 1000) : null,
      scope: refreshing && data.scope === undefined ? undefined : scopes.join(" "), identity,
    };
  }

  return {
    kind: "oauth", provider: service, providerLabel: label, authorizationUrl, scopes,
    authorizationParams: resource ? { resource } : undefined,
    async exchangeCode(code, clientId, clientSecret, redirectUri, codeVerifier) {
      if (!/^[\x21-\x7e]{1,4096}$/.test(code) || !codeVerifier || !/^[A-Za-z0-9._~-]{43,128}$/.test(codeVerifier)) {
        throw new Error("Invalid OAuth code or verifier");
      }
      return exchange(clientId, clientSecret, new URLSearchParams({
        grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: codeVerifier,
      }));
    },
    async refreshAccessToken(refreshToken, clientId, clientSecret) {
      if (!token.safeParse(refreshToken).success) throw new Error("Invalid OAuth refresh token");
      return exchange(clientId, clientSecret, new URLSearchParams({ refresh_token: refreshToken }));
    },
  };
}
