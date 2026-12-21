import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { scheduleSessionTitle } from "@/lib/openclaw/session-titles";
import { auth } from "@/lib/auth/config";
import { db, schema } from "@/lib/db/client";
import { eq } from "drizzle-orm";
import { gatewayClientFor } from "@/lib/gateways/registry";
import { sessionBelongsToAgent } from "@/lib/openclaw/stream-events";
import { isAllowedChatCommand } from "@/lib/openclaw/chat-commands";
import { accessFor } from "@/lib/flatcode/access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user)
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as {
    targetUserId?: string;
    sessionKey?: string;
    message?: string;
    idempotencyKey?: string;
    /** Per-turn thinking-level override. openclaw prepends `/think <level>` to the message. */
    thinking?: string;
    /**
     * Dropped/pasted files & images, passed straight to openclaw's `chat.send`
     * (inlines small images for vision models, offloads large/other files to disk).
     * Each: { type:"image"|"file", mimeType, fileName, content:<base64-no-prefix> }.
     */
    attachments?: Array<{
      type?: string;
      mimeType?: string;
      fileName?: string;
      content?: string;
    }>;
  };

  // Whitelist of valid thinking levels (openclaw's set). Anything else is
  // dropped so the turn falls back to agents.defaults.thinkingDefault.
  const THINKING_LEVELS = new Set([
    "off",
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
    "adaptive",
    "max",
  ]);
  const thinking =
    typeof body.thinking === "string" && THINKING_LEVELS.has(body.thinking)
      ? body.thinking
      : undefined;

  const actor = session.user;
  const targetUserId = body.targetUserId ?? actor.id;
  const canSend = () => {
    const live = db.select({ role: schema.users.role }).from(schema.users).where(eq(schema.users.id, actor.id)).get();
    if (!live) return false;
    if (targetUserId === actor.id) return !accessFor(actor.id).enabled;
    return typeof targetUserId === "string" && actor.role === "admin" && live.role === "admin";
  };
  if (!canSend()) return NextResponse.json({ error: "Use your assigned chat workspace." }, { status: 403 });

  const targetRows = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, targetUserId))
    .limit(1);
  if (targetRows.length === 0)
    return NextResponse.json({ error: "no such user" }, { status: 404 });
  const target = targetRows[0];
  if (!target.agentId)
    return NextResponse.json(
      { error: "user is not provisioned as an agent" },
      { status: 400 },
    );

  const sessionKey = body.sessionKey ?? `agent:${target.agentId}:main`;
  // Chat As is also scoped to the explicitly selected target's agent.
  if (typeof sessionKey !== "string" || !sessionBelongsToAgent(sessionKey, target.agentId)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const message = String(body.message ?? "").trim();
  const attachments = Array.isArray(body.attachments) ? body.attachments : [];
  if (!message && attachments.length === 0)
    return NextResponse.json({ error: "empty message" }, { status: 400 });

  try {
    const client = await gatewayClientFor(target.agentId);
    if (!canSend() || db.select({ agentId: schema.users.agentId }).from(schema.users)
      .where(eq(schema.users.id, targetUserId)).get()?.agentId !== target.agentId) {
      return NextResponse.json({ error: "Chat access changed. Refresh the page." }, { status: 403 });
    }
    const result = await client.call("chat.send", {
      sessionKey,
      message,
      idempotencyKey: body.idempotencyKey ?? randomUUID(),
      // The gateway would otherwise run slash commands in this text with
      // owner rights — /restart, /model <id> -g and the rest. See
      // lib/openclaw/chat-commands.ts.
      suppressCommandInterpretation: !isAllowedChatCommand(message),
      ...(thinking ? { thinking } : {}),
      ...(attachments.length ? { attachments } : {}),
    });
    // Name the session from its content once the reply lands (1st, 2nd, 4th,
    // 8th… turn); fire-and-forget, same private model, never blocks the send.
    scheduleSessionTitle(target.agentId, sessionKey);
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      },
      { status: 502 },
    );
  }
}
