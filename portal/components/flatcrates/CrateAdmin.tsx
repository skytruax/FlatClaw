"use client";

import Link from "next/link";
import { useState } from "react";
import { Box, Plus, UsersRound } from "lucide-react";
import { ErrorMessage, request } from "@/components/flatcode/GatewayUI";
import type { crateSettings } from "@/lib/flatcode/crate-settings";
import type { CrateInput, FlatCrate } from "@/lib/flatcode/crates";

type Settings = ReturnType<typeof crateSettings>;
type Editor = FlatCrate | CrateInput;

export default function CrateAdmin({ initial }: { initial: Settings }) {
  const [data, setData] = useState(initial);
  const [draft, setDraft] = useState<Editor | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const names = new Map(data.services.map(s => [s.id, s.name]));
  function edit(row: Editor | null) {
    setMessage("");
    setError("");
    setDraft(row);
  }
  async function save(row: Editor) {
    setPending(true);
    setError("");
    try {
      const saved = await request<Settings>("/api/portal/flatcrates", "id" in row ? "PUT" : "POST", row);
      setData(saved);
      setDraft(null);
      setMessage("id" in row ? `${row.name} updated.` : `${row.name} created with a shared workspace.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save the FlatCrate.");
    } finally { setPending(false); }
  }
  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 text-sm sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-4 font-semibold text-[hsl(var(--brand-accent-deep))]">
          <Link href="/admin/gateway">Models and device access</Link>
          <Link href="/admin/settings#service-visibility">Service settings</Link>
          <Link href="/admin/audit?filter=gateway">Audit log</Link>
        </div>
        {!draft && <button className="fc-btn fc-btn-primary" onClick={() => edit({ name: "", members: [], services: [] })}>
          <Plus size={16} aria-hidden /> New FlatCrate
        </button>}
      </div>
      {message && <p className="text-emerald-800 wrap-anywhere" role="status">{message}</p>}
      {!draft && !data.crates.length && <div className="fc-card p-6">
        <h2 className="fc-title text-lg">Create your first team workspace</h2>
        <p className="mt-2">Members share files. Their conversations, personal files and sign-ins stay separate.</p>
      </div>}
      {!draft && data.crates.map(c => <article key={c.id} className="fc-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="fc-title flex min-w-0 items-center gap-2 text-xl wrap-anywhere"><Box size={22} aria-hidden />{c.name}</h2>
          <button className="fc-btn fc-btn-secondary" aria-label={`Edit ${c.name}`} onClick={() => edit(c)}>Edit FlatCrate</button>
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div><h3 className="mb-2 font-semibold">Members ({c.members.length})</h3>
            {data.accounts.filter(a => c.members.includes(a.id)).map(a => <p className="wrap-anywhere" key={a.id}>{a.email}</p>)}
            {!c.members.length && <p>No members. The workspace is closed.</p>}
          </div>
          <div><h3 className="mb-2 font-semibold">Services ({c.services.length})</h3>
            {c.services.map(s => <div key={s.id} className="flex flex-wrap justify-between gap-1 py-1"><span>{names.get(s.id) ?? s.id}</span>
              <span className="fc-chip fc-chip-muted">{s.mode === "read" ? "Read only" : "Read and write"}</span></div>)}
            {!c.services.length && <p>Files only</p>}
          </div>
        </div>
      </article>)}
      {draft && <form onSubmit={e => { e.preventDefault(); void save(draft); }}>
        <fieldset disabled={pending} className="fc-card min-w-0 space-y-6 p-5">
          <label className="block max-w-lg font-semibold">FlatCrate name
            <input required maxLength={80} className="fc-input mt-2" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} />
          </label>
          <div className="grid items-start gap-7 md:grid-cols-[2fr_3fr]">
            <div className="min-w-0">
              <h2 className="fc-title flex items-center gap-2 text-lg"><UsersRound size={19} aria-hidden />Members ({draft.members.length})</h2>
              <p className="mb-3 mt-1 text-[hsl(var(--fc-fg-secondary))]">Only members can open the shared workspace. Each connects their own accounts.</p>
              {data.accounts.map(a => <label key={a.id} className="flex cursor-pointer gap-2 border-t border-[hsl(var(--fc-bg-tertiary))] py-3 wrap-anywhere">
                <input type="checkbox" className="size-4 shrink-0" checked={draft.members.includes(a.id)} onChange={e => setDraft({ ...draft,
                  members: e.target.checked ? [...draft.members, a.id] : draft.members.filter(id => id !== a.id) })} />{a.email}
              </label>)}
            </div>
            <div className="min-w-0">
              <h2 className="fc-title text-lg">MCP services</h2>
              <p className="mb-3 mt-1 text-[hsl(var(--fc-fg-secondary))]">Set access separately for each service. Off blocks it here and does not restore personal access. OpenClaw restrictions and approvals still apply.</p>
              {data.services.map(s => <label key={s.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-[hsl(var(--fc-bg-tertiary))] py-3">
                <span className="min-w-0 wrap-anywhere">{s.name}
                  {!s.write && <span className="block text-xs text-[hsl(var(--fc-fg-secondary))]">Read-only connector</span>}
                  {(!s.enabled || s.hidden) && <span className="block text-xs text-amber-800">{s.enabled ? "Hidden in setup" : "Disabled in settings"}</span>}
                </span>
                <select className="fc-input max-w-44" aria-label={s.name} value={draft.services.find(v => v.id === s.id)?.mode ?? "off"}
                  onChange={e => {
                    const mode = e.target.value;
                    const services = draft.services.filter(v => v.id !== s.id);
                    if (mode === "read" || mode === "write") services.push({ id: s.id, mode });
                    setDraft({ ...draft, services });
                  }}>
                  <option value="off">Off</option>
                  {s.read && <option value="read">Read only</option>}
                  {s.write && <option value="write">Read and write</option>}
                </select>
              </label>)}
            </div>
          </div>
          {error && <ErrorMessage>{error}</ErrorMessage>}
          <div className="flex flex-wrap justify-end gap-3">
            <button type="button" className="fc-btn fc-btn-secondary" onClick={() => edit(null)}>Cancel</button>
            <button disabled={!draft.name.trim()} className="fc-btn fc-btn-primary">{pending ? "Saving..." : "id" in draft ? "Save changes" : "Create FlatCrate"}</button>
          </div>
        </fieldset>
      </form>}
    </div>
  );
}
