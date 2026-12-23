import "@/lib/openclaw/services";
import { authorize, deviceUser, refused } from "@/lib/flatcode/access";
import { approvalInbox, isManagedApprovalId } from "@/lib/flatcode/approvals";
import { reportFailure } from "@/lib/http/failure";
import type { PendingApproval, ResolvedApproval } from "@/lib/openclaw/approvals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Titles, reasons, arguments and agent call IDs may contain private content.
// Only the independent Portal session receives those fields or can make a decision.
function summary(item: PendingApproval | ResolvedApproval) {
  const managed = item.origin === "flatcode";
  const reference = managed && isManagedApprovalId(item.toolCallId) ? item.toolCallId : undefined;
  return {
    source: managed ? "gateway" : "agent",
    service: /^[a-z][\w-]{0,79}$/.test(item.service) ? item.service : "other",
    ...(reference && { reference }),
    ...("decision" in item ? { at: item.decidedAt, decision: item.decision } : { at: item.composedAt }),
    ...(reference && item.service === "jira" && "decision" in item && item.decision === "done" &&
      item.executionSummary && { executionSummary: item.executionSummary }),
    ...(reference && item.service === "jira" && "decision" in item && item.decision === "failed" &&
      item.rejection && { rejection: item.rejection }),
  };
}

export async function GET(req: Request) {
  const user = authorize(req);
  if (user instanceof Response) return user;
  if (req.headers.has("x-flatclaw-workspace") || new URL(req.url).search) {
    return refused(400, "account_only", "Approvals belong to your account.");
  }
  if (!user.agentId) return refused(403, "no_agent", "Approvals require a personal agent.");
  try {
    const { pending, resolved, incomplete } = await approvalInbox(user.agentId, user.userId);
    const live = deviceUser(user.keyId);
    if (!live || live.userId !== user.userId || live.agentId !== user.agentId) {
      return refused(403, "access_changed", "Your access changed. Refresh the connection.");
    }
    return Response.json({
      pending: pending.slice(0, 50).map(summary), resolved: resolved.slice(0, 50).map(summary),
      incomplete, truncated: pending.length > 50 || resolved.length > 50,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    reportFailure("Approvals list for a device could not be loaded", error);
    return refused(502, "inbox_unavailable", "Could not load approvals.");
  }
}
