import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/config";
import { db, schema } from "@/lib/db/client";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { moveWorkspacePath } from "@/lib/workspace/fs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Move a file or directory into another directory of the agent's workspace
 * (the Files panel's "Move to…" and drag-onto-folder).
 *
 *   POST /api/portal/workspace/move
 *     body: { from: string, to: string, userId?: string (admin only) }
 *     → { ok, kind, from, to }
 *
 * - Both paths are workspace-relative; absolute paths and `..` escapes are
 *   rejected by `moveWorkspacePath`; `to` is the destination directory (created
 *   when missing) and the entry keeps its name.
 * - Managed agent files, the workspace root, moving a directory into itself and
 *   overwriting an existing entry are refused.
 * - Audit-logged on every successful move.
 */
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as { userId?: string; from?: string; to?: string };
  const targetUserId = session.user.role === "admin" && body.userId ? body.userId : session.user.id;
  const from = String(body.from ?? "").trim();
  const to = String(body.to ?? "").trim();
  if (!from) return NextResponse.json({ error: "from required" }, { status: 400 });

  const rows = await db.select().from(schema.users).where(eq(schema.users.id, targetUserId)).limit(1);
  if (rows.length === 0 || !rows[0].agentId) {
    return NextResponse.json({ error: "no agent" }, { status: 404 });
  }

  try {
    const result = await moveWorkspacePath(rows[0].agentId, from, to);
    await db.insert(schema.auditLog).values({
      id: randomUUID(),
      actorUserId: session.user.id,
      action: `workspace.move.${result.kind}`,
      targetUserId,
      metadata: { from: result.from, to: result.to },
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}
