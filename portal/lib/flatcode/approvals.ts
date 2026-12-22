import { randomBytes } from "node:crypto";
import { and, eq, gt, inArray, isNotNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { decrypt, encrypt } from "@/lib/crypto/aes-gcm";
import { db, schema } from "@/lib/db/client";
import {
  APPROVE_ACTION, DENY_ACTION, PENDING_STATUS, executeApprovedRequest,
  listApprovals, makeConfirmationRef, roleAgents, routeFor,
  type ApprovalDecision, type PendingApproval, type ResolvedApproval,
} from "@/lib/openclaw/approvals";
import { audit, gatewayOwner, scopedUser, type GatewayUser } from "./access";
import { groupedServices, serviceModeFor } from "./crates";

const approvals = schema.flatcodeApprovals;
type Row = typeof approvals.$inferSelect;
type Identity = Pick<Row, "id" | "userId" | "keyId" | "agentId" | "service" | "tool" | "crateId">;
const DAY = 86_400_000;

// Keep only the fields needed for review and execution. The authenticated
// client and the bridge supply the identity, service and raw MCP tool name.
const request = z.record(z.string(), z.unknown());
const envelopeSchema = z.object({
  status: z.literal(PENDING_STATUS),
  executed: z.literal(false).optional(),
  approval: z.object({
    kind: z.string().min(1),
    service: z.string().optional(),
    title: z.string().optional(),
    requestedByRole: z.string().optional(),
    approverPolicy: z.discriminatedUnion("mode", [
      z.object({ mode: z.literal("self") }),
      z.object({ mode: z.literal("role"), role: z.string().trim().min(1) }),
    ]),
  }),
  composedRequest: request.optional(),
  composedTransfer: request.optional(),
  whyNotAutomatic: z.array(z.string()).optional(),
});

function aad(row: Identity) {
  const fields = ["flatcode-approval", row.id, row.userId, row.keyId, row.agentId, row.service, row.tool];
  if (row.crateId) fields.push(row.crateId);
  return JSON.stringify(fields);
}

function activeRequester(row: Identity) {
  const current = gatewayOwner(row.keyId);
  return current?.userId === row.userId && current.agentId === row.agentId && (row.crateId
    ? serviceModeFor(row.userId, row.crateId, row.service) === "write"
    : !groupedServices().has(row.service) && current.access.services.includes(row.service));
}

// Run on queue activity, including the Portal's regular inbox refresh. A late
// sweep must not extend retention for a request that already expired.
function maintainQueue(now: Date) {
  db.update(approvals).set({ status: "expired", decidedAt: sql`${approvals.expiresAt}` })
    .where(and(eq(approvals.status, "pending"), lte(approvals.expiresAt, now))).run();
  db.update(approvals).set({ sealed: null })
    .where(and(isNotNull(approvals.sealed), lte(approvals.decidedAt, new Date(now.getTime() - 30 * DAY)))).run();
}

export async function queueApproval(
  user: GatewayUser, service: string, tool: string, envelope: unknown,
): Promise<string> {
  const parsed = envelopeSchema.safeParse(envelope);
  if (!parsed.success || !user.agentId || !user.access.services.includes(service)) {
    throw new Error("Cannot queue this approval.");
  }
  const { approval, whyNotAutomatic } = parsed.data;
  const composedRequest = parsed.data.composedRequest ?? parsed.data.composedTransfer;
  if (!composedRequest || (approval.service !== undefined && approval.service !== service) ||
      (composedRequest.tool !== undefined && composedRequest.tool !== tool)) {
    throw new Error("Invalid approval request.");
  }

  const base = process.env.PORTAL_PUBLIC_URL?.trim();
  const url = base ? new URL(base) : null;
  const origin = url && (url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "localhost"))
    ? url.origin : "";
  const id = `FC-${randomBytes(10).toString("hex").toUpperCase()}`;
  const identity = { id, userId: user.userId, keyId: user.keyId, agentId: user.agentId, service, tool, crateId: user.crateId ?? null };
  // A slow connector may return a proposal after the edit that expired its queue.
  if (!activeRequester(identity) || (user.crateId && scopedUser(user, user.crateId)?.crateRevision !== user.crateRevision)) {
    throw new Error("This connection is no longer available.");
  }
  const payload = JSON.stringify({ approval, composedRequest, whyNotAutomatic });
  const sealed = JSON.stringify(encrypt(payload, aad(identity)));
  const createdAt = new Date();
  maintainQueue(createdAt);
  db.insert(approvals).values({
    ...identity, sealed, status: "pending", createdAt, expiresAt: new Date(createdAt.getTime() + 7 * DAY),
  }).run();
  const who = approval.approverPolicy.mode === "self" ? "the user" : "the designated approver";
  return `Not done yet. This action needs approval (${id}). Tell ${who} to review it at ${origin}/me/approvals, and do not try again.`;
}

export function isManagedApprovalId(id: string) {
  return /^FC-[0-9A-F]{20}$/.test(id);
}

// Chat As can only inspect agent transcripts, never another user's managed requests.
export async function approvalInbox(agentId: string, ownUserId?: string) {
  const agent = await listApprovals(agentId);
  const managed = ownUserId ? listManagedApprovals(ownUserId) : null;
  return {
    pending: agent.pending.concat(managed?.pending ?? []).sort((a, b) => b.composedAt - a.composedAt),
    resolved: agent.resolved.concat(managed?.resolved ?? []).sort((a, b) => b.decidedAt - a.decidedAt),
    incomplete: agent.incomplete || !!managed?.incomplete,
  };
}

function viewer(userId: string) {
  const { users } = schema;
  const me = db.select({ agentId: users.agentId }).from(users).where(eq(users.id, userId)).get();
  const roles = new Map(roleAgents(userId).filter((a) => a.role).map((a) => [a.service, a.role]));
  return { userId, agentId: me?.agentId, roles };
}

function routedRequest(row: Row, me: ReturnType<typeof viewer>): PendingApproval | null {
  if (row.crateId && serviceModeFor(me.userId, row.crateId, row.service) !== "write") return null;
  if (!row.sealed || !me.agentId || (row.userId !== me.userId && !me.roles.has(row.service))) return null;
  const { approval, composedRequest, whyNotAutomatic } = JSON.parse(
    decrypt(JSON.parse(row.sealed), aad(row)),
  ) as Pick<z.infer<typeof envelopeSchema>, "approval" | "composedRequest" | "whyNotAutomatic">;
  if (approval.approverPolicy.mode === "self" && row.userId !== me.userId) return null;
  const item: PendingApproval = {
    origin: "flatcode",
    toolCallId: row.id,
    toolName: row.tool,
    service: row.service,
    kind: approval.kind,
    title: approval.title || row.tool.replaceAll("_", " "),
    requestedByAgentId: row.agentId,
    requestedByRole: approval.requestedByRole,
    approverPolicy: approval.approverPolicy,
    composedAt: row.createdAt.getTime(),
    expiresAt: row.expiresAt.getTime(),
    composedRequest: row.status === "pending" ? composedRequest : undefined,
    reasons: row.status === "pending" ? whyNotAutomatic : undefined,
  };
  const route = routeFor(item, me.agentId, me.roles.get(row.service));
  return route ? { ...item, routedToYou: route } : null;
}

export function listManagedApprovals(userId: string) {
  maintainQueue(new Date());
  const me = viewer(userId);
  const { users } = schema;
  const rows = db.select({ row: approvals, name: users.identityName, email: users.email })
    .from(approvals).innerJoin(users, eq(users.id, approvals.userId))
    .where(and(isNotNull(approvals.sealed), or(
      eq(approvals.userId, userId), inArray(approvals.service, [...me.roles.keys()]),
    ))).all();
  const pending: PendingApproval[] = [];
  const resolved: ResolvedApproval[] = [];
  let incomplete = false;
  for (const { row, name, email } of rows) {
    let item;
    try {
      item = routedRequest(row, me);
    } catch {
      // A damaged seal must not hide other requests or expose vault errors.
      incomplete = true;
      continue;
    }
    if (!item) continue;
    item.requestedByName = name ?? email;
    if (row.status === "pending") pending.push(item);
    else if (row.decidedAt) {
      resolved.push({
        ...item,
        decision: row.status as ResolvedApproval["decision"],
        decidedAt: row.decidedAt.getTime(),
        approverUserId: row.decidedBy ?? undefined,
        confirmationRef: row.confirmationRef ?? undefined,
      });
    }
  }
  return { pending, resolved, incomplete };
}

/** The session's actual user, never a Chat-as override, must hold the policy. */
export async function decideApproval(userId: string, id: string, decision: ApprovalDecision) {
  const now = new Date();
  maintainQueue(now);
  const row = db.select().from(approvals).where(eq(approvals.id, id)).get();
  if (!row) return null;
  const pending = routedRequest(row, viewer(userId));
  if (!pending) return null;

  // A durable claim precedes any external effect. Never retry an approved row,
  // even if the process exited between dispatch and recording the outcome.
  const metadata = {
    origin: "flatcode", toolCallId: id, service: row.service, tool: row.tool, requestedByAgentId: row.agentId, crateId: row.crateId,
  };
  const claimed = db.transaction((tx) => {
    const changed = tx.update(approvals).set({ status: decision, decidedAt: now, decidedBy: userId })
      .where(and(eq(approvals.id, id), eq(approvals.status, "pending"), gt(approvals.expiresAt, now)))
      .run().changes;
    if (changed && decision === "denied") audit(userId, DENY_ACTION, row.userId, metadata);
    return changed;
  });
  if (!claimed) {
    const prior = db.select({ status: approvals.status, confirmationRef: approvals.confirmationRef })
      .from(approvals).where(eq(approvals.id, id)).get();
    if (!prior) return null;
    return { decision: prior.status, alreadyResolved: true, confirmationRef: prior.confirmationRef ?? undefined };
  }
  if (decision === "denied") return { decision, alreadyResolved: false };

  let done = false;
  try {
    // The bridge imports queueApproval; only load its policy check at dispatch.
    const { checkTool, dispatchCrateApproval } = await import("./connections");
    if (pending.kind === "flatcrate.action") {
      done = row.userId === userId && pending.approverPolicy.mode === "self" && activeRequester(row) &&
        await dispatchCrateApproval(row, pending.composedRequest);
    } else if (activeRequester(row) && await checkTool(row.userId, row.service, row.tool, row.crateId)) {
      // Gateway I/O can outlive a device revocation or role change.
      const me = viewer(userId);
      if (activeRequester(row) && (!row.crateId || serviceModeFor(userId, row.crateId, row.service) === "write") &&
          me.agentId && routeFor(pending, me.agentId, me.roles.get(row.service))) {
        done = !!(await executeApprovedRequest(pending, userId, row.userId));
      }
    }
  } catch {
    // Service errors and summaries can contain request text or credentials.
    // Record a terminal failure and show only its safe status to the user.
    done = false;
  }

  const status = done ? "done" : "failed";
  const confirmationRef = done ? makeConfirmationRef(row.tool) : undefined;
  db.transaction((tx) => {
    tx.update(approvals).set({ status, confirmationRef })
      .where(and(eq(approvals.id, id), eq(approvals.status, "approved"))).run();
    audit(userId, done ? APPROVE_ACTION : "approval.failed", row.userId, { ...metadata, confirmationRef });
  });
  return { decision: status, alreadyResolved: false, confirmationRef };
}
