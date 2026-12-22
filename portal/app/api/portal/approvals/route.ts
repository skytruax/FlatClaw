import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/config";
import "@/lib/openclaw/services";
import { approvalViewer } from "@/lib/openclaw/approvals";
import { approvalInbox } from "@/lib/flatcode/approvals";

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
    const inbox = await approvalInbox(viewer.agentId, viewer.id === session.user.id ? session.user.id : undefined);
    return NextResponse.json({
      agentId: viewer.agentId,
      targetUserId: viewer.id,
      ...inbox,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json(
      { error: "Could not load approvals." },
      { status: 502 },
    );
  }
}
