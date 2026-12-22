import { NextResponse } from "next/server";
import "@/lib/openclaw/services";
import { getManagedMcpService } from "@/lib/openclaw/managed-mcp";
import { browserAppStatus, browserAuth, browserBinding, browserCallback, consentRevision, oauthHeaders, startPkce } from "@/lib/credentials/oauth-browser";
import { canConnect, serviceActor } from "@/lib/credentials/service-access";
import { json } from "@/lib/flatcode/admin";
import { signOAuthState } from "@/lib/oauth/state";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request, { params }: { params: Promise<{ userId: string; service: string }> }) {
  const { userId, service } = await params;
  const actor = await serviceActor(req, userId);
  if (actor instanceof Response) return actor;
  const svc = getManagedMcpService(service);
  const oauth = browserAuth(svc);
  const { redirectUri, cookie } = browserCallback(req, service);
  const origin = redirectUri && new URL(redirectUri).origin;
  const site = req.headers.get("sec-fetch-site");
  const sameSite = site ? site === "same-origin" : req.headers.get("referer")?.startsWith(`${origin}/`);
  if (!sameSite || (req.headers.has("origin") && req.headers.get("origin") !== origin) ||
      !svc || !oauth || !await canConnect(actor, userId, svc)) {
    return json({ error: "Start authorization from your Portal account." }, 403);
  }

  const app = await browserAppStatus(req, service);
  if (!app.clientId || !redirectUri || !app.configured) {
    return json({ error: service === "google"
      ? "Ask your administrator to check Google Workspace in OAuth apps, including the Web client and Portal callback."
      : "Ask your administrator to configure the OAuth app and its callback URL." }, 412);
  }
  const state = signOAuthState(userId, service);
  const url = new URL(oauth.authorizationUrl);
  url.search = new URLSearchParams({
    ...oauth.authorizationParams, response_type: "code", client_id: app.clientId,
    redirect_uri: redirectUri, scope: oauth.scopes.join(" "), state,
  }).toString();
  // Atlassian 3LO uses confidential client authentication without PKCE.
  // Its random cookie verifier still binds the initiating browser and revision.
  const verifier = startPkce(service === "jira" ? null : url);
  const revision = consentRevision(userId, service);
  const response = NextResponse.redirect(url, { status: 302, headers: oauthHeaders });
  response.cookies.set({ ...cookie, value: browserBinding(state, !actor.isAdmin, verifier, revision), maxAge: 600 });
  return response;
}
