import { randomUUID } from "node:crypto";
import { unwrapToolCall, unwrapToolResult } from "./tool-call-wrapper";
import { and, eq, inArray } from "drizzle-orm";
import { gatewayClientFor } from "@/lib/gateways/registry";
import { getManagedMcpService, listManagedMcpServices } from "./managed-mcp";
import { db, schema } from "@/lib/db/client";
import { groupedServices } from "@/lib/flatcode/crates";

/**
 * Cross-service human-approval queue.
 *
 * OpenClaw has no primitive to gate an MCP tool call (its exec-approval gate is
 * shell-command shaped), so any controlled MCP action instead returns
 * `status: "PENDING_HUMAN_APPROVAL"` with an `approval` envelope describing who
 * must sign off, and composes — but never executes — the real request. This
 * module derives the queue of those pending actions straight from the session
 * transcripts the portal already reads, routes each to the right approver, and
 * records the decision in the existing `audit_log` table.
 *
 * Routing (`approverPolicy`):
 *   - { mode: "self" }            → the requester signs off on their own action
 *   - { mode: "role", role: "x" } → routed to whoever holds role x (e.g. loan → cfo)
 *
 * "Approve" records the sign-off + a confirmation ref; the pilot wires the real
 * EFX submit behind this same gate.
 */

export const PENDING_STATUS = "PENDING_HUMAN_APPROVAL";
export const APPROVE_ACTION = "approval.approved";
export const DENY_ACTION = "approval.denied";

export type ApproverMode = "self" | "role";
export interface ApproverPolicy {
  mode: ApproverMode;
  role?: string;
}

export interface PendingApproval {
  toolCallId: string;
  sessionKey?: string;
  origin?: "flatcode";
  expiresAt?: number;
  service: string;
  kind: string;
  title: string;
  toolName: string;
  requestedByAgentId: string;
  requestedByRole?: string;
  requestedByName?: string;
  approverPolicy: ApproverPolicy;
  amountUsd?: number;
  composedRequest?: unknown;
  /** Why the tool did not execute on its own (the envelope's `whyNotAutomatic`), for the approver. */
  reasons?: string[];
  composedAt: number;
  /** Why this is in the viewer's queue: their own action, or routed to their role. */
  routedToYou?: "self" | "role";
}

export type ApprovalDecision = "approved" | "denied";

export interface ResolvedApproval extends PendingApproval {
  decision: ApprovalDecision | "done" | "failed" | "expired";
  approverUserId?: string;
  approverName?: string;
  decidedAt: number;
  confirmationRef?: string;
  /** Human summary of the real effect applied on approve (e.g. new balances). */
  executionSummary?: string;
  /** Fixed Gateway diagnostic code only, never a provider error body. */
  rejection?: string;
}

// ── role resolution (per approval-bearing demo service) ────────────────────

/**
 * Demo services whose MCP tools compose human-approval actions. Personas
 * connect with a role in their service credential; the queue resolves each
 * viewer's role PER SERVICE — a user may hold different roles in each (e.g. a
 * user holding roles on two services at once). Harmless when a service is
 * absent: no credential rows → no agents → that service's queue is empty.
 */
/** Role-bearing services come from the plugin registry — no hardcoded list. */
function approvalServices(): string[] {
  // A FlatCrate-only service never runs on an OpenClaw agent, so no transcript
  // can hold an approval for it. Leaving those out keeps the inbox from scanning
  // the sessions of every member who saved a key for a Marketplace integration.
  return listManagedMcpServices().filter((s) => !s.crateOnly).map((s) => s.service);
}

interface RoleAgent {
  agentId: string;
  userId: string;
  role: string;
  name: string;
  /** Which service this (agent, role) pairing is for. */
  service: string;
}

/** Every persona connected to an approval-bearing demo service, with role + name. */
export function roleAgents(userId?: string): RoleAgent[] {
  const { users, serviceCredentials: credentials } = schema;
  const creds = db
    .select({ userId: users.id, agentId: users.agentId, name: users.identityName,
      email: users.email, service: credentials.service, data: credentials.data })
    .from(credentials)
    .innerJoin(users, eq(users.id, credentials.userId))
    .where(and(inArray(credentials.service, approvalServices()), userId === undefined ? undefined : eq(users.id, userId)))
    .all();
  const out: RoleAgent[] = [];
  for (const c of creds) {
    if (!c.agentId) continue;
    const role = (c.data as { role?: string } | null)?.role ?? "";
    out.push({
      agentId: c.agentId,
      userId: c.userId,
      role,
      name: c.name ?? c.email,
      service: c.service,
    });
  }
  return out;
}

// ── transcript scanning ─────────────────────────────────────────────────────

interface RawMsg {
  role?: string;
  content?: unknown;
  toolCallId?: string;
  toolName?: string;
  timestamp?: number;
}

function blockText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((b) =>
        b && typeof b === "object" && "text" in b
          ? String((b as { text?: unknown }).text ?? "")
          : "",
      )
      .join("");
  }
  return "";
}

/**
 * Map a flattened MCP tool name (`<prefix><agent>__<tool>`) back to the owning
 * service id via the registry, so the approval queue's executor lookup keys on
 * the authoritative descriptor id regardless of what the envelope claims.
 */
function serviceForToolName(toolName: string): string | undefined {
  for (const s of listManagedMcpServices()) {
    if (s.prefix && toolName.startsWith(s.prefix)) return s.service;
  }
  return undefined;
}

function agentIdFromSessionKey(sessionKey: string): string {
  // agent:<agentId>:<rest>
  const m = /^agent:([^:]+):/.exec(sessionKey);
  return m ? m[1] : "";
}

/** Scan one session's transcript for any action awaiting approval. */
async function scanSession(sessionKey: string): Promise<PendingApproval[]> {
  const client = await gatewayClientFor(agentIdFromSessionKey(sessionKey));
  const r = (await client.call("chat.history", { sessionKey })) as { messages?: RawMsg[] };
  const messages = Array.isArray(r.messages) ? r.messages : [];

  // Arguments by tool-call id. Under Tool Search the block is
  // `dispatch_action {id, args}`; unwrapToolCall gives the target's name and args.
  const argsById = new Map<string, Record<string, unknown>>();
  const nameById = new Map<string, string>();
  for (const m of messages) {
    if (String(m.role ?? "").toLowerCase() === "custom") continue; // display-only copies of target calls
    const blocks = Array.isArray(m.content) ? (m.content as unknown[]) : [];
    for (const raw of blocks) {
      const b = raw as Record<string, unknown>;
      if (b && typeof b === "object" && /tool_?call/i.test(String(b.type)) && typeof b.id === "string") {
        const call = unwrapToolCall(String(b.name ?? ""), b.arguments ?? b.input ?? {});
        argsById.set(b.id as string, (call.args && typeof call.args === "object" ? call.args : {}) as Record<string, unknown>);
        nameById.set(b.id as string, call.name);
      }
    }
  }

  const out: PendingApproval[] = [];
  for (const m of messages) {
    if (String(m.role ?? "").toLowerCase() !== "toolresult") continue;
    const id = m.toolCallId;
    if (!id) continue;
    let parsed: {
      status?: string;
      action?: string;
      approval?: {
        kind?: string;
        service?: string;
        title?: string;
        requestedByRole?: string;
        requestedByAgentId?: string;
        approverPolicy?: ApproverPolicy;
      };
      composedRequest?: unknown;
      composedTransfer?: unknown;
      whyNotAutomatic?: unknown;
    };
    // A dispatch result carries the target's text inside an envelope.
    const unwrapped = unwrapToolResult(String(m.toolName ?? ""), blockText(m.content));
    if (unwrapped.error !== undefined) continue; // the target never ran
    try {
      parsed = JSON.parse(unwrapped.text);
    } catch {
      continue;
    }
    if (parsed?.status !== PENDING_STATUS) continue;

    const env = parsed.approval;
    const args = argsById.get(id) ?? {};
    const toolName = unwrapped.targetName ?? nameById.get(id) ?? String(m.toolName ?? "");
    const kind = env?.kind ?? parsed.action ?? "approval";
    const amountUsd = typeof args.amountUsd === "number" ? args.amountUsd : undefined;
    out.push({
      toolCallId: id,
      sessionKey,
      service: serviceForToolName(toolName) ?? env?.service ?? "unknown",
      kind,
      title: env?.title ?? defaultTitle(kind, amountUsd),
      toolName,
      requestedByAgentId: env?.requestedByAgentId ?? agentIdFromSessionKey(sessionKey),
      requestedByRole: env?.requestedByRole,
      approverPolicy: env?.approverPolicy ?? { mode: "self" },
      amountUsd,
      composedRequest: parsed.composedRequest ?? parsed.composedTransfer,
      reasons: Array.isArray(parsed.whyNotAutomatic)
        ? parsed.whyNotAutomatic.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
        : undefined,
      composedAt: typeof m.timestamp === "number" ? m.timestamp : Date.now(),
    });
  }
  return out;
}

function defaultTitle(kind: string, amountUsd?: number): string {
  const label = kind.replace(/_/g, " ");
  return amountUsd != null
    ? `${label} — ${amountUsd.toLocaleString("en-US", { style: "currency", currency: "USD" })}`
    : label;
}

interface SessionRow {
  key?: string;
  sessionKey?: string;
}

async function recentSessionKeys(agentId: string, cap = 8): Promise<string[]> {
  const client = await gatewayClientFor(agentId);
  const r = (await client.call("sessions.list", { agentId, limit: 30 })) as { sessions?: SessionRow[] };
  const sessions = Array.isArray(r.sessions) ? r.sessions : [];
  return sessions
    .map((s) => s.key ?? s.sessionKey)
    .filter(
      (k): k is string =>
        typeof k === "string" &&
        k.startsWith(`agent:${agentId}:`) &&
        !k.includes(":dashboard:"),
    )
    .slice(0, cap);
}

// ── routing + audit ──────────────────────────────────────────────────────

/** Chat-as applies only to transcript queues, and only for a current admin. */
export function approvalViewer(user: { id: string; role: string }, agent?: string | null) {
  const { users } = schema;
  const columns = { id: users.id, agentId: users.agentId, role: users.role };
  const me = db.select(columns).from(users).where(eq(users.id, user.id)).get();
  if (agent && user.role === "admin" && me?.role === "admin") {
    return db.select(columns).from(users).where(eq(users.agentId, agent)).get();
  }
  return me;
}

function decisionRows() {
  return db
    .select()
    .from(schema.auditLog)
    .where(inArray(schema.auditLog.action, [APPROVE_ACTION, DENY_ACTION]))
    .all()
    .filter((row) => (row.metadata as { origin?: string } | null)?.origin !== "flatcode");
}

function tsMs(v: unknown): number {
  if (v instanceof Date) return v.getTime();
  if (typeof v === "number") return v;
  return 0;
}

/** Is this approval routed to the given viewer (self as requester, or by role)? */
export function routeFor(
  a: PendingApproval,
  viewerAgentId: string,
  viewerRole: string | undefined,
): "self" | "role" | null {
  if (a.approverPolicy.mode === "self") {
    return a.requestedByAgentId === viewerAgentId ? "self" : null;
  }
  if (a.approverPolicy.mode === "role") {
    return viewerRole && a.approverPolicy.role === viewerRole ? "role" : null;
  }
  return null;
}

/**
 * Pending + recently-resolved approvals routed to one viewer. Scans every
 * role-holder's sessions (so an approver sees actions a requester composed),
 * then filters to the ones this viewer is the designated approver for.
 */
export async function listApprovals(viewerAgentId: string) {
  const agents = roleAgents();
  const nameByAgent = new Map(agents.map((a) => [a.agentId, a.name]));
  const nameByUser = new Map(agents.map((a) => [a.userId, a.name]));
  // Viewer's role is resolved PER SERVICE (a user may hold a different role
  // on each connected service) — looked up per-approval in the loop below.
  const roleByAgentService = new Map(
    agents.map((a) => [`${a.service}::${a.agentId}`, a.role]),
  );

  // Scan every persona's sessions (bounded, de-duped — a user may appear under
  // multiple services). A self approval routes back to its requester; a role
  // approval routes to holders of that role IN THAT SERVICE.
  const scanTargets = Array.from(new Set(agents.map((a) => a.agentId)));
  if (!scanTargets.includes(viewerAgentId)) scanTargets.push(viewerAgentId);
  // A missing or offline gateway must not hide other queues from the viewer.
  const keyLists = await Promise.allSettled(scanTargets.map((a) => recentSessionKeys(a)));
  const allKeys = keyLists.flatMap((r) => r.status === "fulfilled" ? r.value : []);
  const sessions = await Promise.allSettled(allKeys.map(scanSession));
  const scanned = sessions.flatMap((r) => r.status === "fulfilled" ? r.value : []);
  const incomplete = [...keyLists, ...sessions].some((r) => r.status === "rejected");

  const rows = decisionRows();
  const decided = new Map<
    string,
    {
      decision: ApprovalDecision;
      approverUserId: string;
      decidedAt: number;
      confirmationRef?: string;
      executionSummary?: string;
    }
  >();
  for (const row of rows) {
    const md = (row.metadata ?? {}) as {
      toolCallId?: string;
      confirmationRef?: string;
      executionSummary?: string;
    };
    if (typeof md.toolCallId === "string") {
      decided.set(md.toolCallId, {
        decision: row.action === APPROVE_ACTION ? "approved" : "denied",
        approverUserId: row.actorUserId,
        decidedAt: tsMs(row.ts),
        confirmationRef: md.confirmationRef,
        executionSummary: md.executionSummary,
      });
    }
  }

  const pending: PendingApproval[] = [];
  const resolved: ResolvedApproval[] = [];
  for (const a of scanned) {
    const viewerRole = roleByAgentService.get(`${a.service}::${viewerAgentId}`);
    const route = routeFor(a, viewerAgentId, viewerRole);
    if (!route) continue;
    a.requestedByName = nameByAgent.get(a.requestedByAgentId);
    a.routedToYou = route;
    const d = decided.get(a.toolCallId);
    if (d) {
      resolved.push({
        ...a,
        ...d,
        approverName: nameByUser.get(d.approverUserId),
      });
    } else {
      pending.push(a);
    }
  }
  pending.sort((x, y) => y.composedAt - x.composedAt);
  resolved.sort((x, y) => y.decidedAt - x.decidedAt);
  return { pending, resolved, incomplete };
}

export async function findPending(
  viewerAgentId: string,
  toolCallId: string,
): Promise<PendingApproval | null> {
  const { pending } = await listApprovals(viewerAgentId);
  return pending.find((p) => p.toolCallId === toolCallId) ?? null;
}

export function makeConfirmationRef(kind: string): string {
  // Prefix derived from the kind — no per-service hardcoding in shared code.
  const prefix =
    "FC-" + (kind.replace(/[^a-z0-9]+/gi, "").slice(0, 6).toUpperCase() || "ACT");
  return `${prefix}-${randomUUID().slice(0, 8).toUpperCase()}`;
}

/** Both queues execute as the requester, never as an identity from the browser. */
export function executeApprovedRequest(
  pending: PendingApproval,
  approverUserId: string,
  targetUserId?: string | null,
) {
  const service = getManagedMcpService(pending.service);
  if (!service?.executeApproval) return null;
  const { users } = schema;
  const approver = db.select({ name: users.identityName, email: users.email })
    .from(users).where(eq(users.id, approverUserId)).get();
  return service.executeApproval({
    kind: pending.kind,
    composedRequest: pending.composedRequest,
    requestedByAgentId: agentIdFromSessionKey(pending.sessionKey ?? "") || pending.requestedByAgentId,
    approverName: approver?.name ?? approver?.email,
    approverUserId,
    targetUserId: targetUserId ?? undefined,
  });
}

/**
 * Record a sign-off decision in the audit log. Idempotent per tool-call id.
 */
export async function resolveApproval(opts: {
  pending: PendingApproval;
  decision: ApprovalDecision;
  approverUserId: string;
  targetUserId?: string | null;
}): Promise<{ confirmationRef?: string; alreadyResolved: boolean; executionSummary?: string }> {
  if (opts.pending.origin === "flatcode") throw new Error("Managed decisions require a database claim.");
  const prior = decisionRows().find(
    (r) => (r.metadata as { toolCallId?: string })?.toolCallId === opts.pending.toolCallId,
  );
  if (prior) {
    const md = prior.metadata as { confirmationRef?: string; executionSummary?: string };
    return {
      confirmationRef: md?.confirmationRef,
      executionSummary: md?.executionSummary,
      alreadyResolved: true,
    };
  }

  // On approve, perform the real effect via the owning service's executor
  // BEFORE recording — if execution throws, nothing is recorded and the item
  // stays pending for a retry. Deny records the rejection without executing.
  let executionSummary: string | undefined;
  if (opts.decision === "approved") {
    if (groupedServices().has(opts.pending.service)) throw new Error("This action requires a new request in its FlatCrate.");
    const res = await executeApprovedRequest(opts.pending, opts.approverUserId, opts.targetUserId);
    executionSummary = res?.summary;
  }

  const confirmationRef =
    opts.decision === "approved" ? makeConfirmationRef(opts.pending.kind) : undefined;
  await db.insert(schema.auditLog).values({
    id: randomUUID(),
    actorUserId: opts.approverUserId,
    action: opts.decision === "approved" ? APPROVE_ACTION : DENY_ACTION,
    targetUserId: opts.targetUserId ?? null,
    metadata: {
      toolCallId: opts.pending.toolCallId,
      kind: opts.pending.kind,
      service: opts.pending.service,
      title: opts.pending.title,
      sessionKey: opts.pending.sessionKey,
      requestedByAgentId: opts.pending.requestedByAgentId,
      amountUsd: opts.pending.amountUsd,
      confirmationRef,
      executionSummary,
    },
  });
  return { confirmationRef, alreadyResolved: false, executionSummary };
}
