import type { Metadata } from "next";
import Image from "next/image";
import { BuildsExplorer } from "@/components/builds/BuildsExplorer";
import type { BuildsData } from "@/components/builds/types";
import data from "@/data/builds.json";

export const metadata: Metadata = {
  title: "Build recipes",
  description:
    "A reference build for each FlatClaw model class, small, mid, flagship and frontier: the machine a customer buys and the cloud node that runs the same checkpoint, with dated prices and list-price estimates for Azure and AWS.",
  openGraph: { images: ["/builds/hero-share.jpg"] },
  twitter: { images: ["/builds/hero-share.jpg"] },
};

export default function BuildsPage() {
  const builds = data as unknown as BuildsData;
  return (
    <>
      <div className="bg-[hsl(var(--brand-primary))] text-[hsl(var(--brand-accent-fg))] overflow-hidden">
        <div className="mx-auto max-w-6xl px-5 py-14 md:py-20 grid lg:grid-cols-[1.1fr_1fr] gap-10 items-center">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-widest text-[hsl(var(--brand-accent))] mb-3">Build recipes</div>
            <h1 className="text-4xl md:text-5xl font-bold tracking-tight">A build for each model class, and what it costs.</h1>
            <p className="mt-5 text-lg max-w-2xl leading-relaxed text-[hsl(var(--brand-accent-fg))/0.9]">
              Four model classes, small, mid, flagship and frontier, each with the machine a customer buys and the cloud node
              that runs the same checkpoint, side by side. Parts carry the price and the date it was read. Cloud nodes carry
              the list price on our reference lane and dated estimates for Azure and AWS. The flagship class is what tenants
              run today.
            </p>
          </div>
          <div className="relative rounded-xl overflow-hidden ring-1 ring-white/10 shadow-2xl">
            <Image src="/builds/hero.webp" alt="Exploded view of the FlatClaw inference workstation beside an eight-GPU server" width={1600} height={1067} priority className="w-full h-auto" />
          </div>
        </div>
      </div>
      <section aria-labelledby="class-use" className="px-5 border-b border-[hsl(var(--fc-bg-tertiary))] bg-[hsl(var(--fc-bg-surface))]">
        <div className="mx-auto max-w-6xl py-10 md:py-12">
          <h2 id="class-use" className="text-2xl md:text-3xl font-bold tracking-tight text-[hsl(var(--fc-fg-primary))]">Which class for which work</h2>
          <p className="mt-2 max-w-3xl text-[hsl(var(--fc-fg-secondary))] leading-relaxed">
            Small and mid-size models are specialists: one model, one job. The flagship is the generalist, and one serves a whole
            team. The frontier class takes the work the flagship cannot do well enough. Pick the class by the work, then see its build below.
          </p>
          <p className="mt-2 max-w-3xl text-[hsl(var(--fc-fg-secondary))] leading-relaxed">
            Each card is sized by the people using it at the same moment. A team is larger than that number, because people read a
            result, edit a document or take a call between questions. The figures are planning estimates. Those for the small, mid
            and flagship classes are the Managed Service Subscription&apos;s sizing, and those for the frontier class follow the
            serving figures published with Amazon Ergo on December 1, 2026.
          </p>
          <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {builds.builds.map((b) =>
              b.use ? (
                <a
                  key={b.id}
                  href={`#${b.id}`}
                  className="group flex flex-col rounded-xl bg-white ring-1 ring-[hsl(var(--fc-bg-tertiary))] p-5 transition hover:ring-2 hover:ring-[hsl(var(--brand-accent))] focus:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--brand-accent))]"
                >
                  <div className="text-[11px] font-semibold uppercase tracking-widest text-[hsl(var(--brand-primary))]">{b.klass}</div>
                  <div className="mt-1 text-sm text-[hsl(var(--fc-fg-muted))]">{b.use.band}</div>
                  <p className="mt-3 text-[15px] font-semibold leading-snug text-[hsl(var(--fc-fg-primary))]">{b.use.role}</p>
                  <div className="mt-4 text-[11px] font-semibold uppercase tracking-widest text-[hsl(var(--fc-fg-muted))]">Built for</div>
                  <ul className="mt-1.5 space-y-1.5 text-sm leading-snug text-[hsl(var(--fc-fg-primary))]">
                    {b.use.for.map((f) => (
                      <li key={f} className="flex gap-2">
                        <span aria-hidden className="text-[hsl(var(--brand-accent))]">•</span>
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-4 text-[11px] font-semibold uppercase tracking-widest text-[hsl(var(--fc-fg-muted))]">Sized for</div>
                  <p className="mt-1.5 text-sm leading-snug text-[hsl(var(--fc-fg-primary))]">{b.use.users}</p>
                  <div className="mt-4 text-[11px] font-semibold uppercase tracking-widest text-[hsl(var(--fc-fg-muted))]">In practice</div>
                  <p className="mt-1.5 text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))]">{b.use.example}</p>
                  <div className="mt-auto pt-4 text-sm font-semibold text-[hsl(var(--brand-primary))]">
                    {b.model.name}: see the build <span aria-hidden className="transition group-hover:translate-x-0.5 inline-block">→</span>
                  </div>
                </a>
              ) : null,
            )}
          </div>
        </div>
      </section>
      <div className="px-5">
        <BuildsExplorer data={builds} />
      </div>
    </>
  );
}
