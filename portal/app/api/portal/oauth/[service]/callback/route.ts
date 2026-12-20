import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { db, schema } from "@/lib/db/client";
import { verifyOAuthState } from "@/lib/oauth/state";
import { setServiceOauthToken } from "@/lib/credentials/oauth";
import { readOauthApp } from "@/lib/credentials/oauth-app";
import { browserAuth, browserBinding, browserCallback, oauthHeaders } from "@/lib/credentials/oauth-browser";
import { canConnect, serviceActor } from "@/lib/credentials/service-access";
import { json } from "@/lib/flatcode/admin";
import { publicUrl } from "@/lib/http/public-origin";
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
  const binding = req.cookies.get(cookie.name)?.value;
  const query = req.nextUrl.searchParams;
  const state = query.get("state") ?? "";
  const verifier = svc.browserAuth ? binding?.split(".")[1] : undefined;
  let member: boolean;
  let userId: string;
  try {
    if (query.getAll("state").length !== 1 || state.length > 2048 ||
        (svc.browserAuth && (!verifier || !/^[A-Za-z0-9_-]{43}$/.test(verifier)))) {
      throw new Error("Invalid authorization request");
    }
    const payload = verifyOAuthState(state);
    member = binding === browserBinding(state, true, verifier);
    if (payload.service !== service || (!member && binding !== browserBinding(state, false, verifier))) {
      throw new Error("Invalid browser binding");
    }
    userId = payload.userId;
  } catch {
    return json({ error: "Invalid or expired authorization. Start again from the Portal." }, 400);
  }

  const actor = await serviceActor(req, userId, member);
  if (actor instanceof Response) return actor;
  if (!member && !actor.isAdmin) return json({ error: "Forbidden." }, 403);
  const finish = (status: "oauth_connected" | "oauth_saved" | "oauth_error") => {
    const back = publicUrl(member ? "/me/flatcrates" : `/admin/users/${encodeURIComponent(userId)}`, req);
    back.searchParams.set(status, service);
    const response = NextResponse.redirect(back, { status: 302, headers: oauthHeaders });
    response.cookies.set({ ...cookie, value: "", maxAge: 0 });
    return response;
  };
  const code = query.get("code");
  if (!code || !/^[\x21-\x7e]{1,4096}$/.test(code) || query.getAll("code").length !== 1 || query.has("error") ||
      !await canConnect(actor, userId, svc)) return finish("oauth_error");
  try {
    const app = await readOauthApp(service);
    if (!app || !redirectUri || app.redirectUri !== redirectUri) return finish("oauth_error");
    const bundle = await oauth.exchangeCode(code, app.clientId, app.clientSecret, redirectUri, verifier);
    // A provider round trip may straddle removal from a crate. Never reuse
    // an earlier account's refresh token on a new consent flow.
    if (!await canConnect(actor, userId, svc)) return finish("oauth_error");
    await setServiceOauthToken(userId, service, { ...bundle, refreshToken: bundle.refreshToken ?? null },
      undefined, !!svc.browserAuth);
  } catch {
    return finish("oauth_error");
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
