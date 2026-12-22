"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Check, ChevronDown, Plus, Search } from "lucide-react";
import type { addonLibrary } from "@/lib/flatcode/addons";
import { request } from "@/components/flatcode/GatewayUI";

type Inventory = ReturnType<typeof addonLibrary>;
type Integration = Inventory[number];
const aliases: Record<string, string> = {
  google: "Google Docs Sheets Slides Forms Gmail Drive Calendar Contacts",
  jira: "Atlassian Jira Confluence", microsoft365: "Office Outlook OneDrive Microsoft 365",
  lucidchart: "Lucid charts flowcharts diagrams", github: "GitHub code PR",
};

function matchesQuery(query: string) {
  const words = query.trim().toLowerCase().split(/\s+/);
  return (value: string) => {
    const text = value.toLowerCase();
    return words.every(word => text.includes(word));
  };
}

function ToolLists({ item, query, canPropose }: { item: Integration; query: string; canPropose: boolean }) {
  const [open, setOpen] = useState<"reads" | "actions">();
  const [localQuery, setLocalQuery] = useState<string>();
  const names = open ? item[open] : [];
  const searchable = names.length > 6;
  const matches = matchesQuery(query);
  const filter = localQuery ?? (searchable && !matches(item.name) && names.some(matches) ? query : "");
  const visible = filter ? names.filter(matchesQuery(filter)) : names;
  return <div className="min-w-0 text-xs">
    <div className="flex flex-wrap gap-2">
      {(["reads", "actions"] as const).map(key => {
        const count = item[key].length;
        return <button key={key} type="button" aria-expanded={open === key} disabled={!count}
          className={`fc-btn fc-btn-sm min-h-8 ${open === key ? "fc-btn-primary" : "fc-btn-secondary"}`}
          onClick={() => { setOpen(open === key ? undefined : key); setLocalQuery(undefined); }}>
          {key === "reads" ? "Read tools" : "Actions"} ({count})<span className="sr-only"> for {item.name}</span>
          {!!count && <ChevronDown size={14} aria-hidden className={open === key ? "rotate-180" : ""} />}
        </button>;
      })}
    </div>
    {open && <div className="mt-2 space-y-2 rounded-md bg-[hsl(var(--fc-bg-soft))] p-3">
      {open === "actions" && <p>{canPropose ? "You can propose changes in this team. Each change needs approval."
        : "Preview only. Actions require a team write grant and approval for each change."}</p>}
      {searchable && <input type="search" className="fc-input min-w-0" aria-label={`Filter ${item.name} tools`}
        placeholder="Filter tools" value={filter} onChange={e => setLocalQuery(e.target.value)} />}
      {filter && <p role="status">{visible.length ? `${visible.length} of ${names.length} tools` : "No matching tools."}</p>}
      {!!visible.length && <ul aria-label={`${item.name} ${open === "reads" ? "read tools" : "actions"}`} tabIndex={0}
        className="max-h-56 divide-y divide-[hsl(var(--fc-bg-tertiary))] overflow-y-auto wrap-anywhere">
        {visible.map(name => <li key={name} className="py-1.5">
          <p className="font-semibold first-letter:uppercase">{name.replace(/[_.-]+/g, " ")}</p>
          <code className="text-[hsl(var(--fc-fg-secondary))]">{name}</code>
        </li>)}
      </ul>}
    </div>}
  </div>;
}

export default function AddonLibrary({ items, teams = [], admin = false }: {
  items: Inventory; teams?: { id: string; name: string; allowAddons?: boolean }[]; admin?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [onlyAdded, setOnlyAdded] = useState(false);
  const [target, setTarget] = useState(admin ? "everyone" : "personal");
  const assignedOnly = target !== "personal" && !admin && !teams.find(team => team.id === target)?.allowAddons;
  const [notice, setNotice] = useState<{ message: string; error?: boolean; connect?: string }>();
  const categories = [...new Set(items.map(s => s.category))].sort();
  const selected = (s: Integration) => admin ? s.everyone : target === "personal" ? s.personal : s.teams.includes(target);
  const managed = (s: Integration) => {
    if (admin) return;
    if (target === "personal") return s.everyone ? "read" : undefined;
    return s.grants.find(grant => grant.crateId === target)?.mode;
  };
  const added = items.filter(s => selected(s) || managed(s));
  const matches = matchesQuery(query);
  const results = (onlyAdded ? added : items).filter(s => (!filter || s.category === filter) &&
    matches([s.name, aliases[s.id], s.category, s.description, ...s.reads, ...s.actions].join(" ")));

  function change(item: Integration) {
    const add = !selected(item);
    if (admin && !window.confirm(add ? `Add ${item.name} as a read-only default to every member's personal workspace, including new accounts? This does not change team grants or share credentials.`
      : `Stop adding ${item.name} for everyone? Individual selections and team grants will stay in place.`)) return;
    setNotice(undefined);
    start(async () => {
      try {
        await request("/api/portal/me/addons", "POST", { service: item.id, workspace: target, add });
        const connect = !admin && add && item.auth !== "No sign-in" ? item.id : undefined;
        setNotice({ message: `${item.name} ${add ? "added" : "removed"}${admin ? " as a default" : ""}.` +
          (!add ? " Saved credentials are unchanged." : ""), connect });
        router.refresh();
      } catch (e) { setNotice({ message: e instanceof Error ? e.message : "Could not save your selection.", error: true }); }
    });
  }

  return <section id="browse" data-source="public" aria-labelledby="browse-heading" className="min-w-0 scroll-mt-24 space-y-4 border-t border-[hsl(var(--fc-bg-tertiary))] pt-6 text-sm">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-2xl">
        <p className="fc-eyebrow mb-1">Public catalog</p>
        <h2 className="fc-title text-xl" id="browse-heading">{admin ? "Integrations for everyone" : "Browse integrations"}</h2>
        <p className="mt-1 text-[hsl(var(--fc-fg-secondary))]">{admin
          ? "Choose read-only defaults for every personal workspace, including future members. Members use their own accounts. To assign team access instead, edit a FlatCrate above."
          : "Anything you add here is read-only, even in a team. Your administrator assigns private tools separately. Sign in once per account, then refresh Connections in your app."}</p>
        <p className="mt-1 text-[hsl(var(--fc-fg-secondary))]">Only an explicit team write grant lets a member propose changes. Each change needs approval.
          Browser sign-in and API tokens can expose different tools. Provider permissions and admin policy still apply.</p>
      </div>
      {!admin && !!teams.length && <label className="min-w-0 max-w-full space-y-1 font-semibold">Workspace
        <select className="fc-input block max-w-full" value={target} disabled={pending} onChange={e => { setTarget(e.target.value); setNotice(undefined); }}>
          <option value="personal">My personal workspace</option>
          {teams.map(c => <option value={c.id} key={c.id}>{c.name} ({c.allowAddons ? "just me" : "admin managed"})</option>)}
        </select>
      </label>}
    </div>
    {assignedOnly && <p>This team is managed by an administrator. Ask them to assign or change your access.</p>}
    <div className="grid items-center gap-3 sm:grid-cols-[minmax(12rem,1fr)_auto] lg:grid-cols-[1fr_auto_auto]">
      <label className="relative min-w-0">
        <Search size={17} className="absolute top-1/2 left-3 -translate-y-1/2 text-[hsl(var(--fc-fg-muted))]" aria-hidden />
        <input type="search" aria-label="Search integrations" className="fc-input w-full pl-10!" value={query}
          onChange={e => setQuery(e.target.value)} placeholder="Search apps, read tools and actions" />
      </label>
      <select className="fc-input" value={filter} aria-label="Category" onChange={e => setFilter(e.target.value)}>
        <option value="">All categories</option>
        {categories.map(c => <option value={c} key={c}>{c}</option>)}
      </select>
      <div className="flex items-center gap-1">
        {[false, true].map(addedOnly => <button type="button" key={String(addedOnly)} aria-pressed={onlyAdded === addedOnly}
          className={`fc-btn fc-btn-sm ${onlyAdded === addedOnly ? "fc-btn-primary" : "fc-btn-secondary"}`}
          onClick={() => setOnlyAdded(addedOnly)}>{addedOnly ? `${admin ? "Defaults" : "Added"} (${added.length})` : `All (${items.length})`}</button>)}
      </div>
    </div>
    {notice && <p role={notice.error ? "alert" : "status"} className={notice.error ? "text-red-700" : "text-emerald-800"}>
      {notice.message} {notice.connect && <a className="font-semibold underline" href={`#connection-${notice.connect}`}>Check your connection</a>}
    </p>}
    {!results.length && <p className="fc-card p-5" role="status">{!items.length ? "No integrations are available. Check with your administrator." :
      <>No matches. <button className="font-semibold underline" onClick={() => { setOnlyAdded(false); setFilter(""); setQuery(""); }}>Show all integrations</button></>}</p>}
    <ul className="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-3">
      {results.map(s => {
        const grant = managed(s);
        const chosen = selected(s);
        const source = admin ? "Default for everyone" : !grant ? "Added" : target === "personal" ? "Added by admin for everyone" : "Team grant";
        return <li key={s.id} className="fc-card flex min-w-0 flex-col gap-3 self-stretch p-4 wrap-anywhere">
          <div className="flex items-center gap-3">
            <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl bg-[hsl(var(--brand-accent)/.1)] font-bold text-[hsl(var(--brand-accent-deep))]">
              {(s.name.split(/\s+/).filter(w => /^\w/.test(w)).slice(0, 2).map(w => w[0]).join("") || s.name[0]).toUpperCase()}
            </span>
            <div className="min-w-0"><h3 className="fc-card-title">{s.name}</h3>
              <p className="text-xs text-[hsl(var(--fc-fg-secondary))]">{s.category}</p></div>
          </div>
          <p className="grow text-[hsl(var(--fc-fg-secondary))]">{s.description}</p>
          <ToolLists item={s} query={query} canPropose={grant === "write"} />
          <details className="text-xs leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
            <summary className="cursor-pointer font-semibold">{s.auth} &middot; Access and setup</summary>
            <p className="mt-2">{s.help || (admin ? "Members connect their own accounts in My FlatCrates." : "Add this integration, then connect your own account above.")}</p>
            <div className="mt-2 flex flex-wrap gap-3">
              {s.setup && <a className="inline-flex items-center underline" href={s.setup} target="_blank" rel="noreferrer">Provider setup <ArrowUpRight size={13} aria-hidden /></a>}
              {s.source && <a href={s.source} target="_blank" rel="noreferrer" className="inline-flex items-center underline">Source <ArrowUpRight size={13} aria-hidden /></a>}
            </div>
          </details>
          <div className="flex min-h-8 flex-wrap items-center justify-between gap-2 border-t border-[hsl(var(--fc-bg-tertiary))] pt-3">
            {grant || chosen ? <span className="flex items-center gap-1 text-xs font-semibold text-emerald-800"><Check size={15} aria-hidden />
              {source} &middot; {grant === "write" ? "Read and write" : "Read only"}</span>
              : <span className="text-xs">{admin ? "Not a default" : "Not added"}</span>}
            {grant && s.auth !== "No sign-in" ? <a className="text-xs font-semibold underline" href={`#connection-${s.id}`}>Manage sign-in</a>
              : !grant && !assignedOnly && <button type="button" className={`fc-btn fc-btn-sm ${chosen ? "fc-btn-secondary" : "fc-btn-primary"}`} disabled={pending}
                aria-label={`${chosen ? "Remove" : "Add"} ${s.name}${admin ? " for everyone" : ""}`} onClick={() => change(s)}>
                {!chosen && <Plus size={15} aria-hidden />}{chosen ? admin ? "Remove default" : "Remove" : admin ? "Add for everyone" : "Add"}
              </button>}
          </div>
        </li>;
      })}
    </ul>
  </section>;
}
