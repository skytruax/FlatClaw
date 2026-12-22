import { createHash } from "node:crypto";
import { z } from "zod";
import { readJson } from "@/lib/flatcode/completion";
import type { ManagedMcpAuth, OauthTokenBundle } from "@/lib/openclaw/managed-mcp";

// https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/
// Classic Jira scopes plus the Software, field and Confluence granular
// scopes from the REST references. Reading options needs no configuration write.
const productScopes = [
  "read:jira-user", "read:jira-work", "write:jira-work",
  "read:field:jira", "read:custom-field-contextual-configuration:jira", "read:field.option:jira",
  "read:board-scope:jira-software", "read:sprint:jira-software", "read:project:jira",
  "read:issue-details:jira", "read:jql:jira", "write:servicedesk-request",
  "read:space:confluence", "read:page:confluence", "write:page:confluence",
  "read:hierarchical-content:confluence", "read:attachment:confluence",
  "read:comment:confluence", "write:comment:confluence", "read:content-details:confluence",
  "read:label:confluence", "write:label:confluence",
];
const scopes = [...productScopes, "offline_access"];
const siteUrl = z.string().regex(/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.atlassian\.net\/?$/i);
const cloudId = z.guid();
const accountId = z.string().regex(/^[A-Za-z0-9_:-]{1,128}$/);
const bearer = z.string().regex(/^[A-Za-z0-9._~+/-]{8,16384}={0,2}$/);
const refresh = z.string().regex(/^[\x21-\x7e]{8,16384}$/);
const tokenResponse = z.object({
  access_token: bearer, refresh_token: refresh, token_type: z.string().regex(/^bearer$/i).optional(),
  expires_in: z.int().positive().max(86_400), scope: z.string().max(8192).optional(), error: z.never().optional(),
});
const resources = z.array(z.object({
  id: cloudId, url: siteUrl, scopes: z.array(z.string().max(128)).min(1).max(256),
})).min(1).max(100);
const profile = z.object({ accountId, active: z.literal(true), accountType: z.literal("atlassian").optional() });
const identity = z.strictObject({ workspaceUrl: siteUrl, cloudId, accountId, client: z.string() });

export function jiraOrigin(raw: string) {
  if (!siteUrl.safeParse(raw).success) throw new Error("Expected an Atlassian Cloud site URL");
  return new URL(raw).origin;
}

function clientKey(clientId: string) {
  return createHash("sha256").update(clientId).digest("hex");
}

// The vault compares this complete identity on refresh. Only the account
// label and workspace are projected into connection status, never raw JSON.
export function jiraGrant(raw: string | null, scope: string | null, clientId: string) {
  let value: unknown;
  try { value = raw && JSON.parse(raw); }
  catch { throw new Error("Invalid stored Atlassian account"); }
  const grant = identity.safeParse(value);
  if (!grant.success || grant.data.client !== clientKey(clientId) || scope !== scopes.join(" ")) {
    throw new Error("Atlassian authorization changed. Reconnect your account.");
  }
  return grant.data;
}

async function request(url: string, init: RequestInit) {
  const result = await fetch(url, {
    ...init, redirect: "error", credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(15_000),
  });
  if (!result.ok) {
    await result.body?.cancel();
    throw new Error("Atlassian authorization rejected");
  }
  return readJson(result, 256 * 1024);
}

async function exchange(body: Record<string, string>): Promise<OauthTokenBundle> {
  // Never surface a provider body, validation error, or parser exception.
  try {
    const issued = Date.now();
    const data = tokenResponse.parse(await request("https://auth.atlassian.com/oauth/token", {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body),
    }));
    const secrets = [body.client_secret, body.code, body.refresh_token, data.refresh_token];
    if (secrets.some(secret => secret && data.access_token.includes(secret)) || data.refresh_token === body.refresh_token) {
      throw new Error("Invalid token pair");
    }
    const granted = new Set(data.scope?.split(/\s+/));
    if ((data.scope !== undefined || !body.refresh_token) && !productScopes.every(s => granted.has(s))) {
      throw new Error("Incomplete authorization");
    }
    const headers = { Authorization: `Bearer ${data.access_token}`, Accept: "application/json" };
    const sites = resources.parse(await request("https://api.atlassian.com/oauth/token/accessible-resources", { headers }));
    const id = sites[0].id;
    const workspaceUrl = jiraOrigin(sites[0].url);
    // Jira and Confluence can be separate containers for the same site. Do
    // not choose the first site, or combine grants across sites or aliases.
    const available = new Set(sites.flatMap(s => s.scopes));
    if (sites.some(s => s.id !== id || jiraOrigin(s.url) !== workspaceUrl) || !productScopes.every(s => available.has(s))) {
      throw new Error("Select one Atlassian site");
    }
    const user = profile.parse(await request(`https://api.atlassian.com/ex/jira/${id}/rest/api/3/myself`, { headers }));
    const label = JSON.stringify({ workspaceUrl, cloudId: id, accountId: user.accountId, client: clientKey(body.client_id) });
    if ([...secrets, data.access_token].some(secret => secret && label.includes(secret))) throw new Error("Invalid account");
    return {
      accessToken: data.access_token, refreshToken: data.refresh_token, expiresAt: new Date(issued + data.expires_in * 1000),
      scope: scopes.join(" "), identity: label,
    };
  } catch {
    throw new Error("Atlassian authorization failed. Grant the required permissions on one site and reconnect.");
  }
}

export const jiraOAuth: Extract<ManagedMcpAuth, { kind: "oauth" }> = {
  kind: "oauth", provider: "atlassian", providerLabel: "Atlassian", scopes,
  authorizationUrl: "https://auth.atlassian.com/authorize",
  authorizationParams: { audience: "api.atlassian.com", prompt: "consent" },
  async exchangeCode(code, clientId, clientSecret, redirectUri) {
    if (!/^[\x21-\x7e]{1,4096}$/.test(code)) throw new Error("Invalid Atlassian code");
    return exchange({ grant_type: "authorization_code", client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri });
  },
  async refreshAccessToken(refreshToken, clientId, clientSecret) {
    if (!refresh.safeParse(refreshToken).success) throw new Error("Invalid Atlassian refresh token");
    return exchange({ grant_type: "refresh_token", client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken });
  },
};
