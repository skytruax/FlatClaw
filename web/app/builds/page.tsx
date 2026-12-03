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
              the list price on our reference lane and dated estimates for Azure and AWS. The flagship class runs on tenants
              today; each recipe says what we have run and what we have not.
            </p>
          </div>
          <div className="relative rounded-xl overflow-hidden ring-1 ring-white/10 shadow-2xl">
            <Image src="/builds/hero.webp" alt="Exploded view of the FlatClaw inference workstation beside an eight-GPU server" width={1600} height={1067} priority className="w-full h-auto" />
          </div>
        </div>
      </div>
      <div className="px-5">
        <BuildsExplorer data={builds} />
      </div>
    </>
  );
}
