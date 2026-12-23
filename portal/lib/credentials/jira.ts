import { createHash, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { encrypt, decrypt } from "@/lib/crypto/aes-gcm";
import { getValidServiceAccessToken } from "./oauth-token-bridge";
import { jiraGrant, jiraOrigin } from "./jira-oauth";

export { jiraOrigin };

const { jiraCredentials: form, serviceOauthTokens: oauth, serviceOauthApps: apps } = schema;
const grantFor = (userId: string) => and(eq(oauth.userId, userId), eq(oauth.service, "jira"));
// Preserve the original API token vault and AAD for existing accounts.
const aadFor = (userId: string) => `jira-credential:${userId}`;

export interface JiraCredentialPayload {
  email: string;
  workspaceUrl: string;
  apiToken: string;
}

export async function setJiraCredential(userId: string, payload: JiraCredentialPayload, expected?: string | null) {
  const sealed = encrypt(payload.apiToken, aadFor(userId));
  const now = new Date();
  const record = {
    email: payload.email, workspaceUrl: jiraOrigin(payload.workspaceUrl), apiTokenCipher: sealed.ciphertext,
    iv: sealed.iv, authTag: sealed.authTag, updatedAt: now,
  };
  db.transaction(tx => {
    if (expected !== undefined && expected !== jiraBinding(userId)) throw new Error("Atlassian account changed");
    const existing = tx.select({ id: form.id }).from(form).where(eq(form.userId, userId)).get();
    if (existing) tx.update(form).set(record).where(eq(form.id, existing.id)).run();
    else tx.insert(form).values({ id: randomUUID(), userId, ...record, createdAt: now }).run();
    tx.delete(oauth).where(grantFor(userId)).run();
  });
}

// A proposal belongs to this Portal user, credential kind, site and account.
// OAuth token rotation retains the binding; a disconnect or account switch
// invalidates it. For Basic, invalidate on every replacement, even same email.
function snapshot(userId: string) {
  // grantedAt is the time of consent. Token rotation moves updatedAt only.
  const grant = db.select({ id: oauth.id, identity: oauth.identity, scope: oauth.scope, grantedAt: oauth.createdAt })
    .from(oauth).where(grantFor(userId)).get();
  const basic = db.select().from(form).where(eq(form.userId, userId)).get();
  if (grant && basic) throw new Error("Conflicting Atlassian credentials");
  const digest = (parts: string[]) => createHash("sha256").update(JSON.stringify([userId, ...parts])).digest("hex");
  if (grant) {
    const app = db.select({ id: apps.clientId }).from(apps).where(eq(apps.service, "jira")).get();
    if (!app) throw new Error("Missing Atlassian OAuth app");
    const { workspaceUrl, cloudId, accountId } = jiraGrant(grant.identity, grant.scope, app.id);
    return { auth: "oauth" as const, workspaceUrl, cloudId, accountId, grant,
      binding: digest(["oauth", grant.id, workspaceUrl, cloudId, accountId, app.id]) };
  }
  if (!basic) return null;
  const workspaceUrl = jiraOrigin(basic.workspaceUrl);
  return { auth: "form" as const, workspaceUrl, basic,
    binding: digest(["form", basic.id, basic.iv, workspaceUrl, basic.email]) };
}

export function jiraBinding(userId: string) {
  return snapshot(userId)?.binding ?? null;
}

export async function readJiraCredential(userId: string, expected?: string) {
  const current = snapshot(userId);
  if (!current || (expected !== undefined && current.binding !== expected)) return null;
  const { auth, binding, workspaceUrl } = current;
  if (auth === "oauth") {
    const grant = await getValidServiceAccessToken(userId, "jira");
    if (grant.identity !== current.grant.identity || binding !== jiraBinding(userId)) {
      throw new Error("Atlassian account changed");
    }
    return { auth, workspaceUrl, binding, cloudId: current.cloudId, accessToken: grant.accessToken };
  }
  const r = current.basic;
  const apiToken = decrypt({ ciphertext: r.apiTokenCipher, iv: r.iv, authTag: r.authTag }, aadFor(userId));
  db.update(form).set({ lastUsedAt: new Date() }).where(eq(form.id, r.id)).run();
  return { auth, workspaceUrl, binding, email: r.email, apiToken };
}

export async function readJiraStatus(userId: string) {
  const current = snapshot(userId);
  if (!current) return { connected: false, identity: null };
  const { auth, workspaceUrl } = current;
  const account = auth === "oauth" ? current.accountId : current.basic.email;
  return {
    connected: true, identity: `${account} @ ${workspaceUrl}`, meta: { auth, workspaceUrl },
    updatedAt: (auth === "oauth" ? current.grant.grantedAt : current.basic.updatedAt).getTime(),
    lastUsedAt: auth === "form" ? current.basic.lastUsedAt?.getTime() ?? null : null,
  };
}

export async function deleteJiraCredential(userId: string) {
  db.transaction(tx => {
    tx.delete(form).where(eq(form.userId, userId)).run();
    tx.delete(oauth).where(grantFor(userId)).run();
  });
}
