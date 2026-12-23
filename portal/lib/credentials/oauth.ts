import { randomUUID } from "node:crypto";
import { consentRevision } from "./oauth-browser";
import { db, schema } from "@/lib/db/client";
import { and, eq } from "drizzle-orm";
import { encrypt, decrypt } from "@/lib/crypto/aes-gcm";

/**
 * Generic per-(user, service) OAuth token vault.
 *
 * Replaces the Google-specific helpers in `lib/oauth/google.ts`. Every
 * service plugin that uses the OAuth flow stores tokens here:
 *
 *   - access token (always encrypted)
 *   - refresh token (encrypted, optional — some providers don't issue one)
 *   - identity (provider-specific account label, e.g. gmail email)
 *   - scope, expiresAt
 *
 * AAD pins each ciphertext to "service-oauth:<service>:<userId>:<part>"
 * so a row copied across (service, user, kind) fails GCM verification.
 *
 * The plugin descriptor's `auth.exchangeCode` and `auth.refreshAccessToken`
 * functions are the only callers that should know the provider-specific
 * token shape. Everything else routes through this vault.
 */

const AAD_PREFIX = "service-oauth";

function aadAccess(userId: string, service: string): string {
  return `${AAD_PREFIX}:${service}:${userId}:access`;
}
function aadRefresh(userId: string, service: string): string {
  return `${AAD_PREFIX}:${service}:${userId}:refresh`;
}

export interface OauthTokenPayload {
  accessToken: string;
  refreshToken?: string | null;
  expiresAt?: Date | null;
  scope?: string | null;
  identity?: string | null;
}

export interface OauthTokenStatus {
  connected: boolean;
  identity: string | null;
  scope: string | null;
  expiresAt: Date | null;
  /** When the row last changed, which includes every refresh of the access token. */
  updatedAt: Date | null;
  /** When the member last gave consent. A refresh of the access token does not move it.
   * Use this, not updatedAt, to tell whether a connection is still the same one. */
  grantedAt: Date | null;
}

export async function setServiceOauthToken(
  userId: string,
  service: string,
  payload: OauthTokenPayload,
  refreshing?: { id: string; updatedAt: Date },
  replaceForm = false,
  expectedConsent?: string,
): Promise<void> {
  const accessSealed = encrypt(payload.accessToken, aadAccess(userId, service));
  const refreshSealed = payload.refreshToken
    ? encrypt(payload.refreshToken, aadRefresh(userId, service))
    : null;
  const existing = await db
    .select()
    .from(schema.serviceOauthTokens)
    .where(
      and(
        eq(schema.serviceOauthTokens.userId, userId),
        eq(schema.serviceOauthTokens.service, service),
      ),
    )
    .limit(1);

  // A slow provider refresh cannot recreate a disconnected account or
  // overwrite a new grant. Use a monotonic revision even within one ms.
  const previous = existing[0];
  if (refreshing && (previous?.id !== refreshing.id || previous.updatedAt.getTime() !== refreshing.updatedAt.getTime())) {
    throw new Error("Authorization changed during refresh");
  }
  const now = new Date(Math.max(Date.now(), (previous?.updatedAt.getTime() ?? 0) + 1));
  const record = {
    identity: payload.identity ?? null,
    scope: payload.scope ?? null,
    expiresAt: payload.expiresAt ?? null,
    accessTokenCipher: accessSealed.ciphertext,
    accessIv: accessSealed.iv,
    accessAuthTag: accessSealed.authTag,
    refreshTokenCipher: refreshSealed?.ciphertext ?? null,
    refreshIv: refreshSealed?.iv ?? null,
    refreshAuthTag: refreshSealed?.authTag ?? null,
    updatedAt: now,
  };

  db.transaction(tx => {
    if (expectedConsent !== undefined && consentRevision(userId, service) !== expectedConsent) {
      throw new Error("Connection changed during consent");
    }
    const { serviceOauthTokens: oauth, serviceCredentials: form } = schema;
    if (previous) {
      // A new browser grant must never inherit a different account's refresh token.
      if (refreshing && payload.refreshToken === undefined) {
        record.refreshTokenCipher = previous.refreshTokenCipher;
        record.refreshIv = previous.refreshIv;
        record.refreshAuthTag = previous.refreshAuthTag;
      }
      // createdAt holds the time of the member's consent. A refresh keeps it, so
      // that the hourly rotation of an access token is not taken for a changed
      // connection by open chats, pending approvals and connected devices.
      const result = tx.update(oauth).set(refreshing ? record : { ...record, createdAt: now })
        .where(and(eq(oauth.id, previous.id), eq(oauth.updatedAt, previous.updatedAt))).run();
      if (!result.changes) throw new Error("Authorization changed during update");
    } else {
      tx.insert(oauth).values({ id: randomUUID(), userId, service, ...record, createdAt: now }).run();
    }
    if (replaceForm) tx.delete(form).where(and(eq(form.userId, userId), eq(form.service, service))).run();
    if (replaceForm && service === "jira") tx.delete(schema.jiraCredentials).where(eq(schema.jiraCredentials.userId, userId)).run();
  });
}

/** Decrypts and returns the access + refresh tokens. Null when not connected. */
export async function readServiceOauthToken(
  userId: string,
  service: string,
): Promise<{
  revision: { id: string; updatedAt: Date };
  accessToken: string;
  refreshToken: string | null;
  scope: string | null;
  expiresAt: Date | null;
  identity: string | null;
} | null> {
  const rows = await db
    .select()
    .from(schema.serviceOauthTokens)
    .where(
      and(
        eq(schema.serviceOauthTokens.userId, userId),
        eq(schema.serviceOauthTokens.service, service),
      ),
    )
    .limit(1);
  if (rows.length === 0) return null;
  const r = rows[0];
  const accessToken = decrypt(
    {
      ciphertext: r.accessTokenCipher,
      iv: r.accessIv,
      authTag: r.accessAuthTag,
    },
    aadAccess(userId, service),
  );
  const refreshToken =
    r.refreshTokenCipher && r.refreshIv && r.refreshAuthTag
      ? decrypt(
          {
            ciphertext: r.refreshTokenCipher,
            iv: r.refreshIv,
            authTag: r.refreshAuthTag,
          },
          aadRefresh(userId, service),
        )
      : null;
  return {
    revision: { id: r.id, updatedAt: r.updatedAt },
    accessToken,
    refreshToken,
    scope: r.scope,
    expiresAt: r.expiresAt,
    identity: r.identity,
  };
}

export async function readServiceOauthStatus(
  userId: string,
  service: string,
): Promise<OauthTokenStatus> {
  const rows = await db
    .select({
      identity: schema.serviceOauthTokens.identity,
      scope: schema.serviceOauthTokens.scope,
      expiresAt: schema.serviceOauthTokens.expiresAt,
      updatedAt: schema.serviceOauthTokens.updatedAt,
      grantedAt: schema.serviceOauthTokens.createdAt,
    })
    .from(schema.serviceOauthTokens)
    .where(
      and(
        eq(schema.serviceOauthTokens.userId, userId),
        eq(schema.serviceOauthTokens.service, service),
      ),
    )
    .limit(1);
  if (rows.length === 0) {
    return {
      connected: false,
      identity: null,
      scope: null,
      expiresAt: null,
      updatedAt: null,
      grantedAt: null,
    };
  }
  return { connected: true, ...rows[0] };
}

export async function deleteServiceOauthToken(
  userId: string,
  service: string,
): Promise<void> {
  await db
    .delete(schema.serviceOauthTokens)
    .where(
      and(
        eq(schema.serviceOauthTokens.userId, userId),
        eq(schema.serviceOauthTokens.service, service),
      ),
    );
}
