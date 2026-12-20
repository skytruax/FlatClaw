import { NextResponse } from "next/server";
import "@/lib/openclaw/services";
import { getManagedMcpService } from "@/lib/openclaw/managed-mcp";
import { readOauthAppStatus } from "@/lib/credentials/oauth-app";
import { browserAuth, browserBinding, browserCallback, oauthHeaders, startPkce } from "@/lib/credentials/oauth-browser";
import { canConnect, serviceActor } from "@/lib/credentials/service-access";
import { json } from "@/lib/flatcode/admin";
import { publicOrigin } from "@/lib/http/public-origin";
import { signOAuthState } from "@/lib/oauth/state";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request, { params }: { params: Promise<{ userId: string; service: string }> }) {
  const { userId, service } = await params;
  const actor = await serviceActor(req, userId);
  if (actor instanceof Response) return actor;
  const svc = getManagedMcpService(service);
  const oauth = browserAuth(svc);
  const origin = publicOrigin(req);
  const site = req.headers.get("sec-fetch-site");
  const sameSite = site ? site === "same-origin" : req.headers.get("referer")?.startsWith(`${origin}/`);
  if (!sameSite || (req.headers.has("origin") && req.headers.get("origin") !== origin) ||
      !svc || !oauth || !await canConnect(actor, userId, svc)) {
    return json({ error: "Start authorization from your Portal account." }, 403);
  }

  const app = await readOauthAppStatus(service);
  const { redirectUri, cookie } = browserCallback(req, service);
  if (!app.clientId || !redirectUri || app.redirectUri !== redirectUri) {
    return json({ error: "Ask your administrator to configure the OAuth app and its callback URL." }, 412);
  }
  const state = signOAuthState(userId, service);
  const url = new URL(oauth.authorizationUrl);
  url.search = new URLSearchParams({
    ...oauth.authorizationParams, response_type: "code", client_id: app.clientId,
    redirect_uri: redirectUri, scope: oauth.scopes.join(" "), state,
  }).toString();
  const verifier = svc.browserAuth ? startPkce(url) : undefined;
  const response = NextResponse.redirect(url, { status: 302, headers: oauthHeaders });
  response.cookies.set({ ...cookie, value: browserBinding(state, !actor.isAdmin, verifier), maxAge: 600 });
  return response;
}
