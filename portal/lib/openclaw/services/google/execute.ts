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

const automaticBatchOperations = new Map([["docs_append", "insertText"], ["sheets_add_tab", "addSheet"], ["append_table_rows", "appendCells"]]);

export async function executeGoogleApproval(input: {
  kind: string;
  composedRequest: unknown;
  requestedByAgentId?: string;
  targetUserId?: string;
  canDispatch?: () => Promise<boolean>;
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
  const token = await getValidServiceAccessToken(userId, "google");
  if (input.canDispatch) {
    // These specific tools each compose a single append/add operation, not
    // permission to submit arbitrary changes to a shared batch endpoint.
    const operation = automaticBatchOperations.get(input.kind);
    const batch = action.json?.requests;
    if (operation && (!Array.isArray(batch) || batch.length !== 1 || !batch[0] || Object.keys(batch[0]).length !== 1 ||
        !Object.hasOwn(batch[0], operation))) throw new Error("Invalid automatic Google operation");
    if (!action.account || !await input.canDispatch()) throw new Error("Google approval changed");
  }
  return replayGoogleMutation(action, token);
}
