import { createHash, randomBytes } from "node:crypto";
import { and, count, desc, eq, gt, inArray, isNotNull, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { decrypt, encrypt } from "@/lib/crypto/aes-gcm";
import { db, schema } from "@/lib/db/client";
import {
  APPROVE_ACTION, DENY_ACTION, PENDING_STATUS, executeApprovedRequest,
  listApprovals, makeConfirmationRef, roleAgents, routeFor,
  type ApprovalDecision, type PendingApproval, type ResolvedApproval,
} from "@/lib/openclaw/approvals";
import { reportFailure } from "@/lib/http/failure";
import { audit, gatewayOwner, scopedUser, type GatewayUser } from "./access";
import { ConnectionBusy } from "./connections-client";
import { groupedServices, serviceModeFor } from "./crates";
import { requiresApproval } from "./write-policy";
import { JiraRejection, jiraReason } from "@/lib/openclaw/services/jira/rejection";

const approvals = schema.flatcodeApprovals;
type Row = typeof approvals.$inferSelect;
type Identity = Pick<Row, "id" | "userId" | "keyId" | "agentId" | "service" | "tool" | "crateId">;
const DAY = 86_400_000;
// One member's requests that still wait for a decision. A model that loops, or
// one write grant used carelessly, must not fill the queue: each request can
// hold 256 KiB, and the inbox decrypts what it lists on every poll.
const MAX_PENDING = 25;
const MAX_LISTED_PENDING = 200;
const MAX_LISTED_RESOLVED = 50;
// No dispatch runs this long. A row still "approved" after it lost its process.
const STALLED_MS = 15 * 60_000;

/** The member already has as many requests waiting as the queue holds for one person. */
export class ApprovalQueueFull extends Error {
  constructor() {
    super(`Not submitted. ${MAX_PENDING} actions already wait for review. Ask the user to decide them in the Portal under Approvals, then try again.`);
  }
}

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

function activeRequester(row: Identity, direct = false) {
  const current = gatewayOwner(row.keyId);
  return current?.userId === row.userId && current.agentId === row.agentId && (row.crateId
    ? permitsReview(row.userId, row.crateId, row.service, direct)
    : !groupedServices().has(row.service) && current.access.services.includes(row.service));
}

function permitsReview(userId: string, crateId: string, service: string, direct: boolean) {
  const mode = serviceModeFor(userId, crateId, service);
  // A reviewed lookup is still a lookup. Dispatch rechecks its exact tool grant.
  return mode === "write" || (direct && mode === "read");
}

// Run on queue activity, including the Portal's regular inbox refresh. A late
// sweep must not extend retention for a request that already expired.
function maintainQueue(now: Date) {
  db.update(approvals).set({ status: "expired", decidedAt: sql`${approvals.expiresAt}` })
    .where(and(eq(approvals.status, "pending"), lte(approvals.expiresAt, now))).run();
  db.update(approvals).set({ sealed: null })
    .where(and(isNotNull(approvals.sealed), lte(approvals.decidedAt, new Date(now.getTime() - 30 * DAY)))).run();
  // A restart between the claim and its outcome leaves a request "approved"
  // with nobody working on it. Whether it was sent is unknown: never retry it.
  db.update(approvals).set({ status: "failed" })
    .where(and(eq(approvals.status, "approved"), lte(approvals.decidedAt, new Date(now.getTime() - STALLED_MS)))).run();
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
  if (!activeRequester(identity, approval.kind === "flatcrate.tool") || (user.crateId && scopedUser(user, user.crateId)?.crateRevision !== user.crateRevision)) {
    throw new Error("This connection is no longer available.");
  }
  const payload = JSON.stringify({ approval, composedRequest, whyNotAutomatic });
  const sealed = JSON.stringify(encrypt(payload, aad(identity)));
  const createdAt = new Date();
  maintainQueue(createdAt);
  const waiting = db.select({ n: count() }).from(approvals)
    .where(and(eq(approvals.userId, user.userId), eq(approvals.status, "pending"))).get();
  if ((waiting?.n ?? 0) >= MAX_PENDING) throw new ApprovalQueueFull();
  db.insert(approvals).values({
    ...identity, sealed, status: "pending", createdAt, expiresAt: new Date(createdAt.getTime() + 7 * DAY),
  }).run();
  const who = approval.approverPolicy.mode === "self" ? "the user" : "the designated approver";
  return `Not done yet. This action needs approval (${id}). Tell ${who} to review it at ${origin}/me/approvals, and do not try again.`;
}

export function isManagedApprovalId(id: string) {
  return /^FC-[0-9A-F]{20}$/.test(id);
}

// Only the executor's fixed receipt can enter history, never a proposal field,
// arbitrary service summary or a link whose key differs from its label.
const jiraConfirmation = /^Created Jira issue \[([A-Z][A-Z0-9_]{0,63}-[1-9][0-9]{0,23})\]\(https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.atlassian\.net\/browse\/\1\)\.$/;
function jiraReceipt(row: Identity, summary: unknown) {
  if (row.service === "jira" && (row.tool === "create_issue" || row.tool === "jira_create_issue") &&
      typeof summary === "string" && jiraConfirmation.test(summary)) return summary;
}

function receiptSeal(row: Identity, item: Pick<PendingApproval, "kind" | "title" | "requestedByRole" | "approverPolicy">, summary: unknown, rejection?: string) {
  const executionSummary = jiraReceipt(row, summary);
  if ((!executionSummary && !jiraReason(rejection)) || item.kind !== row.tool || row.service !== "jira") return {};
  // Replace the spent proposal with the routing metadata and receipt in the
  // same update as `done`. The original AAD and retention still apply.
  const { kind, title, requestedByRole, approverPolicy } = item;
  const approval = { service: row.service, kind, title, requestedByRole, approverPolicy };
  return { sealed: JSON.stringify(encrypt(JSON.stringify({ approval, executionSummary, rejection }), aad(row))) };
}

// Only an explicit, fresh self-proposal from a compose-only connector can
// proceed automatically. In particular, never promote a role approval.
export function automaticRequest(service: string, tool: string, envelope: unknown) {
  const { approval, executed, composedRequest, composedTransfer, whyNotAutomatic } = envelopeSchema.parse(envelope);
  if (executed !== false || approval.approverPolicy.mode !== "self" || approval.service !== service ||
      approval.kind !== tool || composedRequest?.tool !== tool || composedTransfer || approval.requestedByRole ||
      whyNotAutomatic?.length) throw new Error("Invalid write proposal");
  return composedRequest;
}

// Insert a new claim, never find-and-approve a pending request. The same
// member's invocation cannot run twice, even across devices or a restart.
export async function runAutomaticWrite(
  user: GatewayUser, service: string, tool: string, writeId: string, execute: () => Promise<string | null>,
) {
  const { userId, keyId, agentId, crateId } = user;
  if (!agentId || !crateId || !user.access.services.includes(service) || !/^[a-f0-9]{32}$/.test(writeId)) return null;
  const id = "FC-" + createHash("sha256").update(JSON.stringify([userId, writeId])).digest("hex").slice(0, 20).toUpperCase();
  const identity = { id, userId, keyId, agentId, crateId, service, tool };
  const metadata = { origin: "flatcode", automatic: true, toolCallId: id, service, tool, requestedByAgentId: agentId, crateId };
  const now = new Date();
  const approval = { kind: tool, service, title: `Automatic: ${tool.replaceAll("_", " ")}`, approverPolicy: { mode: "self" as const } };
  const claimed = db.transaction(tx => {
    if (!activeRequester(identity) || scopedUser(user, crateId)?.crateRevision !== user.crateRevision ||
        requiresApproval(crateId, service, tool)) return false;
    // Keep a routed history entry, not a replayable request or a human signature.
    const sealed = JSON.stringify(encrypt(JSON.stringify({ approval }), aad(identity)));
    const inserted = tx.insert(approvals).values({ ...identity, sealed, status: "approved", createdAt: now,
      decidedAt: now, expiresAt: new Date(now.getTime() + STALLED_MS) }).onConflictDoNothing().run().changes;
    if (inserted) audit(userId, "flatcode.write.started", userId, metadata);
    return inserted === 1;
  });
  if (!claimed) return null;

  let summary: string | null = null;
  let rejection: JiraRejection | undefined;
  try {
    summary = await execute();
  } catch (error) {
    if (service === "jira" && error instanceof JiraRejection) rejection = error;
    else reportFailure("Automatic write could not be confirmed", error);
  }
  const status = summary ? "done" : "failed";
  const confirmationRef = summary ? makeConfirmationRef(tool) : undefined;
  db.transaction(tx => {
    tx.update(approvals).set({ status, confirmationRef, ...receiptSeal(identity, approval, summary, rejection?.reason) })
      .where(and(eq(approvals.id, id), eq(approvals.status, "approved"))).run();
    audit(userId, `flatcode.write.${status}`, userId, { ...metadata, confirmationRef });
  });
  if (rejection) throw rejection;
  return summary;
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

function routedRequest(row: Row, me: ReturnType<typeof viewer>) {
  if (!row.sealed || !me.agentId || (row.userId !== me.userId && !me.roles.has(row.service))) return null;
  const { approval, composedRequest, whyNotAutomatic, executionSummary, rejection } = JSON.parse(
    decrypt(JSON.parse(row.sealed), aad(row)),
  ) as Pick<z.infer<typeof envelopeSchema>, "approval" | "composedRequest" | "whyNotAutomatic"> & { executionSummary?: unknown; rejection?: string };
  if (row.crateId && !permitsReview(me.userId, row.crateId, row.service, approval.kind === "flatcrate.tool")) return null;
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
  if (!route) return null;
  const receipt = row.status === "done" && route === "self" && approval.kind === row.tool &&
    jiraReceipt(row, executionSummary);
  const rejected = row.status === "failed" && row.service === "jira" && route === "self" && approval.kind === row.tool && jiraReason(rejection);
  return { ...item, routedToYou: route, ...(receipt && activeRequester(row) && { executionSummary: receipt }),
    ...(rejected && activeRequester(row) && { rejection }) };
}

export function listManagedApprovals(userId: string) {
  maintainQueue(new Date());
  const me = viewer(userId);
  const { users } = schema;
  const mine = and(isNotNull(approvals.sealed), or(
    eq(approvals.userId, userId), inArray(approvals.service, [...me.roles.keys()]),
  ));
  const select = () => db.select({ row: approvals, name: users.identityName, email: users.email })
    .from(approvals).innerJoin(users, eq(users.id, approvals.userId));
  // Everything that still needs a decision and only the latest outcomes. The
  // inbox is polled every few seconds and decrypts each row it returns.
  const rows = [
    ...select().where(and(mine, eq(approvals.status, "pending"))).orderBy(desc(approvals.createdAt)).limit(MAX_LISTED_PENDING).all(),
    ...select().where(and(mine, ne(approvals.status, "pending"))).orderBy(desc(approvals.decidedAt)).limit(MAX_LISTED_RESOLVED).all(),
  ];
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
export async function decideApproval(userId: string, id: string, decision: ApprovalDecision): Promise<{
  decision: string; alreadyResolved: boolean; confirmationRef?: string; executionSummary?: string; rejection?: string; output?: string;
} | null> {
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
  let executionSummary: string | undefined;
  let rejection: string | undefined;
  let output: string | undefined;
  try {
    // The bridge imports queueApproval; only load its policy check at dispatch.
    const { checkTool, dispatchCrateApproval } = await import("./connections");
    const direct = pending.kind === "flatcrate.tool";
    if (pending.kind === "flatcrate.action" || direct) {
      const result = row.userId === userId && pending.approverPolicy.mode === "self" && activeRequester(row, direct) &&
        await dispatchCrateApproval(row, pending.composedRequest, direct);
      done = !!result;
      if (result && typeof result === "object") output = result.output;
    } else if (activeRequester(row) && await checkTool(row.userId, row.service, row.tool, row.crateId)) {
      // Gateway I/O can outlive a device revocation or role change.
      const me = viewer(userId);
      if (activeRequester(row) && (!row.crateId || serviceModeFor(userId, row.crateId, row.service) === "write") &&
          me.agentId && routeFor(pending, me.agentId, me.roles.get(row.service))) {
        const result = await executeApprovedRequest(pending, userId, row.userId);
        done = !!result;
        if (result && row.service === "jira" && (row.tool === "create_issue" || row.tool === "jira_create_issue")) {
          executionSummary = result.summary;
        }
      }
    }
  } catch (error) {
    if (error instanceof ConnectionBusy) {
      // The connector was serving another request of this member and refused
      // before this one started. Nothing was sent, so the request goes back to
      // the queue and the reviewer can decide again in a moment.
      db.update(approvals).set({ status: "pending", decidedAt: null, decidedBy: null })
        .where(and(eq(approvals.id, id), eq(approvals.status, "approved"))).run();
      return { decision: "busy" as const, alreadyResolved: false };
    }
    // Service errors and summaries can contain request text or credentials.
    // Record a terminal failure and show only its safe status to the user.
    if (row.service === "jira" && error instanceof JiraRejection) rejection = error.reason;
    else reportFailure("Approved action could not be confirmed", error);
    done = false;
  }

  const status = done ? "done" : "failed";
  const confirmationRef = done ? makeConfirmationRef(row.tool) : undefined;
  db.transaction((tx) => {
    tx.update(approvals).set({ status, confirmationRef, ...receiptSeal(row, pending, executionSummary, rejection) })
      .where(and(eq(approvals.id, id), eq(approvals.status, "approved"))).run();
    audit(userId, done ? APPROVE_ACTION : "approval.failed", row.userId, { ...metadata, confirmationRef });
  });
  return { decision: status, alreadyResolved: false, confirmationRef, ...(executionSummary && { executionSummary }),
    ...(rejection && { rejection }), ...(output && { output }) };
}
