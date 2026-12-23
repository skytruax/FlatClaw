import { NextResponse } from "next/server";
import "@/lib/openclaw/services/jira.plugin";
import { isServiceEnabled } from "@/lib/openclaw/managed-mcp";
import { resolveCapabilityToken } from "@/lib/oauth/capability-tokens";
import { jiraBinding, readJiraCredential } from "@/lib/credentials/jira";
import { reportFailure } from "@/lib/http/failure";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// One capability-scoped snapshot per tool call. No refresh token, client
// secret, or provider diagnostics may cross the loopback boundary.
export async function GET(req: Request) {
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
  if (!isLoopback)
    return NextResponse.json({ error: "loopback only" }, { status: 403 });

  const auth = req.headers.get("authorization") ?? "";
  const m = /^Bearer (\S+)$/i.exec(auth);
  if (!m) return NextResponse.json({ error: "missing bearer" }, { status: 401 });
  const token = m[1];

  const cap = await resolveCapabilityToken(token);
  if (!cap || cap.scope !== "jira.token" || !await isServiceEnabled("jira"))
    return NextResponse.json({ error: "invalid capability" }, { status: 401 });

  const headers = { "Cache-Control": "private, no-store" };
  try {
    const creds = await readJiraCredential(cap.userId);
    if (!creds) return NextResponse.json({ ok: false, error: "No Atlassian account" }, { status: 404, headers });
    // The OAuth round trip can outlive the user's grant or crate assignment.
    const live = await resolveCapabilityToken(token);
    if (live?.userId !== cap.userId || live.scope !== cap.scope || !await isServiceEnabled("jira") ||
        creds.binding !== jiraBinding(cap.userId)) {
      return NextResponse.json({ error: "Invalid capability" }, { status: 401, headers });
    }
    return NextResponse.json({
      ok: true, auth: creds.auth, binding: creds.binding, workspace_url: creds.workspaceUrl,
      ...(creds.auth === "oauth" ? { cloud_id: creds.cloudId, access_token: creds.accessToken }
        : { email: creds.email, api_token: creds.apiToken }),
    }, { headers });
  } catch (error) {
    reportFailure("Atlassian credential could not be issued to its connector", error);
    return NextResponse.json({ ok: false, error: "Unable to authorize Atlassian" }, { status: 502, headers });
  }
}
