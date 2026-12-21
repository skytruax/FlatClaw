"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Box, FolderClosed, Plus, UsersRound } from "lucide-react";
import { ErrorMessage, request } from "@/components/flatcode/GatewayUI";
import type { crateSettings } from "@/lib/flatcode/crate-settings";
import type { CrateInput, FlatCrate } from "@/lib/flatcode/crates";
import { AccessBadge, accessLabels } from "./AccessBadge";

type Settings = ReturnType<typeof crateSettings>;
type Editor = FlatCrate | CrateInput;
type Member = CrateInput["members"][number];

function MemberEditor({ members, accounts, services, onChange }: {
  members: Member[];
  accounts: ReadonlyMap<string, string>;
  services: ReadonlyMap<string, Settings["services"][number]>;
  onChange: (members: Member[]) => void;
}) {
  const [selected, setSelected] = useState(members[0]?.userId);
  const heading = useRef<HTMLHeadingElement>(null);
  const byUser = new Map(members.map(m => [m.userId, m]));
  const active = byUser.get(selected) ?? members[0];

  function toggle(userId: string, checked: boolean) {
    if (checked) {
      onChange([...members, { userId, files: "read", services: [] }]);
      setSelected(userId);
    } else {
      onChange(members.filter(m => m.userId !== userId));
    }
  }
  function update(next: Member) {
    onChange(members.map(m => m.userId === next.userId ? next : m));
  }
  function setService(id: string, mode: string) {
    const grants = active.services.filter(s => s.id !== id);
    if (mode === "read" || mode === "write") grants.push({ id, mode });
    update({ ...active, services: grants });
  }

  return (
    <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-[2fr_3fr]">
      <div className="min-w-0 md:sticky md:top-4">
        <h2 className="fc-title flex items-center gap-2 text-lg"><UsersRound size={19} aria-hidden />Members ({members.length})</h2>
        <p id="member-help" className="mt-1 mb-3 text-[hsl(var(--fc-fg-secondary))]">Check to add, uncheck to remove. Select a member to edit their permissions.</p>
        <ul className="max-h-60 space-y-2 overflow-y-auto p-0.5 md:max-h-[55vh]">
          {Array.from(accounts, ([id, email]) => {
            const member = byUser.get(id);
            const editing = active?.userId === id;
            const grants = member?.services ?? [];
            const unavailable = grants.some(s => !services.get(s.id)?.[s.mode]);
            const writable = grants.filter(s => s.mode === "write").length;
            return <li key={id} className={"flex min-h-11 items-stretch rounded-lg border " + (editing
              ? "border-[hsl(var(--brand-accent))] bg-[hsl(var(--brand-accent)/.055)]"
              : "border-[hsl(var(--fc-bg-tertiary))] hover:bg-[hsl(var(--fc-bg-soft))]")}>
              <label className={`flex min-w-0 cursor-pointer items-center gap-3 px-3 py-2 wrap-anywhere ${member ? "shrink-0" : "flex-1"}`}>
                <input type="checkbox" aria-label={email} aria-describedby="member-help" checked={!!member}
                  className="size-4 shrink-0 accent-[hsl(var(--brand-accent-deep))]" onChange={e => toggle(id, e.target.checked)} />
                {!member && email}
              </label>
              {member && <button type="button" aria-pressed={editing} aria-label={`Edit permissions for ${email}`}
                aria-controls="member-permissions" aria-describedby={`summary-${id}`}
                onClick={() => { setSelected(id); heading.current?.focus(); }}
                className="min-w-0 flex-1 cursor-pointer rounded-md py-2 pr-3 text-left">
                <span className="flex items-center justify-between gap-2 font-semibold">
                  <span className="min-w-0 wrap-anywhere">{email}</span>
                  <span className={editing ? "fc-chip fc-chip-navy" : "fc-chip"}>{editing ? "Editing" : "Edit"}</span>
                </span>
                <span id={`summary-${id}`} className="mt-1 flex flex-wrap gap-x-3 text-xs text-[hsl(var(--fc-fg-secondary))]">
                  <span>Files: {accessLabels[member.files]}</span>
                  {unavailable ? <span className="text-amber-800">Review unavailable services</span>
                    : <span>{grants.length ? `Services: ${grants.length} (${writable} writable)` : "Services off"}</span>}
                </span>
              </button>}
            </li>;
          })}
        </ul>
      </div>
      <section id="member-permissions" aria-labelledby="permissions-for" className="@container min-w-0">
        <h2 ref={heading} id="permissions-for" tabIndex={-1} aria-live="polite" className="fc-title text-lg wrap-anywhere">
          {active ? <><span className="fc-eyebrow mb-1 block">Permissions for</span> {accounts.get(active.userId)}</> : "Permissions"}
        </h2>
        {!active ? <p className="mt-2 text-[hsl(var(--fc-fg-secondary))]">Add a member to set their access. New members can only read shared files. All services start off.</p> : <>
          <label className="mt-4 grid items-center gap-2 rounded-lg bg-[hsl(var(--fc-bg-soft))] p-3 @sm:grid-cols-[1fr_11rem]">
            <span className="flex items-center gap-2 font-semibold"><FolderClosed size={17} aria-hidden />Shared files</span>
            <select className="fc-input min-w-0" aria-label="Shared files" name="files" value={active.files}
              onChange={e => update({ ...active, files: e.target.value === "write" ? "write" : "read" })}>
              <option value="read">{accessLabels.read}</option>
              <option value="write">{accessLabels.write}</option>
            </select>
          </label>
          <h3 className="fc-card-title mt-5">MCP services</h3>
          <p className="mt-1 mb-3 text-[hsl(var(--fc-fg-secondary))]">Each member connects their own accounts. Off blocks the service here and does not restore personal access. OpenClaw restrictions and approvals still apply.</p>
          {Array.from(services.values(), s => {
            const mode = active.services.find(v => v.id === s.id)?.mode;
            const unavailable = mode && !s[mode];
            return <label key={s.id} className="grid items-center gap-2 border-t border-[hsl(var(--fc-bg-tertiary))] py-2.5 @sm:grid-cols-[1fr_11rem] @sm:px-3">
              <span className="min-w-0 wrap-anywhere">{s.name}
                {s.read && !s.write && <span className="block text-xs text-[hsl(var(--fc-fg-secondary))]">Read-only connector</span>}
                {(!s.enabled || s.hidden) && <span className="block text-xs text-amber-800">{s.enabled ? "Hidden in setup" : "Disabled in settings"}</span>}
              </span>
              <select className="fc-input min-w-0" aria-label={s.name} name={`service-${s.id}`}
                value={unavailable ? "unavailable" : mode ?? "off"} onChange={e => setService(s.id, e.target.value)}>
                {unavailable && <option value="unavailable" disabled>Unavailable</option>}
                <option value="off">Off</option>
                {s.read && <option value="read">{accessLabels.read}</option>}
                {s.write && <option value="write">{accessLabels.write}</option>}
              </select>
            </label>;
          })}
          {active.services.filter(v => !services.has(v.id)).map(({ id }) => (
            <div key={id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-amber-800 wrap-anywhere">
              {id} is unavailable.
              <button type="button" className="fc-btn fc-btn-sm fc-btn-secondary" aria-label={`Remove ${id}`} onClick={() => setService(id, "off")}>Remove</button>
            </div>
          ))}
        </>}
      </section>
    </div>
  );
}

export default function CrateAdmin({ initial }: { initial: Settings }) {
  const [data, setData] = useState(initial);
  const [draft, setDraft] = useState<Editor | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const accounts = new Map(data.accounts.map(a => [a.id, a.email]));
  const services = new Map(data.services.map(s => [s.id, s]));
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
        {!draft && <button className="fc-btn fc-btn-primary" onClick={() => edit({ name: "", members: [] })}>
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
        <div className="mt-4 grid gap-3 pb-2 font-semibold md:grid-cols-[2fr_9rem_3fr]">
          <h3>Members ({c.members.length})</h3>
          <span className="hidden md:block">Shared files</span>
          <span className="hidden md:block">MCP services</span>
        </div>
        {!c.members.length && <p>No members. The workspace is closed.</p>}
        <ul>
          {c.members.map(member => <li key={member.userId} className="grid grid-cols-1 items-start gap-2 border-t border-[hsl(var(--fc-bg-tertiary))] py-3 last:pb-0 md:grid-cols-[2fr_9rem_3fr] md:gap-3">
            <span className="font-medium wrap-anywhere">{accounts.get(member.userId)}</span>
            <div><span className="md:sr-only">Shared files: </span><AccessBadge mode={member.files} /></div>
            <div className="min-w-0 space-y-1">
              {!member.services.length && <span className="text-[hsl(var(--fc-fg-secondary))]">Services off</span>}
              {member.services.map(({ id, mode }) => {
                const service = services.get(id);
                return <div key={id} className="flex flex-wrap items-center justify-between gap-1 wrap-anywhere">
                  {service?.name ?? id}
                  {service?.[mode] ? <AccessBadge mode={mode} /> : <span className="text-xs text-amber-800">Unavailable</span>}
                </div>;
              })}
            </div>
          </li>)}
        </ul>
      </article>)}
      {draft && <form onSubmit={e => { e.preventDefault(); void save(draft); }}>
        <fieldset disabled={pending} className="fc-card min-w-0 space-y-6 p-4 sm:p-5">
          <label className="block max-w-lg font-semibold">FlatCrate name
            <input required maxLength={80} className="fc-input mt-2" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} />
          </label>
          <MemberEditor accounts={accounts} services={services} members={draft.members}
            onChange={members => setDraft({ ...draft, members })} />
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
