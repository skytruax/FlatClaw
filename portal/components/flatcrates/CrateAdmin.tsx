"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Box, FolderClosed, LayoutGrid, LockKeyhole, Plus, UsersRound } from "lucide-react";
import { ErrorMessage, request } from "@/components/flatcode/GatewayUI";
import type { crateSettings } from "@/lib/flatcode/crate-settings";
import type { CrateInput, FlatCrate } from "@/lib/flatcode/crates";
import { AccessBadge, accessLabels } from "./AccessBadge";
import TeamToolReviews from "./TeamToolReviews";

type Settings = ReturnType<typeof crateSettings>;
type Editor = FlatCrate | (CrateInput & Pick<FlatCrate, "toolReviews">);
type Member = CrateInput["members"][number];
type Service = Settings["services"][number];

const sources = [
  { id: "public", label: "Public catalog", Icon: LayoutGrid },
  { id: "private", label: "Private tools", Icon: LockKeyhole },
] as const;

function sourceOf(service: Service | undefined) {
  if (!service) return "unavailable";
  return service.public ? "public" : "private";
}

function MemberEditor({ members, accounts, services, onChange }: {
  members: Member[];
  accounts: ReadonlyMap<string, string>;
  services: ReadonlyMap<string, Service>;
  onChange: (members: Member[]) => void;
}) {
  const [selected, setSelected] = useState(members[0]?.userId);
  const heading = useRef<HTMLHeadingElement>(null);
  const byUser = new Map(members.map(m => [m.userId, m]));
  const [search, setSearch] = useState("");
  const active = byUser.get(selected) ?? members[0];
  const modes = new Map(active?.services.map(s => [s.id, s.mode]));
  const query = search.trim().toLowerCase();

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
            const catalog = grants.filter(s => services.get(s.id)?.public).length;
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
                    : <span>{grants.length ? `${catalog} public, ${grants.length - catalog} private (${writable} writable)` : "No team grants"}</span>}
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
        {!active ? <p className="mt-2 text-[hsl(var(--fc-fg-secondary))]">Add a member to set their access. New members start with read-only files and no team service grants.</p> : <>
          <label className="mt-4 grid items-center gap-2 rounded-lg bg-[hsl(var(--fc-bg-soft))] p-3 @sm:grid-cols-[1fr_11rem]">
            <span className="flex items-center gap-2 font-semibold"><FolderClosed size={17} aria-hidden />Shared files</span>
            <select className="fc-input min-w-0" aria-label="Shared files" name="files" value={active.files}
              onChange={e => update({ ...active, files: e.target.value === "write" ? "write" : "read" })}>
              <option value="read">{accessLabels.read}</option>
              <option value="write">{accessLabels.write}</option>
            </select>
          </label>
          <h3 className="fc-card-title mt-5">Team service grants</h3>
          <p className="mt-1 mb-3 text-[hsl(var(--fc-fg-secondary))]">Set access for this member in this team only. Read and write allows changes. Off removes the team grant, not personal defaults or self-service access.</p>
          <input type="search" className="fc-input w-full" placeholder="Find a service" aria-label="Find a service" value={search}
            onKeyDown={e => { if (e.key === "Enter") e.preventDefault(); }} onChange={e => setSearch(e.target.value)} />
          {sources.map(({ id, label, Icon }) => {
            const group = Array.from(services.values()).filter(s => sourceOf(s) === id);
            const matches = group.filter(s => `${s.name} ${s.id}`.toLowerCase().includes(query));
            return <section key={id} data-source={id} aria-labelledby={`grant-${id}`} className="mt-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h4 id={`grant-${id}`} className="fc-card-title flex items-center gap-2"><Icon size={16} aria-hidden />{label}</h4>
                <span className="fc-chip fc-chip-muted">{group.filter(s => modes.has(s.id)).length} of {group.length} assigned</span>
              </div>
              {!matches.length && <p className="text-[hsl(var(--fc-fg-secondary))]">{group.length ? "No matching services." : "No services installed."}</p>}
              <div className="max-h-72 overflow-y-auto px-1">
                {matches.map(s => {
                  const mode = modes.get(s.id);
                  const unavailable = mode && !s[mode];
                  return <label key={s.id} className="grid items-center gap-2 border-t border-[hsl(var(--fc-bg-tertiary))] py-2 @sm:grid-cols-[1fr_11rem] @sm:px-2">
                    <span className={`min-w-0 wrap-anywhere ${mode ? "font-semibold" : ""}`}>{s.name}
                      {s.read && !s.write && <span className="block text-xs font-normal text-[hsl(var(--fc-fg-secondary))]">Read tools only</span>}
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
              </div>
            </section>;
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
        {!draft && <button className="fc-btn fc-btn-primary" onClick={() => edit({ name: "", members: [], toolReviews: [] })}>
          <Plus size={16} aria-hidden /> New FlatCrate
        </button>}
      </div>
      {message && <p className="text-emerald-800 wrap-anywhere" role="status">{message}</p>}
      {!draft && !data.crates.length && <div className="fc-card p-6">
        <h2 className="fc-title text-lg">Create your first team workspace</h2>
        <p className="mt-2">Members share files. Their conversations, personal files and sign-ins stay separate.</p>
      </div>}
      {!draft && data.crates.map(c => <article key={c.id} className="fc-card @container p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="fc-title flex min-w-0 items-center gap-2 text-xl wrap-anywhere"><Box size={22} aria-hidden />{c.name}</h2>
          <button className="fc-btn fc-btn-secondary" aria-label={`Edit ${c.name}`} onClick={() => edit(c)}>Edit FlatCrate</button>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3 pb-2">
          <h3 className="font-semibold">Members ({c.members.length})</h3>
          <span className="fc-chip fc-chip-muted">Public self-service {c.allowAddons ? "on" : "off"}</span>
          <span className={c.toolReviews.length ? "fc-chip" : "fc-chip fc-chip-muted"}>
            Tool reviews: {c.toolReviews.length ? `${c.toolReviews.length} service${c.toolReviews.length === 1 ? "" : "s"}` : "off"}
          </span>
          {c.allowAddons && <span className="text-xs text-[hsl(var(--fc-fg-secondary))]">Only admin grants are shown below.</span>}
        </div>
        {!c.members.length && <p>No members. The workspace is closed.</p>}
        <ul>
          {c.members.map(member => <li key={member.userId} className="grid grid-cols-1 items-start gap-3 border-t border-[hsl(var(--fc-bg-tertiary))] py-4 last:pb-0 @2xl:grid-cols-3 @2xl:gap-6">
            <div className="min-w-0 space-y-2 wrap-anywhere">
              <p className="font-semibold">{accounts.get(member.userId)}</p>
              <div className="flex flex-wrap items-center gap-2 text-xs">Shared files <AccessBadge mode={member.files} /></div>
              {member.services.filter(s => !services.has(s.id)).map(s => (
                <p key={s.id} className="text-xs text-amber-800">Unavailable: {s.id}</p>
              ))}
            </div>
            {sources.map(({ id: source, label, Icon }) => {
              const grants = member.services.filter(s => sourceOf(services.get(s.id)) === source);
              return <section key={source} data-source={source} aria-label={label} className="min-w-0 space-y-1.5">
                <h4 className="flex items-center gap-2 font-semibold"><Icon size={15} aria-hidden />{label}</h4>
                {!grants.length && <p className="text-[hsl(var(--fc-fg-secondary))]">None assigned</p>}
                {grants.map(({ id, mode }) => {
                  const service = services.get(id);
                  return <div key={id} className="flex flex-wrap items-center justify-between gap-1 wrap-anywhere">
                    {service?.name}
                    {service?.[mode] ? <AccessBadge mode={mode} /> : <span className="text-xs text-amber-800">Unavailable</span>}
                  </div>;
                })}
              </section>;
            })}
          </li>)}
        </ul>
      </article>)}
      {draft && <form onSubmit={e => { e.preventDefault(); void save(draft); }}>
        <fieldset disabled={pending} className="fc-card min-w-0 space-y-6 p-4 sm:p-5">
          <label className="block max-w-lg font-semibold">FlatCrate name
            <input required maxLength={80} className="fc-input mt-2" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} />
          </label>
          <label className="flex items-start gap-3">
            <input type="checkbox" className="mt-1" checked={!!draft.allowAddons} onChange={e => setDraft({ ...draft, allowAddons: e.target.checked })} />
            <span><strong>Allow members to add public integrations to this team</strong>
              <span className="mt-1 block text-[hsl(var(--fc-fg-secondary))]">Members can add read-only tools from the public catalog for themselves. Only admins can grant writes or assign private tools. Turning this off removes optional team selections, not assigned permissions or saved credentials.</span></span>
          </label>
          <MemberEditor accounts={accounts} services={services} members={draft.members}
            onChange={members => setDraft({ ...draft, members })} />
          <TeamToolReviews members={draft.members} services={data.services} reviews={draft.toolReviews}
            onChange={toolReviews => setDraft({ ...draft, toolReviews })} />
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
