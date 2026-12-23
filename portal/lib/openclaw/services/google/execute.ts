/**
 * Executor for approved Google actions.
 *
 * The Google MCP never executes an approval-gated tool (gmail_send,
 * drive_delete, …): it captures the exact mutating REST call (method + url +
 * json, no credentials) and returns it as a PENDING_HUMAN_APPROVAL envelope.
 * On human approval the queue calls this with the composed request and the
 * requesting agent (derived from the session that composed it), and we replay
 * the call with a fresh access token for that user.
 *
 * Guards: only the requesting user's token is ever used, the target host must
 * be a googleapis.com API host, and only mutating methods are executable.
 */

import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { getValidServiceAccessToken } from "@/lib/credentials/oauth-token-bridge";
import { isServiceEnabled } from "@/lib/openclaw/managed-mcp";
import { googleMutation, replayGoogleMutation } from "./replay";

export async function executeGoogleApproval(input: {
  kind: string;
  composedRequest: unknown;
  requestedByAgentId?: string;
  targetUserId?: string;
}): Promise<{ summary: string } | null> {
  const action = googleMutation(input.kind, input.composedRequest);
  // An administrator who switched Google off also stops what was composed before.
  if (!await isServiceEnabled("google")) throw new Error("google approval: service is off");
  if (!input.requestedByAgentId) {
    throw new Error("google approval: missing requesting agent");
  }

  const rows = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.agentId, input.requestedByAgentId))
    .limit(1);
  const userId = rows[0]?.id;
  if (!userId || (input.targetUserId && input.targetUserId !== userId)) {
    throw new Error(`google approval: no user for agent ${input.requestedByAgentId}`);
  }
  return replayGoogleMutation(action, await getValidServiceAccessToken(userId, "google"));
}
