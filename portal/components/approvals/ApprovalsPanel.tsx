"use client";

import { Fragment, useEffect, useState } from "react";
import type { PendingApproval, ResolvedApproval } from "@/lib/openclaw/approvals";
import { jiraReason } from "@/lib/openclaw/services/jira/rejection";
import {
  Check,
  X,
  ShieldCheck,
  ChevronRight,
  BadgeCheck,
  ArrowLeftRight,
  Landmark,
  UserCheck,
  AlertTriangle,
  PhoneCall,
} from "lucide-react";

export interface ApprovalsData {
  agentId: string;
  pending: PendingApproval[];
  resolved: ResolvedApproval[];
  incomplete: boolean;
}

/** The chat badge and full inbox use the same polling and refresh triggers. */
export function useApprovals(agentId: string) {
  const [data, setData] = useState<ApprovalsData | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    const load = async () => {
      if (loading) return;
      loading = true;
      try {
        const response = await fetch(`/api/portal/approvals?agent=${encodeURIComponent(agentId)}`, {
          cache: "no-store", signal: controller.signal,
        });
        if (!response.ok) throw new Error("Could not load approvals.");
        const result = await response.json() as ApprovalsData;
        if (!controller.signal.aborted) {
          setData(result);
          setUnavailable(false);
        }
      } catch {
        if (!controller.signal.aborted) {
          setData(null);
          setUnavailable(true);
        }
      } finally {
        loading = false;
      }
    };
    void load();
    const timer = setInterval(load, 8_000);
    const onVisible = () => { if (document.visibilityState === "visible") void load(); };
    window.addEventListener("flatclaw:approvals-refresh", load);
    window.addEventListener("focus", load);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener("flatclaw:approvals-refresh", load);
      window.removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [agentId, revision]);
  return {
    agentId, data: data?.agentId === agentId ? data : null, unavailable,
    onChanged: () => setRevision((v) => v + 1),
  };
}

export function ApprovalsInbox({ agentId, requestId }: { agentId: string; requestId?: string }) {
  const inbox = useApprovals(agentId);
  return <ApprovalsPanel key={requestId} {...inbox} requestId={requestId} />;
}

function when(ts: number): string {
  if (!ts) return "";
  return new Date(ts).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function usd(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

function KindIcon({ kind }: { kind: string }) {
  if (kind === "loan_origination")
    return <Landmark className="w-3.5 h-3.5 text-[hsl(var(--brand-accent))]" />;
  if (kind === "transfer_funds")
    return <ArrowLeftRight className="w-3.5 h-3.5 text-[hsl(var(--brand-accent))]" />;
  if (kind === "escalation_adverse_event")
    return <AlertTriangle className="w-3.5 h-3.5 text-red-600" />;
  if (kind === "escalation_callback")
    return <PhoneCall className="w-3.5 h-3.5 text-[hsl(var(--brand-accent))]" />;
  return <ShieldCheck className="w-3.5 h-3.5 text-[hsl(var(--brand-accent))]" />;
}

interface CustomerContact {
  name?: string;
  phone?: string;
  email?: string;
  bestTime?: string;
}

/**
 * The facts an approver needs, pulled from the composed request: order,
 * amount, items, rule, reason, environment, and how to reach the customer.
 * Generic over services — unknown shapes simply render fewer rows; the raw
 * JSON stays one click away.
 */
function RequestSummary({ composed }: { composed: unknown }) {
  if (!composed || typeof composed !== "object") return null;
  const c = composed as Record<string, unknown>;
  const rows: Array<[string, string]> = [];
  const text = (v: unknown): string | null =>
    typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null;
  const add = (label: string, v: string | null) => {
    if (v) rows.push([label, v]);
  };
  if (c.args && typeof c.args === "object") {
    const args = c.args as Record<string, unknown>;
    add("To", text(args.to));
    add("Cc", text(args.cc));
    add("Bcc", text(args.bcc));
    add("Subject", text(args.subject));
    add("Body", text(args.body));
    add("Attachments", Array.isArray(args.attachments) ? String(args.attachments.length) : null);
  }
  add("Order", text(c.orderName) ?? text(c.order));
  if (typeof c.amountUsd === "number") add("Amount", usd(c.amountUsd));
  if (typeof c.valueUsd === "number") add("Goods value", usd(c.valueUsd));
  if (Array.isArray(c.items)) {
    const items = (c.items as Array<{ title?: string; quantity?: number }>)
      .map((i) => `${text(i?.quantity) ?? 1}× ${text(i?.title) ?? "item"}`)
      .join(", ");
    add("Items", items || null);
  }
  add("Rule", text(c.ruleId));
  add("Reason", text(c.reason) ?? text(c.staffNote) ?? text(c.summary));
  const contact = c.customerContact as CustomerContact | undefined;
  if (contact && typeof contact === "object") {
    const bits = [
      text(contact.name),
      text(contact.phone),
      text(contact.email),
      text(contact.bestTime) ? `best time ${contact.bestTime}` : null,
    ].filter((x): x is string => Boolean(x));
    add("Reach the customer", bits.length ? bits.join(" · ") : null);
  }
  add("Environment", text(c.environment));
  if (rows.length === 0) return null;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-0.5 text-[11px] leading-snug">
      {rows.map(([k, v]) => (
        <Fragment key={k}>
          <dt className="text-[hsl(var(--fc-fg-muted))] whitespace-nowrap">{k}</dt>
          <dd className="text-[hsl(var(--fc-fg-primary))] whitespace-pre-wrap break-words min-w-0 max-h-56 overflow-auto">{v}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

export default function ApprovalsPanel({
  agentId,
  requestId,
  data,
  unavailable,
  onChanged,
}: {
  agentId: string;
  requestId?: string;
  data: ApprovalsData | null;
  unavailable: boolean;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState(() => new Set(requestId ? [requestId] : []));
  const [error, setError] = useState<string | null>(null);
  const [output, setOutput] = useState("");

  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const resolve = async (toolCallId: string, decision: "approved" | "denied") => {
    setBusy(toolCallId);
    setError(null);
    setOutput("");
    try {
      const r = await fetch("/api/portal/approvals/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toolCallId, decision, agent: agentId }),
      });
      if (!r.ok) {
        const body = await r.json() as { error?: string };
        setError(body.error ?? `HTTP ${r.status}`);
      } else {
        const result = await r.json();
        if (typeof result.output === "string") setOutput(result.output);
      }
    } catch {
      setError("Could not confirm your decision. Check the queue before trying again.");
    } finally {
      setBusy(null);
      onChanged();
    }
  };

  const matches = (item: PendingApproval | ResolvedApproval) => !requestId ||
    (item.origin === "flatcode" && item.toolCallId === requestId);
  const pending = data?.pending.filter(matches) ?? [];
  const resolved = data?.resolved.filter(matches) ?? [];

  return (
    <div className="h-full overflow-y-auto p-3 space-y-4 text-sm">
      <p className="flex items-start gap-1.5 text-xs text-[hsl(var(--fc-fg-muted))]">
        <ShieldCheck className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[hsl(var(--brand-accent))]" />
        Review the request before approving. Approval allows the service to carry it out.
      </p>

      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
      {output && <pre className="whitespace-pre-wrap break-words max-h-72 overflow-auto text-xs">{output}</pre>}
      {data?.incomplete && <p role="status" className="text-xs">Some approvals could not be loaded.</p>}
      {unavailable ? (
        <p role="alert" className="text-xs text-red-600">Could not load approvals. Retrying automatically.</p>
      ) : !data ? (
        <p className="text-xs text-[hsl(var(--fc-fg-muted))]">Loading…</p>
      ) : pending.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[hsl(var(--fc-bg-tertiary))] px-3 py-6 text-center text-xs text-[hsl(var(--fc-fg-muted))]">
          {requestId && !resolved.length ? "This request is no longer available or is assigned to another approver." : "Nothing awaiting your approval."}
        </div>
      ) : (
        <div className="space-y-2.5">
          {pending.map((t) => {
            const isOpen = open.has(t.toolCallId);
            const routedFromOther = t.routedToYou === "role";
            const reasons = (t.reasons ?? []).slice(0, 4);
            return (
              <div
                key={t.toolCallId}
                className="rounded-lg ring-1 ring-[hsl(var(--brand-accent))/0.4] bg-[hsl(var(--fc-bg-soft))] overflow-hidden"
              >
                <div className="px-3 pt-2.5 pb-2 space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <KindIcon kind={t.kind} />
                    <span className="font-semibold text-[hsl(var(--fc-fg-primary))] leading-snug">
                      {t.title}
                    </span>
                  </div>
                  {t.origin === "flatcode" && (
                    <div className="text-[11px] break-words text-[hsl(var(--fc-fg-secondary))]">
                      FlatClaw Gateway · {t.service} · {t.toolName} · <span className="font-mono">{t.toolCallId}</span>
                    </div>
                  )}
                  {routedFromOther ? (
                    <div className="flex items-center gap-1 text-[11px] text-[hsl(var(--brand-primary))]">
                      <UserCheck className="w-3 h-3" />
                      Needs your sign-off as {t.approverPolicy.role} · requested by{" "}
                      {t.requestedByName ?? t.requestedByAgentId}
                      {t.requestedByRole ? ` (${t.requestedByRole})` : ""}
                    </div>
                  ) : (
                    <div className="text-[11px] text-[hsl(var(--fc-fg-muted))]">
                      Your action · self sign-off
                    </div>
                  )}
                  <RequestSummary composed={t.composedRequest} />
                  {reasons.length > 0 && (
                    <div className="text-[11px] text-[hsl(var(--fc-fg-secondary))]">
                      <div className="text-[10px] uppercase tracking-wider text-[hsl(var(--fc-fg-muted))] font-semibold">
                        Why it needs a person
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 leading-snug">
                        {reasons.map((r, i) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <div className="text-[10px] text-[hsl(var(--fc-fg-muted))]">
                    composed {when(t.composedAt)}
                    {t.expiresAt && ` · expires ${when(t.expiresAt)}`}
                  </div>
                </div>

                <div className="flex items-center gap-2 px-3 pb-2.5">
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => resolve(t.toolCallId, "approved")}
                    className="inline-flex items-center gap-1 rounded-md bg-[hsl(var(--brand-accent))] px-2.5 py-1 text-xs font-semibold text-[hsl(var(--brand-accent-fg))] hover:bg-[hsl(var(--brand-primary))] disabled:opacity-50"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Approve
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => resolve(t.toolCallId, "denied")}
                    className="inline-flex items-center gap-1 rounded-md ring-1 ring-[hsl(var(--fc-bg-tertiary))] px-2.5 py-1 text-xs font-medium text-[hsl(var(--fc-fg-secondary))] hover:bg-[hsl(var(--fc-bg-tertiary))/0.5] disabled:opacity-50"
                  >
                    <X className="w-3.5 h-3.5" />
                    Deny
                  </button>
                  {t.composedRequest != null && (
                    <button
                      type="button"
                      onClick={() => toggle(t.toolCallId)}
                      className="ml-auto inline-flex items-center gap-0.5 text-[11px] text-[hsl(var(--fc-fg-muted))] hover:text-[hsl(var(--fc-fg-secondary))]"
                    >
                      <ChevronRight
                        className={"w-3 h-3 transition-transform " + (isOpen ? "rotate-90" : "")}
                      />
                      Raw request
                    </button>
                  )}
                </div>
                {isOpen && t.composedRequest != null && (
                  <pre className="border-t border-[hsl(var(--fc-bg-tertiary))] px-3 py-2 text-[10.5px] font-mono whitespace-pre-wrap break-words bg-[hsl(var(--fc-bg-primary))] max-h-72 overflow-auto leading-relaxed">
                    {JSON.stringify(t.composedRequest, null, 2)}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}

      {resolved.length > 0 && (
        <div className="space-y-1.5 pt-1">
          <div className="text-[10px] uppercase tracking-wider text-[hsl(var(--fc-fg-muted))] font-semibold">
            Recent decisions
          </div>
          {resolved.slice(0, 12).map((t) => (
            <div
              key={t.toolCallId}
              className="rounded-md px-2.5 py-1.5 text-xs ring-1 ring-[hsl(var(--fc-bg-tertiary))] bg-[hsl(var(--fc-bg-surface))]"
            >
              <div className="flex flex-wrap items-center gap-2">
                {t.origin === "flatcode" && t.decision === "approved" ? (
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                ) : t.decision === "approved" || t.decision === "done" ? (
                  <BadgeCheck className="w-3.5 h-3.5 text-[hsl(var(--brand-accent))] shrink-0" />
                ) : (
                  <X className="w-3.5 h-3.5 text-red-600 shrink-0" />
                )}
                <span className="text-[hsl(var(--fc-fg-primary))] truncate">{t.title}</span>
                <span className="ml-auto text-[10px] text-[hsl(var(--fc-fg-muted))] shrink-0">
                  {t.origin === "flatcode" && t.decision === "approved" ? "approved, awaiting confirmation" : t.decision}
                  {t.confirmationRef && ` · ${t.confirmationRef}`}
                  {t.approverName ? ` · ${t.approverName}` : ""}
                  {" · "}
                  {when(t.decidedAt)}
                </span>
              </div>
              {t.origin === "flatcode" && (
                <div className="mt-1 pl-5 text-[10.5px] text-[hsl(var(--fc-fg-secondary))]">
                  FlatClaw Gateway · {t.service} · {t.toolCallId}
                  {t.decision === "failed" && `: ${jiraReason(t.rejection) ?? "Check the service before sending another request."}`}
                </div>
              )}
              {(t.decision === "approved" || t.decision === "done") && t.executionSummary && (
                <div className="mt-1 pl-5 text-[10.5px] text-[hsl(var(--brand-primary))]">
                  ✓ {t.executionSummary}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
