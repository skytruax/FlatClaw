"use client";

import { useMemo, useState } from "react";
import { ExternalLink, AlertTriangle, Server, Cpu } from "lucide-react";
import { Sparkline } from "./Sparkline";
import { ageDays, CLOUD_STALE_DAYS, HARDWARE_STALE_DAYS, longDate, readRange, useLivePrices, usd, type LivePrices, type PriceEntry } from "./prices";
import type { BuildsData, Build, CloudEstimates, Part, Variant, Recipe } from "./types";
import { switchTab, useBuildsTab, type TabKey } from "./tabState";

export function BuildsExplorer({ data }: { data: BuildsData }) {
  const tab = useBuildsTab();
  const go = (t: TabKey) => switchTab(t);
  const live = useLivePrices();

  return (
    <div>
      <div id="builds-tabs" className="sticky top-[72px] z-20 -mx-5 px-5 py-3 bg-[hsl(var(--fc-bg-primary))/0.92] backdrop-blur border-b border-[hsl(var(--fc-bg-tertiary))]">
        <div className="mx-auto max-w-6xl flex flex-wrap items-center gap-x-2 gap-y-3">
          <div className="flex w-full gap-2 sm:w-auto">
            <TabButton active={tab === "references"} onClick={() => go("references")} icon={<Cpu className="w-4 h-4" />} label="Local and cloud references" short="References" sub="parts, dated prices, cloud estimates, side by side" />
            <TabButton active={tab === "recipes"} onClick={() => go("recipes")} icon={<Server className="w-4 h-4" />} label="Build recipes" short="Recipes" sub="one per model class" />
          </div>
          <div className="order-first w-full md:order-none md:w-auto md:ml-auto">
            <PriceStatus live={live} cloudRead={data.builds[0]?.cloud.estimates?.read ?? null} />
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-6xl py-10">
        {tab === "recipes" ? <RecipesTab recipes={data.recipes} /> : <ReferencesTab data={data} live={live} />}
      </div>
    </div>
  );
}

function TabButton({ active, onClick, icon, label, short, sub }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string; short: string; sub: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={
        "relative flex flex-1 sm:flex-none items-center justify-center sm:justify-start gap-2 sm:gap-3 rounded-lg px-3 sm:px-4 py-2.5 sm:py-2 text-left transition ring-1 " +
        (active
          ? "bg-[hsl(var(--brand-primary))] text-white ring-[hsl(var(--brand-primary))]"
          : "bg-[hsl(var(--fc-bg-surface))] text-[hsl(var(--fc-fg-primary))] ring-[hsl(var(--fc-bg-tertiary))] hover:ring-[hsl(var(--brand-accent))]")
      }
    >
      <span className={"flex items-center gap-1.5 " + (active ? "text-[hsl(var(--brand-accent))]" : "text-[hsl(var(--fc-fg-muted))]")}>
        {icon}
        {active ? (
          /* the notch from the Kirk logomark (branding/kirk-notch.svg) marks the open tab */
          <svg aria-hidden viewBox="0 0 35.3035 27.7312" className="h-[10px] w-[13px] text-[#FA6900]">
            <path d="M35.3035 0H0V27.7312L35.3035 0Z" fill="currentColor" />
          </svg>
        ) : null}
      </span>
      <span>
        <span className="block text-sm font-semibold leading-tight"><span className="sm:hidden">{short}</span><span className="hidden sm:inline">{label}</span></span>
        <span className={"hidden sm:block text-[11px] leading-tight " + (active ? "text-white/70" : "text-[hsl(var(--fc-fg-muted))]")}>{sub}</span>
      </span>
    </button>
  );
}

function PriceStatus({ live, cloudRead }: { live: LivePrices; cloudRead: string | null }) {
  const range = readRange(Object.values(live.prices?.items ?? {}));
  const age = ageDays(range?.newest);
  const cloudDates = Object.values(live.prices?.cloud ?? {}).map((c) => c.readAt).sort();
  const cloudNewest = cloudDates.length ? cloudDates[cloudDates.length - 1] : cloudRead;
  const old = age != null && age > HARDWARE_STALE_DAYS;
  return (
    <div className="flex items-center gap-2 text-[11px] text-[hsl(var(--fc-fg-muted))]">
      <span className={"inline-block w-2 h-2 rounded-full " + (live.error ? "bg-red-500" : live.loading ? "bg-amber-400 animate-pulse" : old ? "bg-amber-500" : "bg-emerald-500")} aria-hidden />
      <span>
        {live.error ? `prices unavailable (${live.error})` : range ? (
          <>
            Hardware prices read at Newegg on {longDate(range.newest)}
            {age != null && age > 1 ? ` (${age} days ago)` : ""}
            <span className="hidden sm:inline"> · cloud list prices read {longDate(cloudNewest)}</span>
          </>
        ) : "loading prices…"}
      </span>
    </div>
  );
}

/* ───────────────────────────── Tab 1: recipes ───────────────────────────── */

function Rich({ text }: { text: string }) {
  const parts = text.split("`");
  return (
    <>
      {parts.map((part, i) =>
        i % 2 ? (
          <code key={i} className="font-mono text-[12px] px-1.5 py-px rounded bg-[hsl(var(--fc-bg-tertiary))/0.7] text-[hsl(var(--fc-fg-primary))] break-all">
            {part}
          </code>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

function RecipesTab({ recipes }: { recipes: Recipe[] }) {
  return (
    <div className="space-y-8">
      <p className="max-w-3xl text-[hsl(var(--fc-fg-secondary))] leading-relaxed">
        One recipe for each model class. The flagship class is what FlatClaw tenants run today. The small class runs in our
        development lane. The mid and frontier recipes are sized from published weights and serving recipes and have not been
        run by us; each says so. Cloud figures are list prices on the reference lane, with dated estimates for Azure and AWS
        on the other tab.
      </p>
      {recipes.map((r) => (
        <article key={r.id} id={r.id} className="rounded-2xl ring-1 ring-[hsl(var(--fc-bg-tertiary))] bg-[hsl(var(--fc-bg-surface))] overflow-hidden">
          <header className="px-6 md:px-8 pt-7 pb-7 bg-[hsl(var(--brand-primary))] text-white">
            <div className="text-[11px] font-semibold uppercase tracking-widest text-sky-300">{r.eyebrow}</div>
            <h3 className="mt-2 text-2xl md:text-3xl font-bold tracking-tight">{r.title}</h3>
            <p className="mt-3 max-w-3xl text-[15px] leading-relaxed text-white/80">{r.summary}</p>
          </header>

          <div className={"px-6 md:px-8 pt-6 grid sm:grid-cols-2 gap-3 " + (r.specs.length % 4 === 0 ? "lg:grid-cols-4" : "lg:grid-cols-3")}>
            {r.specs.map((f) => (
              <div key={f.k} className="rounded-lg ring-1 ring-[hsl(var(--fc-bg-tertiary))] px-4 py-3.5">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[hsl(var(--fc-fg-muted))]">{f.k}</div>
                <div className="mt-1.5 text-sm leading-relaxed text-[hsl(var(--fc-fg-primary))]">
                  <Rich text={f.v} />
                </div>
              </div>
            ))}
          </div>

          {r.launch ? (
            <div className="px-6 md:px-8 pt-5">
              <pre className="rounded-xl bg-[hsl(var(--brand-primary))] px-5 py-4 font-mono text-[12.5px] leading-relaxed whitespace-pre-wrap break-all text-sky-50">
                {r.launch.split("\n").map((line, i) => (
                  <span key={i} className={line.startsWith("#") ? "text-sky-300/80" : ""}>
                    {line}
                    {"\n"}
                  </span>
                ))}
              </pre>
            </div>
          ) : null}

          <div className="px-6 md:px-8 py-7 grid md:grid-cols-3 gap-x-8 gap-y-6">
            {r.sections.map((sec) => (
              <section key={sec.title}>
                <h4 className="text-sm font-bold text-[hsl(var(--fc-fg-primary))]">{sec.title}</h4>
                <ul className="mt-3 space-y-2.5">
                  {sec.items.map((it) => (
                    <li key={it} className="flex gap-2.5 text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
                      <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-[hsl(var(--brand-accent))]" />
                      <span>
                        <Rich text={it} />
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>

          {r.links?.length ? (
            <footer className="px-6 md:px-8 py-4 border-t border-[hsl(var(--fc-bg-tertiary))] bg-[hsl(var(--fc-bg-tertiary))/0.35] flex flex-wrap gap-x-8 gap-y-2">
              {r.links.map((l) => (
                <a key={l.href} href={l.href} className="inline-flex items-center gap-1.5 text-sm font-semibold text-[hsl(var(--brand-primary))] hover:text-[hsl(var(--brand-accent))]">
                  {l.label} <ExternalLink className="w-3.5 h-3.5" />
                </a>
              ))}
            </footer>
          ) : null}
        </article>
      ))}
    </div>
  );
}

/* ─────────────────────── Tab 2: local and cloud references ─────────────────────── */

function ReferencesTab({ data, live }: { data: BuildsData; live: LivePrices }) {
  return (
    <div className="space-y-16">
      {data.builds.map((b) => (
        <BuildSheet key={b.id} build={b} live={live} />
      ))}
    </div>
  );
}

function BuildSheet({ build, live }: { build: Build; live: LivePrices }) {
  const [variantId, setVariantId] = useState(build.local.variants[0].id);
  const variant = build.local.variants.find((v) => v.id === variantId) ?? build.local.variants[0];
  return (
    <section id={build.id} className="scroll-mt-32">
      <div className="text-[11px] font-semibold uppercase tracking-widest text-[hsl(var(--brand-primary))]">{build.klass}</div>
      <h2 className="mt-1 text-2xl md:text-3xl font-bold tracking-tight text-[hsl(var(--fc-fg-primary))]">{build.title}</h2>
      <p className="mt-2 max-w-3xl text-[hsl(var(--fc-fg-secondary))] leading-relaxed">{build.subtitle}</p>
      {build.use ? (
        <div className="mt-4 max-w-3xl rounded-lg border-l-4 border-[hsl(var(--brand-accent))] bg-[hsl(var(--fc-bg-surface))] px-4 py-3">
          <div className="text-[11px] font-semibold uppercase tracking-widest text-[hsl(var(--fc-fg-muted))]">Built for</div>
          <ul className="mt-1.5 space-y-1 text-sm text-[hsl(var(--fc-fg-primary))]">
            {build.use.for.map((f) => (
              <li key={f} className="flex gap-2"><span aria-hidden className="text-[hsl(var(--brand-accent))]">•</span><span>{f}</span></li>
            ))}
          </ul>
          <div className="mt-3 text-[11px] font-semibold uppercase tracking-widest text-[hsl(var(--fc-fg-muted))]">Sized for</div>
          <p className="mt-1.5 text-sm text-[hsl(var(--fc-fg-primary))]">{build.use.users}</p>
          <div className="mt-3 text-[11px] font-semibold uppercase tracking-widest text-[hsl(var(--fc-fg-muted))]">In practice</div>
          <p className="mt-1.5 text-sm text-[hsl(var(--fc-fg-secondary))]">{build.use.example}</p>
        </div>
      ) : null}

      <div className="mt-5 grid grid-cols-2 sm:grid-cols-5 gap-px bg-[hsl(var(--brand-primary))] rounded-xl overflow-hidden">
        {build.glance.map((g) => (
          <div key={g.l} className="bg-[hsl(var(--brand-primary))] px-4 py-3 text-center">
            <div className="text-xl font-extrabold text-white leading-none">{g.v}</div>
            <div className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-white/60">{g.l}</div>
          </div>
        ))}
      </div>

      <div className="mt-6 grid xl:grid-cols-[1.9fr_1fr] gap-6 items-start">
        {/* Local */}
        <div className="bg-[hsl(var(--fc-bg-surface))] rounded-xl ring-1 ring-[hsl(var(--fc-bg-tertiary))] p-5 md:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-lg font-bold text-[hsl(var(--fc-fg-primary))]">Local</h3>
            {build.local.variants.length > 1 && (
              <div className="flex gap-1 rounded-lg bg-[hsl(var(--fc-bg-tertiary))/0.5] p-1">
                {build.local.variants.map((v) => (
                  <button key={v.id} type="button" onClick={() => setVariantId(v.id)} className={"rounded-md px-3 py-1 text-xs font-semibold " + (v.id === variant.id ? "bg-white text-[hsl(var(--brand-primary))] shadow-sm" : "text-[hsl(var(--fc-fg-secondary))] hover:text-[hsl(var(--fc-fg-primary))]")}>
                    {v.title.replace(/ \(.*\)$/, "")}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="mt-1 text-sm font-semibold text-[hsl(var(--fc-fg-primary))]">{variant.title}</div>
          <p className="mt-1 text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))]">{variant.summary}</p>
          <PartsTable variant={variant} live={live} />
          {variant.software?.length ? (
            <div className="mt-4 rounded-lg bg-[hsl(var(--brand-primary))] p-4 text-[11.5px] font-mono text-white/90 space-y-2 overflow-x-auto">
              {variant.software.map((s) => (
                <div key={s.label}>
                  <span className="text-[hsl(var(--brand-accent))]"># {s.label}</span>
                  <br />
                  {s.value}
                </div>
              ))}
            </div>
          ) : null}
          <ul className="mt-4 space-y-1.5 text-sm text-[hsl(var(--fc-fg-secondary))]">
            {variant.notes.map((n) => (
              <li key={n} className="flex gap-2">
                <span className="text-[hsl(var(--brand-accent))] mt-0.5">▸</span>
                <span className="leading-relaxed">{n}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Cloud */}
        <div className="bg-[hsl(var(--fc-bg-surface))] rounded-xl ring-1 ring-[hsl(var(--fc-bg-tertiary))] p-5 md:p-6">
          <h3 className="text-lg font-bold text-[hsl(var(--fc-fg-primary))]">Cloud</h3>
          {build.cloud.lead ? <p className="mt-1 text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))]">{build.cloud.lead}</p> : null}
          <div className="mt-3 space-y-3">
            {build.cloud.options.map((o) => (
              <div key={o.name} className={"rounded-lg p-3.5 ring-1 " + (o.recommended ? "ring-[hsl(var(--brand-accent))] bg-[hsl(var(--brand-accent))/0.06]" : "ring-[hsl(var(--fc-bg-tertiary))]")}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    {o.recommended ? <div className="text-[11px] font-semibold uppercase tracking-wide text-[hsl(var(--brand-primary))]">Recommended</div> : null}
                    <div className="text-sm font-bold text-[hsl(var(--fc-fg-primary))]">{o.name}</div>
                    <div className="text-xs text-[hsl(var(--fc-fg-secondary))]">{o.spec}</div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-lg font-extrabold text-[hsl(var(--fc-fg-primary))] leading-none">{usd(o.monthlyWarm)}<span className="text-xs font-semibold text-[hsl(var(--fc-fg-muted))]">/mo</span></div>
                    <div className="text-[11px] text-[hsl(var(--fc-fg-muted))] whitespace-nowrap">{o.hourly >= 1 ? `$${o.hourly}/hr` : `about $${o.hourly.toFixed(2)}/hr`} · reference lane</div>
                  </div>
                </div>
                {o.spotHourly ? (
                  <div className="mt-1.5 text-[11px] text-[hsl(var(--fc-fg-muted))]">Spot: ${o.spotHourly}/hr, about {usd(o.monthlySpot ?? 0)}/mo when the capacity is there.</div>
                ) : null}
                {o.skus?.length ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {o.skus.map((k) => (
                      <span key={k.cloud} className="inline-flex items-baseline gap-1 rounded bg-[hsl(var(--fc-bg-tertiary))/0.55] px-1.5 py-0.5 text-[10.5px]">
                        <span className="font-semibold text-[hsl(var(--fc-fg-primary))]">{k.cloud}</span>
                        <span className="font-mono text-[hsl(var(--fc-fg-muted))]">{k.sku}</span>
                      </span>
                    ))}
                  </div>
                ) : null}
                <ul className="mt-2 space-y-1 text-xs text-[hsl(var(--fc-fg-secondary))]">
                  {o.notes.map((n) => (
                    <li key={n} className="leading-relaxed">{n}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <div className="mt-4 rounded-lg bg-[hsl(var(--brand-primary))] p-4 text-white">
            <div className="text-[10px] font-semibold uppercase tracking-widest text-[hsl(var(--brand-accent))]">All-in</div>
            <div className="mt-1 text-sm leading-relaxed">{build.cloud.allInNote}</div>
          </div>
          {build.cloud.estimates ? <EstimatesTable est={build.cloud.estimates} basis={build.cloud.priceBasis} live={live} /> : (
            <p className="mt-3 text-[11px] leading-relaxed text-[hsl(var(--fc-fg-muted))]">{build.cloud.priceBasis}</p>
          )}
          <ul className="mt-4 space-y-1.5 text-sm text-[hsl(var(--fc-fg-secondary))]">
            {build.cloud.notes.map((n) => (
              <li key={n} className="flex gap-2">
                <span className="text-[hsl(var(--brand-accent))] mt-0.5">▸</span>
                <span className="leading-relaxed">{n}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {build.quantLadder?.length ? (
        <div className="mt-6 bg-[hsl(var(--fc-bg-surface))] rounded-xl ring-1 ring-[hsl(var(--fc-bg-tertiary))] p-5 md:p-6">
          <h3 className="text-base font-bold text-[hsl(var(--fc-fg-primary))]">The published weights: what fits where</h3>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[10px] font-semibold uppercase tracking-wider text-[hsl(var(--fc-fg-muted))]">
                  <th className="py-1.5 pr-3">Tier</th>
                  <th className="py-1.5 pr-3">Footprint</th>
                  <th className="py-1.5">Fits</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[hsl(var(--fc-bg-tertiary))]">
                {build.quantLadder.map((q) => (
                  <tr key={q.tier} className={/chosen/i.test(q.tier) ? "bg-[hsl(var(--brand-accent))/0.06]" : ""}>
                    <td className="py-1.5 pr-3 font-semibold text-[hsl(var(--fc-fg-primary))]">{q.tier}</td>
                    <td className="py-1.5 pr-3 font-mono text-[hsl(var(--brand-primary))]">{q.footprint}</td>
                    <td className="py-1.5 text-[hsl(var(--fc-fg-secondary))]">{q.fits}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
      {build.sheetPdf ? (
        <div className="mt-4 text-sm">
          <a href={build.sheetPdf} className="font-semibold text-[hsl(var(--brand-primary))] hover:text-[hsl(var(--brand-accent))]">Download this sheet as a PDF →</a>
        </div>
      ) : null}
    </section>
  );
}

type Priced = { unit: number | null; source: "dated" | "reference" | "quote" | "none"; entry?: PriceEntry };
function partPrice(p: Part, live: LivePrices): Priced {
  if (p.quote) return { unit: null, source: "quote" };
  const entry = entryFor(p, live) ?? undefined;
  if (entry && entry.price != null) return { unit: entry.price, source: "dated", entry };
  if (typeof p.referencePrice === "number") return { unit: p.referencePrice, source: "reference", entry };
  return { unit: null, source: "none", entry };
}
function entryFor(p: Part, live: LivePrices) {
  return p.newegg ? live.prices?.items[p.newegg] ?? null : null;
}
/** "read October 14, 2026" under a dated price; a date older than the limit is called out. */
function ReadLine({ entry }: { entry?: PriceEntry }) {
  const age = ageDays(entry?.checkedAt);
  const old = age != null && age > HARDWARE_STALE_DAYS;
  return (
    <span className={"inline-flex items-center gap-1 " + (old ? "text-amber-700" : "text-[hsl(var(--fc-fg-muted))]")}>
      {old ? <AlertTriangle className="w-3 h-3" /> : null}
      read {longDate(entry?.checkedAt)}{entry?.seller === "marketplace" ? " · marketplace seller" : ""}
    </span>
  );
}
function unpricedText(source: Priced["source"], loading: boolean): string {
  if (source === "quote") return "by quote";
  return loading ? "…" : "no dated price yet";
}

function EstimatesTable({ est, basis, live }: { est: CloudEstimates; basis: string; live: LivePrices }) {
  const rows = est.rows.map((r) => {
    const fresh = r.key ? live.prices?.cloud?.[r.key] : undefined;
    return { ...r, hourly: fresh ? fresh.hourly * (r.count ?? 1) : r.hourly, read: (fresh?.readAt ?? est.read).slice(0, 10) };
  });
  const oldest = rows.map((r) => r.read).sort()[0];
  const age = ageDays(oldest);
  const old = age != null && age > CLOUD_STALE_DAYS;
  return (
    <div className="mt-4">
      <div className="text-[10px] font-semibold uppercase tracking-widest text-[hsl(var(--brand-primary))]">Estimates at on-demand list price</div>
      <ul className="mt-2 divide-y divide-[hsl(var(--fc-bg-tertiary))] border-y border-[hsl(var(--fc-bg-tertiary))]">
        {rows.map((r) => (
          <li key={`${r.cloud}-${r.instance}`} className="py-2">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-bold text-[hsl(var(--fc-fg-primary))]">
                  {r.cloud}
                  {r.footprint ? <span className="font-normal text-[hsl(var(--fc-fg-muted))]"> · {r.footprint}</span> : null}
                </div>
                <div className="font-mono text-[10.5px] text-[hsl(var(--fc-fg-secondary))] break-all">{r.instance}</div>
                <div className="text-[10.5px] text-[hsl(var(--fc-fg-muted))]">{r.gpu} · {r.region}</div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-sm font-extrabold text-[hsl(var(--fc-fg-primary))] leading-none whitespace-nowrap">about {usd(r.hourly * 730)}<span className="text-[10.5px] font-semibold text-[hsl(var(--fc-fg-muted))]">/mo</span></div>
                <div className="text-[10.5px] text-[hsl(var(--fc-fg-muted))] whitespace-nowrap">${r.hourly}/hr</div>
              </div>
            </div>
            {r.nearest ? <div className="mt-1 text-[10.5px] leading-snug text-amber-700">Nearest, not the same card. {r.nearest}</div> : null}
            {r.commit ? <div className="mt-1 text-[10.5px] leading-snug text-[hsl(var(--fc-fg-muted))]">{r.commit}</div> : null}
          </li>
        ))}
      </ul>
      <p className={"mt-2 text-[11px] leading-relaxed " + (old ? "text-amber-700" : "text-[hsl(var(--fc-fg-muted))]")}>
        Read {longDate(oldest)}{old ? ` (${age} days ago)` : ""}. {basis}
      </p>
      <p className="mt-1 text-[11px] leading-relaxed text-[hsl(var(--fc-fg-muted))]">
        Sources:{" "}
        {est.sources.map((s, i) => (
          <span key={s.href}>
            {i ? " · " : ""}
            <a href={s.href} target="_blank" rel="noreferrer" className="font-semibold text-[hsl(var(--brand-primary))]">{s.label}</a>
          </span>
        ))}
      </p>
    </div>
  );
}

function PartsTable({ variant, live }: { variant: Variant; live: LivePrices }) {
  const rows = variant.parts;
  const totals = useMemo(() => {
    const core = rows.filter((p) => !p.optional);
    let sum = 0, dated = 0, priced = 0, quoted = 0;
    const byPhase: Record<number, number> = {};
    const entries: (PriceEntry | undefined)[] = [];
    for (const p of core) {
      const { unit, source, entry } = partPrice(p, live);
      if (source === "quote") quoted++;
      if (unit == null) continue;
      priced++;
      if (source === "dated") { dated++; entries.push(entry); }
      const line = unit * p.qty;
      sum += line;
      if (p.phase) byPhase[p.phase] = (byPhase[p.phase] ?? 0) + line;
    }
    return { sum, dated, priced, quoted, core: core.length, byPhase, range: readRange(entries) };
  }, [rows, live]);

  const unpriced = totals.core - totals.priced - totals.quoted;
  const readText = totals.range
    ? totals.range.oldest.slice(0, 10) === totals.range.newest.slice(0, 10)
      ? `Newegg prices read ${longDate(totals.range.newest)}`
      : `Newegg prices read between ${longDate(totals.range.oldest)} and ${longDate(totals.range.newest)}`
    : "";
  const summary =
    `${totals.core} ${totals.core === 1 ? "part" : "parts"}` +
    (totals.priced ? ` · ${totals.priced} priced` : "") +
    (totals.quoted ? ` · ${totals.quoted} by quote` : "") +
    (unpriced > 0 ? ` · ${unpriced} without a dated price` : "") +
    (readText ? ` · ${readText}` : "");
  const totalText = totals.priced ? usd(totals.sum) : totals.quoted ? "by quote" : "no price";
  const partial = totals.priced > 0 && totals.priced < totals.core;
  const buyHref = (p: Part, entry?: PriceEntry) => entry?.url ?? p.searchUrl ?? (p.newegg ? `https://www.newegg.com/p/${p.newegg}` : undefined);
  // Today's price at every retailer that lists the part: a search on Google Shopping, which the reader opens.
  const shopHref = (p: Part) => (p.shop ? `https://www.google.com/search?tbm=shop&q=${encodeURIComponent(p.shop)}` : undefined);

  return (
    <div className="mt-4">
      <ul className="md:hidden divide-y divide-[hsl(var(--fc-bg-tertiary))] border-y border-[hsl(var(--fc-bg-tertiary))]">
        {rows.map((p) => {
          const { unit, source, entry } = partPrice(p, live);
          const hist = p.newegg ? live.history[p.newegg] : undefined;
          const href = buyHref(p, entry);
          return (
            <li key={p.id} className={"py-3 " + (p.optional ? "opacity-80" : "")}>
              <div className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-wide text-[hsl(var(--fc-fg-muted))]">
                <span>{p.role}</span>
                {p.phase ? <span className="font-normal normal-case tracking-normal">phase {p.phase}</span> : null}
                {p.optional ? <span className="rounded px-1.5 py-0.5 text-[9.5px] bg-[hsl(var(--fc-bg-tertiary))/0.6] text-[hsl(var(--fc-fg-secondary))]">not in total</span> : null}
              </div>
              <div className="mt-1 flex items-start justify-between gap-3">
                <div className="font-semibold text-[hsl(var(--fc-fg-primary))] leading-snug">{p.pick}{p.qty > 1 ? <span className="text-[hsl(var(--fc-fg-muted))] font-normal"> × {p.qty}</span> : null}</div>
                <div className="text-right shrink-0">
                  {unit != null ? (
                    <>
                      <div className="font-extrabold text-[hsl(var(--fc-fg-primary))] whitespace-nowrap">{usd(unit * p.qty, unit * p.qty < 100)}</div>
                      {p.qty > 1 ? <div className="text-[10.5px] text-[hsl(var(--fc-fg-muted))] whitespace-nowrap">{usd(unit, true)} each</div> : null}
                    </>
                  ) : (
                    <div className="text-xs text-[hsl(var(--fc-fg-muted))]">{unpricedText(source, live.loading)}</div>
                  )}
                </div>
              </div>
              <div className="mt-1 text-[12px] leading-relaxed text-[hsl(var(--fc-fg-secondary))]">{p.why}</div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px]">
                {source === "dated" ? (
                  <>
                    <ReadLine entry={entry} />
                    <Sparkline points={hist} width={64} height={18} />
                  </>
                ) : source === "reference" ? (
                  <span className="text-[hsl(var(--fc-fg-muted))]">{p.referenceNote ?? "reference price"}</span>
                ) : null}
                {href ? (
                  <a href={href} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-[hsl(var(--brand-primary))]">
                    {p.newegg ? "Newegg" : "search"} <ExternalLink className="w-3 h-3" />
                  </a>
                ) : null}
                {shopHref(p) ? (
                  <a href={shopHref(p)} target="_blank" rel="noreferrer" title="Today's prices on Google Shopping" className="inline-flex items-center gap-1 text-xs font-semibold text-[hsl(var(--brand-primary))]">
                    live prices <ExternalLink className="w-3 h-3" />
                  </a>
                ) : null}
              </div>
            </li>
          );
        })}
        {variant.phases?.map((ph) => {
          const cumulative = variant.phases!.filter((x) => x.n <= ph.n).reduce((s, x) => s + (totals.byPhase[x.n] ?? 0), 0);
          return (
            <li key={`ph-${ph.n}`} className="py-2.5 flex items-start justify-between gap-3 bg-[hsl(var(--fc-bg-tertiary))/0.35] -mx-5 px-5">
              <div className="text-xs text-[hsl(var(--fc-fg-secondary))]"><span className="text-[10.5px] font-semibold uppercase tracking-wide text-[hsl(var(--fc-fg-muted))]">Phase {ph.n} · </span><span className="font-semibold text-[hsl(var(--fc-fg-primary))]">{ph.title}</span>: {ph.note}</div>
              <div className="font-bold text-[hsl(var(--fc-fg-primary))] whitespace-nowrap">{usd(cumulative)}</div>
            </li>
          );
        })}
        <li className="py-3 flex items-center justify-between gap-3 bg-[hsl(var(--brand-primary))] text-white -mx-5 px-5">
          <div className="text-xs text-white/80"><span className="text-[10.5px] font-semibold uppercase tracking-wide text-white/70">{partial ? "Priced parts · " : "All-in · "}</span>{summary}</div>
          <div className="text-lg font-extrabold whitespace-nowrap">{totalText}</div>
        </li>
      </ul>
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm table-fixed">
          <colgroup>
            <col className="w-[13%]" />
            <col className="w-[48%]" />
            <col className="w-[19%]" />
            <col className="w-[10%]" />
            <col className="w-[10%]" />
          </colgroup>
          <thead>
            <tr className="text-left text-[10px] font-semibold uppercase tracking-wider text-[hsl(var(--fc-fg-muted))]">
              <th className="py-2 pl-3 pr-3">Part</th>
              <th className="py-2 pr-3">Pick · why it is here</th>
              <th className="py-2 pr-3 text-right">Price · date read</th>
              <th className="py-2 pr-3">History</th>
              <th className="py-2 pr-3">Buy</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[hsl(var(--fc-bg-tertiary))]">
            {rows.map((p) => {
              const { unit, source, entry } = partPrice(p, live);
              const hist = p.newegg ? live.history[p.newegg] : undefined;
              const href = buyHref(p, entry);
              return (
                <tr key={p.id} className={p.optional ? "opacity-80" : p.tag === "chosen" ? "bg-[hsl(var(--brand-accent))/0.05]" : ""}>
                  <td className="py-2.5 pl-3 pr-3 align-top">
                    <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[hsl(var(--fc-fg-muted))] leading-tight">{p.role}</div>
                    {p.phase ? <div className="text-[10px] text-[hsl(var(--fc-fg-muted))]">phase {p.phase}</div> : null}
                    {p.optional ? <div className="mt-0.5 inline-block rounded px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide bg-[hsl(var(--fc-bg-tertiary))/0.6] text-[hsl(var(--fc-fg-secondary))]">not in total</div> : null}
                  </td>
                  <td className="py-2.5 pr-3 align-top">
                    <div className="font-semibold text-[hsl(var(--fc-fg-primary))] leading-snug">{p.pick}{p.qty > 1 ? <span className="text-[hsl(var(--fc-fg-muted))] font-normal"> × {p.qty}</span> : null}</div>
                    <div className="mt-0.5 text-[12px] leading-relaxed text-[hsl(var(--fc-fg-secondary))]">{p.why}</div>
                  </td>
                  <td className="py-2.5 pr-3 align-top text-right">
                    {unit != null ? (
                      <>
                        <div className="font-extrabold text-[hsl(var(--fc-fg-primary))] whitespace-nowrap">{usd(unit * p.qty, unit * p.qty < 100)}</div>
                        {p.qty > 1 ? <div className="text-[10.5px] text-[hsl(var(--fc-fg-muted))] whitespace-nowrap">{usd(unit, true)} each</div> : null}
                        {source === "dated" ? (
                          <div className="mt-0.5 text-[10.5px] leading-snug"><ReadLine entry={entry} /></div>
                        ) : (
                          <div className="text-[10.5px] text-[hsl(var(--fc-fg-muted))] whitespace-normal leading-snug">{p.referenceNote ?? "reference price"}</div>
                        )}
                      </>
                    ) : (
                      <div className="text-xs text-[hsl(var(--fc-fg-muted))]">{unpricedText(source, live.loading)}</div>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 align-top">
                    <Sparkline points={hist} width={52} />
                  </td>
                  <td className="py-2.5 pr-3 align-top whitespace-nowrap">
                    {href ? (
                      <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-[hsl(var(--brand-primary))] hover:text-[hsl(var(--brand-accent))]">
                        {p.newegg ? "Newegg" : "search"} <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : null}
                    {shopHref(p) ? (
                      <a href={shopHref(p)} target="_blank" rel="noreferrer" title="Today's prices on Google Shopping" className="ml-3 inline-flex items-center gap-1 text-xs font-semibold text-[hsl(var(--brand-primary))] hover:text-[hsl(var(--brand-accent))]">
                        live prices <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            {variant.phases?.map((ph) => {
              const cumulative = variant.phases!.filter((x) => x.n <= ph.n).reduce((s, x) => s + (totals.byPhase[x.n] ?? 0), 0);
              return (
                <tr key={ph.n} className="bg-[hsl(var(--fc-bg-tertiary))/0.35]">
                  <td className="py-2 pl-3 pr-3 text-[10.5px] font-semibold uppercase tracking-wide text-[hsl(var(--fc-fg-muted))]">Phase {ph.n}</td>
                  <td className="py-2 pr-3 text-xs text-[hsl(var(--fc-fg-secondary))]"><span className="font-semibold text-[hsl(var(--fc-fg-primary))]">{ph.title}</span>: {ph.note}</td>
                  <td className="py-2 pr-3 text-right font-bold text-[hsl(var(--fc-fg-primary))] whitespace-nowrap">{usd(cumulative)}</td>
                  <td colSpan={2} />
                </tr>
              );
            })}
            <tr className="bg-[hsl(var(--brand-primary))] text-white [&>td:first-child]:rounded-l-md [&>td:last-child]:rounded-r-md">
              <td className="py-2.5 pl-3 pr-3 text-[10.5px] font-semibold uppercase tracking-wide text-white/70">{partial ? "Priced parts" : "All-in"}</td>
              <td className="py-2.5 pr-3 text-xs text-white/80">{summary}</td>
              <td className="py-2.5 pr-3 text-right text-lg font-extrabold whitespace-nowrap">{totalText}</td>
              <td colSpan={2} />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
