/**
 * Cron subsystem health — `cron.status {}`. Admin-only; surfaced in the
 * tenant-wide scheduler view as a read-only status pane.
 *
 *   GET /api/portal/scheduled-tasks/status  → { status }
 */
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/config";
import { listGatewayHandles } from "@/lib/gateways/registry";
import { reportFailure } from "@/lib/http/failure";
import { schedulerUser } from "@/lib/scheduler/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const session = await auth();
  const user = session?.user;
  if (!user?.id)
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (user.role !== "admin" || schedulerUser(user.id)?.role !== "admin")
    return NextResponse.json({ error: "forbidden" }, { status: 403 });

  try {
    // One gateway in shared mode; one per user otherwise (all reported).
    const gateways = await Promise.all(
      (await listGatewayHandles()).map(async (h) => ({ agentId: h.agentId, status: await h.client.call("cron.status", {}) })),
    );
    if (schedulerUser(user.id)?.role !== "admin") return NextResponse.json({ error: "forbidden" }, { status: 403 });
    return NextResponse.json({ status: gateways[0]?.status ?? null, gateways }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    reportFailure("Scheduler status could not be read from the gateway", error);
    return NextResponse.json(
      { error: "Unable to retrieve scheduler status." },
      { status: 502 },
    );
  }
}
