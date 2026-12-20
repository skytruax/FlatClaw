"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ArrowRight, RefreshCw, Search, Star } from "lucide-react";
import type { GatewayData } from "./AccessCard";
import { GatewayDialog, GatewayLoad } from "./GatewayUI";
import ModelAssignmentDialog from "./ModelAssignmentDialog";
import { PolicyCheck } from "./PolicyCheck";

interface Account {
  id: string;
  email: string;
  enabled: boolean | null;
  keys: number | null;
  models: { id: string; name: string; preferred: boolean }[];
  used: number | null;
  limit: number | null;
}

export default function GatewayOverview({ accounts }: { accounts: Account[] }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<{ id: string; email: string; action: "Check access" | "Assign models" } | null>(null);
  const [notice, setNotice] = useState("");
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const search = query.trim().toLowerCase();
  const matches = accounts.filter(row => row.email.toLowerCase().includes(search));
  const enabled = accounts.filter(row => row.enabled).length;
  return (
    <section className="fc-card text-sm" aria-labelledby="gateway-users">
      <div className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-6">
        <div>
          <h2 id="gateway-users" className="fc-title text-xl">User access</h2>
          <p className="mt-1 text-[hsl(var(--fc-fg-secondary))]">Gateway enabled for {enabled} of {accounts.length} users</p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <label className="relative min-w-0 flex-1">
            <Search aria-hidden size={16} className="absolute top-3 left-3 text-[hsl(var(--fc-fg-secondary))]" />
            <input type="search" className="fc-input pl-9" aria-label="Find by email" placeholder="Find by email"
              value={query} onChange={e => setQuery(e.target.value)} />
          </label>
          <button type="button" className="fc-btn fc-btn-secondary" disabled={pending} onClick={() => startTransition(() => router.refresh())}>
            <RefreshCw aria-hidden size={15} />{pending ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>
      {notice && <p role="status" className="px-4 pb-3 text-emerald-800 wrap-anywhere sm:px-6">{notice}</p>}
      <ul className="divide-y divide-[hsl(var(--fc-bg-tertiary))] border-y border-[hsl(var(--fc-bg-tertiary))]">
        {matches.map(({ id, email, enabled, keys, models, used, limit }) => {
          const reached = limit !== null && (used ?? 0) >= limit;
          return (
            <li key={id} className="grid grid-cols-2 items-center gap-4 p-4 sm:px-6 lg:grid-cols-[1.5fr_1fr_.6fr_1fr_auto]">
              <div className="col-span-2 min-w-0 lg:col-span-1">
                <h3 className="mb-1.5 font-semibold wrap-anywhere">{email}</h3>
                <span className={enabled ? "fc-chip bg-emerald-50 text-emerald-800" : "fc-chip fc-chip-muted"}>{enabled ? "Enabled" : "Disabled"}</span>
              </div>
              <div className="col-span-2 min-w-0 lg:col-span-1">
                <div className="mb-1 text-xs text-[hsl(var(--fc-fg-secondary))]">Assigned models</div>
                <div className="max-h-32 space-y-1 overflow-y-auto">
                  {!models.length && "Not set"}
                  {models.map(model => <div key={model.id} className="flex items-center gap-1.5 wrap-anywhere">
                    {model.preferred && <Star size={14} fill="currentColor" className="shrink-0 text-[hsl(var(--brand-accent-deep))]"
                      role="img" aria-label="Default model" />}
                    {model.name}
                  </div>)}
                </div>
              </div>
              <div><div className="mb-1 text-xs text-[hsl(var(--fc-fg-secondary))]">Valid keys</div>{keys ?? 0}</div>
              <div className="tabular-nums wrap-anywhere">
                <div className="mb-1 text-xs text-[hsl(var(--fc-fg-secondary))]">Tokens this week</div>
                <span className={reached ? "font-semibold text-amber-800" : ""}>{(used ?? 0).toLocaleString("en-US")} / {limit?.toLocaleString("en-US") ?? "Unlimited"}</span>
                {limit !== null && <div aria-hidden className="mt-1.5 h-1 overflow-hidden rounded-full bg-[hsl(var(--fc-bg-tertiary))]">
                  <div className={reached ? "h-full bg-amber-500" : "h-full bg-[hsl(var(--brand-accent))]"} style={{ width: `${Math.min(100, (used ?? 0) / limit * 100)}%` }} />
                </div>}
                {reached && <div className="text-xs text-amber-800">Limit reached</div>}
              </div>
              <div className="col-span-2 flex flex-wrap items-center gap-2 lg:col-span-1 lg:max-w-64 lg:justify-end">
                {(["Assign models", "Check access"] as const).map(action => (
                  <button key={action} type="button" className="fc-btn fc-btn-secondary fc-btn-sm" aria-haspopup="dialog"
                    onClick={() => { setNotice(""); setSelected({ id, email, action }); }}>{action}<span className="sr-only"> for {email}</span></button>
                ))}
                <Link className="fc-btn fc-btn-primary fc-btn-sm" href={`/admin/users/${encodeURIComponent(id)}#gateway-access`}>
                  Manage<span className="sr-only"> {email}</span> <ArrowRight size={14} aria-hidden />
                </Link>
              </div>
            </li>
          );
        })}
        {!matches.length && <li className="p-6">No matching users.</li>}
      </ul>
      <p className="p-4 text-xs leading-relaxed text-[hsl(var(--fc-fg-secondary))] sm:px-6">
        Valid keys exclude expired and revoked keys. Disabling access blocks all keys. Weekly usage includes uncached input and output across all devices and resets Monday at 00:00 UTC.
      </p>
      {selected?.action === "Assign models" && <ModelAssignmentDialog user={selected} close={() => setSelected(null)}
        onSaved={message => {
          setNotice(message);
          startTransition(() => router.refresh());
        }} />}
      {selected?.action === "Check access" && <GatewayDialog title={selected.action} pending={false} close={() => setSelected(null)}>
        <p className="font-semibold wrap-anywhere">{selected.email}</p>
        <GatewayLoad<GatewayData> url={`/api/portal/users/${encodeURIComponent(selected.id)}/gateway`}>
          {data => <PolicyCheck data={data} />}
        </GatewayLoad>
        <div className="flex justify-end"><button type="button" className="fc-btn fc-btn-secondary" onClick={() => setSelected(null)}>Close</button></div>
      </GatewayDialog>}
    </section>
  );
}
