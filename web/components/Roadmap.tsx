import { extension, nativeDesktop } from "@/lib/downloads";
import { GITHUB_URL, SITE_RELEASE_DATE, SITE_VERSION } from "@/lib/site";

const milestones = [
  {
    version: `${SITE_VERSION} · ${SITE_RELEASE_DATE}`,
    status: "Current",
    points: [
      "The public Marketplace bundles 39 integrations: 8 pinned upstream kits, 26 fixed read adapters and 5 managed connectors. The kits alone cover 400 tools: 212 reads and 188 actions that require Portal review.",
      "Admins set read and write access per member in each FlatCrate. Private tools sit outside the public catalog. Members can add public integrations for read-only use where allowed.",
      `FlatCoworker ${nativeDesktop.version} remains a source-only preview for Windows x64 and ARM64, Apple silicon and Intel Macs, and Linux x64. You can also use Gateway in the browser without a download.`,
      `This is a FlatClaw source release. FlatCode for VS Code keeps the existing VSIX packages, including ${extension.version} for Linux x64.`,
    ],
  },
  {
    version: "v0.5",
    status: "Planned",
    points: [
      "Business rules for limits, escalation and approvals, with role-based routing and weekly reporting.",
      "Additional connectors for commerce, CRM and estimating, plus storefront chat and internal messaging channels.",
      "Scheduled reports across business systems, with exceptions sent to a person for review.",
    ],
  },
  {
    version: "v0.6+",
    status: "Later",
    points: [
      "Voice agents for intake and booking, with the same escalation rules and case records.",
      "Document search with citations and role-based visibility, separate from FlatCode’s local code index.",
      "Managed cloud provisioning, backup and restore, upgrade rehearsals and enterprise sign-in.",
    ],
  },
];

export function Roadmap() {
  return (
    <>
      <ol className="space-y-5">
        {milestones.map(({ version, status, points }, i) => (
          <li key={version} className="flex gap-4 sm:gap-6">
            <div aria-hidden="true" className="flex shrink-0 flex-col items-center pt-2">
              <span className={`size-3 rounded-full ring-4 ring-sky-100 ${i === 0 ? "bg-sky-700" : "bg-slate-400"}`} />
              {i < milestones.length - 1 && <span className="mt-3 w-px flex-1 bg-slate-300" />}
            </div>
            <div className="max-w-3xl pb-2">
              <h3 className="flex flex-wrap items-center gap-3 text-lg font-semibold">
                {version}
                <span className={`rounded px-2 py-1 text-[11px] font-semibold uppercase tracking-widest ${i === 0 ? "bg-sky-100 text-sky-900" : "bg-slate-200 text-slate-700"}`}>{status}</span>
              </h3>
              <ul className="mt-3 list-disc space-y-2 pl-4 text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))] marker:text-sky-700">
                {points.map(point => <li key={point}>{point}</li>)}
              </ul>
            </div>
          </li>
        ))}
      </ol>
      <details className="mt-6 border-t border-slate-300 pt-5 text-sm leading-relaxed text-slate-600">
        <summary className="cursor-pointer font-semibold text-sky-800">Earlier releases</summary>
        <p className="mt-3"><a className="text-sky-800 underline" href={`${GITHUB_URL}/releases/tag/v0.4.11`}>v0.4.11</a> introduced managed Gateway access for desktop and VS Code.</p>
        <p className="mt-2"><a className="text-sky-800 underline" href={`${GITHUB_URL}/releases/tag/v0.4.10`}>v0.4.10</a> included a separate source evaluation of Kilo Desktop.</p>
      </details>
    </>
  );
}
