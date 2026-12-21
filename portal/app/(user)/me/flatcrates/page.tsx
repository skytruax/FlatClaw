import Link from "next/link";
import { redirect } from "next/navigation";
import { Box, Download, KeyRound, Link2 } from "lucide-react";
import { AccessBadge } from "@/components/flatcrates/AccessBadge";
import MemberDevices from "@/components/flatcrates/MemberDevices";
import CanvasPairing from "@/components/flatcrates/CanvasPairing";
import { canvasStatus } from "@/lib/openclaw/services/figma-canvas";
import MemberFiles from "@/components/flatcrates/MemberFiles";
import ServicesPanel from "@/components/services/ServicesPanel";
import { PageHeader } from "@/components/shell/PageHeader";
import { requireUser } from "@/lib/auth/guards";
import { crateServices } from "@/lib/flatcode/crate-settings";
import { cratesFor } from "@/lib/flatcode/crates";
import { liveMember } from "@/lib/flatcode/member-access";

export const dynamic = "force-dynamic";

export default async function FlatCratesPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const member = liveMember((await requireUser()).id);
  if (!member) redirect("/login");
  const available = new Map(crateServices().map(s => [s.id, s]));
  const crates = cratesFor(member.userId).map(crate => ({
    ...crate, services: crate.services.filter(({ id, mode }) => available.get(id)?.[mode]),
  }));
  const connections = new Map<string, string[]>();
  for (const crate of crates) {
    for (const { id } of crate.services) {
      if (id === "figma_canvas") continue; // Canvas pairs to one open document, not the whole account.
      const teams = connections.get(id) ?? [];
      teams.push(crate.name);
      connections.set(id, teams);
    }
  }
  const { oauth_connected, oauth_saved, oauth_error } = await searchParams;

  return (
    <>
      <PageHeader eyebrow="FlatClaw Gateway" title="Your apps and teams"
        description="Connect your accounts once. Use them in FlatCoworker or FlatCode wherever your team allows."
        actions={<a className="fc-btn fc-btn-on-dark" href="https://flatclaw.org/downloads/" target="_blank" rel="noreferrer">
          <Download size={16} aria-hidden /> Download apps</a>} />
      <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        <nav aria-label="App setup" className="flex flex-wrap gap-x-6 gap-y-3 text-sm font-semibold text-[hsl(var(--brand-accent-deep))]">
          <a href="#connections" className="flex items-center gap-2 hover:underline"><Link2 size={16} aria-hidden />Connect accounts</a>
          <a href="#device-keys" className="flex items-center gap-2 hover:underline"><KeyRound size={16} aria-hidden />Device keys</a>
          <a href="#memberships" className="flex items-center gap-2 hover:underline"><Box size={16} aria-hidden />My FlatCrates ({crates.length})</a>
        </nav>
        <div className="grid items-start gap-7 lg:grid-cols-[1.1fr_1fr]">
          <section className="min-w-0 space-y-3" aria-labelledby="connections">
            <h2 id="connections" className="fc-title scroll-mt-4 text-xl">Personal connections</h2>
            <p className="text-sm text-[hsl(var(--fc-fg-secondary))]">
              Sign in to the services you need. Your teammates never use your credentials. You can add more accounts later.
            </p>
            {oauth_error ? <p role="alert" className="text-sm text-red-700">Authorization did not finish. Try connecting again.</p>
              : oauth_saved ? <p role="status" className="text-sm">Authorization saved. Ask your administrator to finish setup.</p>
                : oauth_connected && <p role="status" className="text-sm">Authorization finished. Check your connection below.</p>}
            {connections.size ? <ServicesPanel userId={member.userId} memberTeams={Object.fromEntries(connections)} />
              : <p className="fc-card p-4 text-sm">No accounts to connect yet. You can still use the models assigned to you.</p>}
          </section>
          <div className="min-w-0 space-y-6">
          <MemberDevices />
          <section className="min-w-0 space-y-3" aria-labelledby="memberships">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="memberships" className="fc-title scroll-mt-4 text-xl">My FlatCrates</h2>
              <Link href="/me/files" className="fc-btn fc-btn-sm fc-btn-secondary">My personal files</Link>
            </div>
            {!!crates.length && <p className="text-sm text-[hsl(var(--fc-fg-secondary))]">Choose a team in your app to use its services and shared files. Each member has their own permissions. Your chats stay private.</p>}
            {!crates.length && <p className="fc-card p-4 text-sm">You don&apos;t belong to a FlatCrate yet. Ask your administrator to add you.</p>}
            {crates.map(crate => (
              <article key={crate.id} className="fc-card space-y-3 p-4">
                <h3 className="fc-card-title flex items-center gap-2 wrap-anywhere">
                  <Box aria-hidden size={18} className="shrink-0 text-[hsl(var(--brand-accent-deep))]" />{crate.name}
                </h3>
                {crate.services.length ? (
                  <ul className="space-y-2 text-sm">
                    {crate.services.map(({ id, mode }) => (
                      <li className="flex flex-wrap items-center justify-between gap-2" key={id}>
                        <span className="min-w-0 wrap-anywhere">{available.get(id)?.name}</span>
                        <AccessBadge mode={mode} />
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-sm text-[hsl(var(--fc-fg-secondary))]">Files only</p>}
                {crate.services.some(s => s.id === "figma_canvas") && <CanvasPairing crateId={crate.id}
                  name={crate.name} paired={canvasStatus(member.userId, crate.id).connected} />}
                <MemberFiles id={crate.id} name={crate.name} access={crate.files} />
              </article>
            ))}
          </section>
          </div>
        </div>
      </div>
    </>
  );
}
