import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/config";
import { publicOrigin } from "@/lib/http/public-origin";
import { jiraReason } from "@/lib/openclaw/services/jira/rejection";
import "@/lib/openclaw/services";
import { decideApproval, isManagedApprovalId } from "@/lib/flatcode/approvals";
import {
  approvalViewer,
  findPending,
  resolveApproval,
  type ApprovalDecision,
} from "@/lib/openclaw/approvals";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Only the decision and id come from the browser, never an action snapshot. */
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user)
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  if (req.headers.get("origin") !== publicOrigin(req))
    return NextResponse.json({ error: "Use the Portal to make this change." }, { status: 403 });
  const body = (await req.json().catch(() => null)) as {
    toolCallId?: string;
    decision?: string;
    agent?: string;
  } | null;
  if (!body || typeof body.toolCallId !== "string" || (body.agent != null && typeof body.agent !== "string"))
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  const toolCallId = body.toolCallId;
  const decision: ApprovalDecision | null =
    body.decision === "approved"
      ? "approved"
      : body.decision === "denied"
        ? "denied"
        : null;
  if (!toolCallId || !decision)
    return NextResponse.json({ error: "bad request" }, { status: 400 });

  const missing = () => NextResponse.json({ error: "No such approval." }, { status: 404 });
  try {
    if (isManagedApprovalId(toolCallId)) {
      const result = await decideApproval(session.user.id, toolCallId, decision);
      if (!result) return missing();
      if (result.decision === "expired")
        return NextResponse.json({ ...result, ok: false, error: "This request expired." }, { status: 410 });
      if (result.decision === "busy")
        return NextResponse.json({ ...result, ok: false, error: "This service is busy with another request. Nothing was sent. Decide again in a moment." }, { status: 409 });
      if (result.decision === "failed")
        return NextResponse.json({ ...result, ok: false, error: jiraReason(result.rejection) ?? "Execution could not be confirmed. Check the service before sending another request." }, { status: 502 });
      return NextResponse.json({ ok: true, ...result });
    }

    const viewer = approvalViewer(session.user, body.agent);
    if (!viewer?.agentId) return missing();
    const pending = await findPending(viewer.agentId, toolCallId);
    if (!pending) return missing();
    const { confirmationRef, alreadyResolved, executionSummary } = await resolveApproval({
      pending,
      decision,
      approverUserId: session.user.id,
      targetUserId: viewer.id,
    });
    return NextResponse.json({
      ok: true,
      decision,
      confirmationRef,
      alreadyResolved,
      executionSummary,
    });
  } catch {
    return NextResponse.json(
      { ok: false, error: "Could not confirm this decision. Check the approval queue." },
      { status: 502 },
    );
  }
}
