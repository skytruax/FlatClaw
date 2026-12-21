import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { db, schema } from "@/lib/db/client";
import { verifyOAuthState } from "@/lib/oauth/state";
import { setServiceOauthToken } from "@/lib/credentials/oauth";
import { readOauthApp } from "@/lib/credentials/oauth-app";
import { GoogleOAuthError } from "@/lib/credentials/google-oauth";
import { browserAuth, browserBinding, browserCallback, googleConsentRevision, oauthHeaders } from "@/lib/credentials/oauth-browser";
import { canConnect, serviceActor } from "@/lib/credentials/service-access";
import { json } from "@/lib/flatcode/admin";
import "@/lib/openclaw/services";
import { getManagedMcpService, isServiceEnabled, provisionManagedMcpForUser } from "@/lib/openclaw/managed-mcp";
import { syncSkillsForUser } from "@/lib/openclaw/sync-skills";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest, { params }: { params: Promise<{ service: string }> }) {
  const { service } = await params;
  const svc = getManagedMcpService(service);
  const oauth = browserAuth(svc);
  if (!svc || !oauth) return json({ error: "Unknown provider." }, 404);
  const { redirectUri, cookie } = browserCallback(req, service);
  if (!redirectUri || req.nextUrl.pathname !== cookie.path) {
    return json({ error: "Check the Portal public URL and restart sign-in from the Portal." }, 400);
  }
  const binding = req.cookies.get(cookie.name)?.value;
  const query = req.nextUrl.searchParams;
  const state = query.get("state") ?? "";
  const verifier = binding?.split(".")[1];
  let member: boolean;
  let userId: string;
  let revision: string | undefined;
  try {
    if (query.getAll("state").length !== 1 || state.length > 2048 ||
        !verifier || !/^[A-Za-z0-9_-]{43}$/.test(verifier)) {
      throw new Error("Invalid authorization request");
    }
    const payload = verifyOAuthState(state);
    revision = service === "google" ? googleConsentRevision(payload.userId) : undefined;
    member = binding === browserBinding(state, true, verifier, revision);
    if (payload.service !== service || (!member && binding !== browserBinding(state, false, verifier, revision))) {
      throw new Error("Invalid browser binding");
    }
    userId = payload.userId;
  } catch {
    return Response.json({ error: "Sign-in changed or expired. Start again from the Portal in the same browser with cookies enabled." },
      { status: 400, headers: oauthHeaders });
  }

  const actor = await serviceActor(req, userId, member);
  if (actor instanceof Response) return actor;
  if (!member && !actor.isAdmin) return json({ error: "Forbidden." }, 403);
  const finish = (status: "oauth_connected" | "oauth_saved" | "oauth_error",
    reason?: GoogleOAuthError["reason"] | "denied" | "policy" | "changed") => {
    const back = new URL(member ? "/me/flatcrates" : `/admin/users/${encodeURIComponent(userId)}`, redirectUri);
    back.searchParams.set(status, service);
    if (service === "google" && reason) back.searchParams.set("oauth_reason", reason);
    const response = NextResponse.redirect(back, { status: 302, headers: oauthHeaders });
    response.cookies.set({ ...cookie, value: "", maxAge: 0 });
    return response;
  };
  const code = query.get("code");
  if (query.has("error")) {
    const error = query.get("error");
    return finish("oauth_error", error === "access_denied" ? "denied"
      : error === "admin_policy_enforced" || error === "org_internal" ? "policy" : "setup");
  }
  if (!code || !/^[\x21-\x7e]{1,4096}$/.test(code) || query.getAll("code").length !== 1 ||
      (service === "google" && query.has("iss") && (query.getAll("iss").length !== 1 || query.get("iss") !== "https://accounts.google.com"))) {
    return finish("oauth_error", "expired");
  }
  if (!await canConnect(actor, userId, svc)) return finish("oauth_error", "changed");
  try {
    const app = await readOauthApp(service);
    if (!app || app.redirectUri !== redirectUri) return finish("oauth_error", "setup");
    const bundle = await oauth.exchangeCode(code, app.clientId, app.clientSecret, redirectUri, verifier);
    // Provider calls may straddle account, admin role or FlatCrate changes.
    const current = await serviceActor(req, userId, member);
    if (current instanceof Response || current.actorId !== actor.actorId || current.isAdmin !== actor.isAdmin ||
        !await canConnect(current, userId, svc) || (service === "google" && revision !== googleConsentRevision(userId))) {
      return finish("oauth_error", "changed");
    }
    await setServiceOauthToken(userId, service, { ...bundle, refreshToken: bundle.refreshToken ?? null },
      undefined, !!svc.browserAuth);
  } catch (error) {
    return finish("oauth_error", error instanceof GoogleOAuthError ? error.reason : "token");
  }

  const tenantEnabled = await isServiceEnabled(service);
  let provisioned = false;
  if (tenantEnabled && !svc.crateOnly) {
    try {
      provisioned = !!await provisionManagedMcpForUser(service, userId);
      if (provisioned) await syncSkillsForUser(userId);
    } catch {
      console.warn(`[oauth/${service}] provisioning or skill sync failed after authorization`);
    }
  }
  await db.insert(schema.auditLog).values({
    id: randomUUID(), actorUserId: actor.actorId, targetUserId: userId,
    action: `service.${service}.oauth.connect`, metadata: { tenantEnabled, provisioned },
  });
  return finish(provisioned || (svc.crateOnly && tenantEnabled) ? "oauth_connected" : "oauth_saved");
}
