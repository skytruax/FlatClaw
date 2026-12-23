import { useState } from "react";
import type { crateSettings } from "@/lib/flatcode/crate-settings";
import type { FlatCrate } from "@/lib/flatcode/crates";

type Reviews = FlatCrate["toolReviews"];

export default function TeamToolReviews({ members, services, reviews, onChange }: {
  members: FlatCrate["members"];
  services: ReturnType<typeof crateSettings>["services"];
  reviews: Reviews;
  onChange: (reviews: Reviews) => void;
}) {
  const [query, setQuery] = useState("");
  const [onlySelected, setOnlySelected] = useState(false);
  const words = query.trim().toLowerCase().split(/\s+/);
  const assigned = new Set(members.flatMap(m => m.services.map(s => s.id)));
  const selected = new Map(reviews.map(r => [r.service, new Set(r.tools)]));
  const selectedCount = reviews.reduce((total, row) => total + row.tools.length, 0);
  const available = services.filter(s => assigned.has(s.id));
  const matches = available.flatMap(s => {
    const choices = s.reviewChoices.filter(names => {
      if (onlySelected && !names.some(name => selected.get(s.id)?.has(name))) return false;
      const text = [s.name, s.id, ...names].join(" ").toLowerCase();
      return words.every(word => text.includes(word));
    });
    return choices.length ? [{ ...s, choices }] : [];
  });

  function toggle(service: string, names: string[], checked: boolean) {
    const next = new Set(selected.get(service));
    for (const name of names) {
      if (checked) next.add(name);
      else next.delete(name);
    }
    const rows = reviews.filter(row => row.service !== service);
    if (next.size) rows.push({ service, tools: [...next] });
    onChange(rows);
  }

  return <section aria-labelledby="team-tool-reviews" className="space-y-3 border-t border-[hsl(var(--fc-bg-tertiary))] pt-5">
    <h2 className="fc-title text-lg" id="team-tool-reviews">Team tool reviews</h2>
    <p className="max-w-3xl text-[hsl(var(--fc-fg-secondary))]">
      Human review is off by default. Check a tool to require approval before it runs for anyone in this FlatCrate.
      This does not grant access or change read and write permissions. Linked names run the same operation and are reviewed together.
    </p>
    {reviews.map(({ service, tools }) => {
      const current = new Set(available.find(s => s.id === service)?.reviewChoices.flat());
      const missing = tools.filter(name => !current.has(name));
      return missing.length > 0 && <div key={service} role="alert" className="space-y-2 text-amber-800 wrap-anywhere">
        <p>{service} is no longer assigned or these tools are unavailable: <code>{missing.join(", ")}</code>.
          Restore the assignment or remove these review rules before saving.</p>
        <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" onClick={() => toggle(service, missing, false)}>
          Remove unavailable rules for {service}
        </button>
      </div>;
    })}
    {!available.length ? <p>Assign a service to a team member to see its tools here.</p> : <>
      <div className="flex flex-wrap items-center gap-3">
        <input type="search" className="fc-input min-w-0 flex-1 basis-64" placeholder="Find a service or tool" aria-label="Find a service or tool"
          value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === "Enter") e.preventDefault(); }} />
        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" checked={onlySelected} onChange={e => setOnlySelected(e.target.checked)} />
          Selected only ({selectedCount} tool {selectedCount === 1 ? "name" : "names"})
        </label>
      </div>
      {!matches.length && <p role="status">No matching tools.</p>}
      <div className="max-h-96 space-y-3 overflow-y-auto px-1">
        {matches.map(s => <fieldset key={s.id} className="min-w-0">
          <legend className="mb-1 w-full rounded-md bg-[hsl(var(--fc-bg-soft))] px-3 py-2 font-semibold wrap-anywhere">
            {s.name} <span className="text-xs font-normal">({s.id}, {s.public ? "public" : "private"})</span>
            {!s.enabled && <span className="ml-2 text-xs text-amber-800">Disabled in settings</span>}
          </legend>
          <div className="grid gap-x-3 md:grid-cols-2">
            {s.choices.map(names => <label key={names[0]} className="flex cursor-pointer items-start gap-2 rounded-md px-3 py-2 hover:bg-[hsl(var(--fc-bg-soft))]">
              <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[hsl(var(--brand-accent-deep))]"
                aria-label={`Require review for ${names.join(" and ")} in ${s.name}`}
                checked={names.some(name => selected.get(s.id)?.has(name))} onChange={e => toggle(s.id, names, e.target.checked)} />
              <span className="min-w-0 wrap-anywhere"><code>{names[0]}</code>
                {names.length > 1 && <span className="block text-xs text-[hsl(var(--fc-fg-secondary))]">Linked: <code>{names[1]}</code></span>}
              </span>
            </label>)}
          </div>
        </fieldset>)}
      </div>
    </>}
  </section>;
}
