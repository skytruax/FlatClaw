import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/config";
import "@/lib/openclaw/services";
import { approvalViewer, listApprovals } from "@/lib/openclaw/approvals";
import { listManagedApprovals } from "@/lib/flatcode/approvals";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user)
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const agentOverride = new URL(req.url).searchParams.get("agent");

  const viewer = approvalViewer(session.user, agentOverride);
  if (!viewer?.agentId)
    return NextResponse.json({ error: "user has no agent" }, { status: 400 });

  try {
    const agent = await listApprovals(viewer.agentId);
    const managed = viewer.id === session.user.id ? listManagedApprovals(session.user.id) : null;
    return NextResponse.json({
      agentId: viewer.agentId,
      targetUserId: viewer.id,
      pending: agent.pending.concat(managed?.pending ?? []).sort((a, b) => b.composedAt - a.composedAt),
      resolved: agent.resolved.concat(managed?.resolved ?? []).sort((a, b) => b.decidedAt - a.decidedAt),
      incomplete: agent.incomplete || !!managed?.incomplete,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json(
      { error: "Could not load approvals." },
      { status: 502 },
    );
  }
}
