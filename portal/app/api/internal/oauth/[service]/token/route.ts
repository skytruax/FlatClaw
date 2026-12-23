import { NextResponse } from "next/server";
import "@/lib/openclaw/services"; // register plugins
import { resolveCapabilityToken } from "@/lib/oauth/capability-tokens";
import { getValidServiceAccessToken } from "@/lib/credentials/oauth-token-bridge";
import { getManagedMcpService, isServiceEnabled } from "@/lib/openclaw/managed-mcp";
import { reportFailure } from "@/lib/http/failure";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Capability-token-gated bridge endpoint.
 *
 *   GET /api/internal/oauth/<service>/token
 *     Authorization: Bearer <capability_token>
 *     → { ok, access_token, expires_at, identity, scope }
 *
 * Loopback only. The presented capability token must have scope
 * `<service>.token`. Returns a fresh provider access token (refreshing via
 * the plugin's refreshAccessToken hook when needed). Refresh tokens never
 * leave the portal.
 *
 * Called by the per-user `<service>-<safeAgentId>` MCP wrapper at tool-call
 * time. Each call resolves a (userId, service) tuple → live access token,
 * which the wrapper then uses against the provider's REST API.
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ service: string }> },
) {
  const xff = req.headers.get("x-forwarded-for");
  const remote =
    (xff?.split(",")[0]?.trim() ?? "") ||
    (req.headers.get("x-real-ip") ?? "") ||
    "";
  const isLoopback =
    remote === "" ||
    remote === "127.0.0.1" ||
    remote === "::1" ||
    remote === "::ffff:127.0.0.1";
  if (!isLoopback) {
    return NextResponse.json({ error: "loopback only" }, { status: 403 });
  }

  const authHeader = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(\S+)/i.exec(authHeader);
  if (!m) {
    return NextResponse.json({ error: "missing bearer" }, { status: 401 });
  }
  const presented = m[1];

  const { service } = await params;
  const cap = await resolveCapabilityToken(presented);
  if (!cap) {
    return NextResponse.json({ error: "invalid capability" }, { status: 401 });
  }
  const plugin = getManagedMcpService(service);
  // A service that the administrator switched off releases no token, whatever capability is presented.
  if (cap.scope !== `${service}.token` || !plugin || plugin.crateOnly || plugin.auth.kind !== "oauth" ||
      !await isServiceEnabled(service)) {
    return NextResponse.json({ error: "Invalid service capability" }, { status: 403 });
  }

  try {
    const t = await getValidServiceAccessToken(cap.userId, service);
    return NextResponse.json({
      ok: true,
      access_token: t.accessToken,
      expires_at: t.expiresAt?.toISOString() ?? null,
      identity: t.identity,
      scope: t.scope,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    // The service id passed the plugin lookup above, so it is one of our own names.
    reportFailure(`Access token for ${service} could not be issued to its connector`, error);
    return NextResponse.json(
      { ok: false, error: "Unable to authorize the service" },
      { status: 502 },
    );
  }
}
