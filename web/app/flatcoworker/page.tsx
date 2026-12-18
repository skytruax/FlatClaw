import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowDown, ArrowRight, Download } from "lucide-react";
import { Section } from "@/components/Section";
import { Screenshot } from "@/components/Screenshot";
import { desktop as desktopRelease, fileSize } from "@/lib/downloads";
import { GITHUB_URL, SCHEDULE_DEMO_URL, SITE_VERSION } from "@/lib/site";
import { BidCalculator, OakHallTour, WorkspaceTour } from "./Tour";

const title = "FlatCoworker for Windows and macOS";
const description = "Start a blank desktop chat with FlatClaw, Synthetic, OpenAI or a compatible endpoint. Bring your own files to compare quotes, check invoices and draft follow-ups.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "https://flatclaw.org/flatcoworker/" },
  openGraph: { title, description, url: "/flatcoworker/", siteName: "FlatClaw", type: "website" },
  twitter: { card: "summary_large_image", title, description },
};

export default function FlatCoworkerPage() {
  const desktop = desktopRelease;
  return (
    <>
      <div className="overflow-hidden bg-[hsl(var(--brand-primary))] text-white" style={{ backgroundImage: "radial-gradient(ellipse at 82% 60%, #125f98, transparent 59%)" }}>
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-12 sm:py-16 lg:grid-cols-[0.88fr_1.12fr] lg:gap-14 lg:py-20">
          <div>
            <div className="mb-6 flex items-center gap-3">
              <Image src="/flatcoworker/mark.svg" width={42} height={42} alt="" />
              <span className="text-xl font-semibold tracking-tight">FlatCoworker</span>
              {desktop && <span className="border-l border-white/30 pl-3 text-sm text-sky-200">Preview {desktop.version}</span>}
            </div>
            <h1 className="text-balance text-[2.65rem] font-bold leading-[1.05] tracking-tight sm:text-6xl lg:text-[3.4rem] xl:text-6xl">
              Your files. <span className="text-sky-300">Your choice of AI.</span>
            </h1>
            <p className="mt-5 max-w-lg text-lg leading-relaxed text-slate-100">Open a blank chat, attach the documents you choose and ask your own question. Check an invoice, compare quotes or draft a reply.</p>
            <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-4 text-sm font-semibold">
              {desktop && <a href="#download" className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-3 text-[hsl(var(--brand-primary))] hover:bg-sky-100">
                <Download size={18} aria-hidden="true" />{desktop.unsigned ? "Download the unsigned preview" : "Download FlatCoworker"}
              </a>}
              <a href="#workspace" className="inline-flex items-center gap-2 py-2 underline-offset-4 hover:underline">Choose a provider <ArrowDown size={17} aria-hidden="true" /></a>
              <a href="#kilo-eval" className="inline-flex items-center gap-2 py-2 text-sky-200 underline-offset-4 hover:underline">Kilo Desktop evaluation <ArrowDown size={17} aria-hidden="true" /></a>
            </div>
            <p className="mt-4 text-sm text-slate-200">{desktop ? "Windows and macOS. Use your own provider without a FlatClaw server." : "Desktop downloads are currently unavailable."}</p>
          </div>
          <figure className="mx-auto w-full max-w-2xl">
            <Screenshot src="/flatcoworker/blank.webp" alt="A blank FlatCoworker chat with Use Synthetic and Other providers buttons." caption="Start a new chat" width={2160} height={1520} preload />
            <figcaption className="mt-4 text-sm text-sky-100">Choose FlatClaw, Synthetic, OpenAI or another compatible provider.</figcaption>
          </figure>
        </div>
      </div>

      {desktop && (
        <Section id="download" variant="soft" eyebrow={`FlatCoworker ${desktop.version}`}
          title="Download FlatCoworker for your computer"
          lede={desktop.unsigned ? "These ZIPs are unsigned test builds. Apple has not notarized the Mac app. Windows or macOS may block it. If blocked, leave your security settings in place and wait for a signed installer." : "Both installers are signed. Apple has also notarized the Mac version."}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {desktop.files.map(({ file, bytes, system, label }) => (
              <a key={file} href={`${desktop.assets}/${file}`} className="grid gap-2 rounded-xl p-5 bg-white shadow-sm ring-1 ring-slate-200 hover:ring-sky-600">
                <span className="inline-flex gap-2 items-center font-semibold"><Download size={18} aria-hidden="true" />{system}</span>
                <span className="text-sm text-slate-600">{label}</span>
                <span className="text-sm font-medium text-[hsl(var(--brand-accent-deep))]">{desktop.unsigned ? "Unsigned ZIP" : "Signed installer"} · {fileSize(bytes)}</span>
              </a>
            ))}
          </div>
          {desktop.unsigned && (
            <div className="mt-6 grid gap-4 text-sm leading-relaxed md:grid-cols-2">
              <p><strong>Windows:</strong> Choose x64 for Intel or AMD and ARM64 for Windows on Arm. To check, open Settings &gt; System &gt; About and look for System type. Right-click the ZIP, select <strong>Extract All</strong> and open <strong>FlatCoworker.exe</strong> inside the extracted folder.</p>
              <p><strong>Mac:</strong> Open About This Mac from the Apple menu to check your chip. Choose Apple silicon for an M-series chip or Intel for an Intel processor. Double-click the ZIP and open FlatCoworker.</p>
            </div>
          )}
          <p className="mt-5 max-w-3xl text-sm leading-relaxed">Select <strong>Use Synthetic</strong>, paste your API key and choose <strong>Start chatting</strong>. You can also <a className="font-medium text-sky-800 underline" href="#workspace">choose a different provider</a>. The app never forwards a failed request to another service.</p>
          <div className="mt-4 flex flex-wrap gap-5 text-sm text-[hsl(var(--brand-accent-deep))] underline">
            <a href={`${desktop.assets}/SHA256SUMS`}>SHA-256 checksums</a>
            <a href={desktop.notes}>Release notes</a>
            <Link href="/downloads/#flatcode">VS Code downloads</Link>
          </div>
        </Section>
      )}

      <Section id="workspace" eyebrow="Getting started" title="Choose where your messages go"
        lede="Use your own API account for personal chat or a FlatClaw device key for managed access. Switching providers clears the conversation, draft and attachments.">
        <div className="grid gap-10 md:grid-cols-2">
          <figure>
            <Screenshot src="/flatcoworker/synthetic.webp" caption="Use Synthetic" alt="Synthetic setup with one API key field, an optional remember setting and a Start chatting button." width={2160} height={1520} />
            <figcaption className="mt-5 leading-relaxed text-slate-600"><strong className="block text-lg text-slate-900">Start with Synthetic</strong>Select <strong>Use Synthetic</strong>, paste your <a className="text-sky-800 underline" href="https://dev.synthetic.new/docs/api/overview">Synthetic API key</a> and choose <strong>Start chatting</strong>. The model is already selected. For OpenAI or a compatible endpoint, select Other providers. Your chosen service processes messages and attachments under your API plan.</figcaption>
          </figure>
          <figure>
            <Screenshot src="/flatcoworker/welcome.webp" caption="Connect to FlatClaw" alt="FlatClaw provider setup asking for the Portal address and device key." width={2160} height={1520} />
            <figcaption className="mt-5 leading-relaxed text-slate-600"><strong className="block text-lg text-slate-900">Connect to your team</strong>Choose Other providers, then FlatClaw. Enter your Portal address and device key. Shared workspaces and company tools require the managed Gateway preview. The public server does not yet include that API.</figcaption>
          </figure>
        </div>
        <Link href="/gateway/#portal" className="mt-7 inline-flex items-center gap-2 font-semibold text-sky-800 hover:underline">See the Gateway permissions behind this workspace <ArrowRight size={17} aria-hidden="true" /></Link>
      </Section>

      <Section id="kilo-eval" variant="dark" eyebrow="FlatCoworker Eval · Source only" title="Try the full Kilo Desktop workspace"
        lede="Build a separate evaluation of Kilo Desktop 1.0.2 with its original workspace, plugins and Kilo CLI 7.8.40. It uses a separate profile and leaves your existing Kilo installation in place.">
        <div className="grid gap-8 md:grid-cols-2 md:gap-14">
          <div>
            <h3 className="text-xl font-semibold">Work across a project</h3>
            <p className="mt-3 leading-relaxed text-sky-100">Open a test folder, resume a session and review proposed changes alongside the files. Choose Synthetic in Kilo’s AI Providers settings or use a compatible FlatClaw test Portal.</p>
            <a href={`${GITHUB_URL}/blob/${SITE_VERSION}/README.md#flatcoworker-eval`} className="mt-5 inline-flex items-center gap-2 rounded-lg bg-white px-5 py-3 text-sm font-semibold text-sky-950 hover:bg-sky-100">Build from source <ArrowRight size={17} aria-hidden="true" /></a>
          </div>
          <div className="border-l-2 border-sky-400 pl-5">
            <h3 className="text-xl font-semibold">For evaluation only</h3>
            <p className="mt-3 leading-relaxed text-sky-100">The evaluation is separate from the desktop downloads above. We publish our source changes only. Kilo Desktop is copyright Anaconda, Inc. Its license requires a valid commercial agreement for production use.</p>
            <div className="mt-5 flex flex-wrap gap-5 text-sm font-semibold text-sky-200 underline underline-offset-4">
              <a href={`${GITHUB_URL}/tree/${SITE_VERSION}/flatcoworker/kilo-eval`}>View source changes</a>
              <a href="https://github.com/Kilo-Org/kilo-desktop/blob/v1.0.2/LICENSE.md">Kilo Desktop license</a>
            </div>
          </div>
        </div>
      </Section>

      <Section id="teams" variant="soft" eyebrow="Connected workspaces · Development preview" title="From the invoice to the job site"
        lede="Choose a team to see its files and draft question. We captured these screens in the desktop app connected to a test Portal. The files are samples and the questions have not been sent.">
        <WorkspaceTour />
      </Section>

      <Section id="estimating" eyebrow="Website example · Estimating" title="Is the lower bid really $8,400 cheaper?"
        lede="Explore an example decision with sample bids. These screenshots show the earlier 0.1.0 demo. The current download opens to an empty chat with no example data.">
        <OakHallTour />
        <BidCalculator />
      </Section>

      <div className="bg-sky-950 text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-6 px-5 py-12">
          <div>
            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">What would you ask about your files?</h2>
            <p className="mt-2 text-sky-100">Bring a question from your team. We’ll walk through it with sample documents.</p>
          </div>
          <a href={SCHEDULE_DEMO_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-3 font-semibold text-sky-950 hover:bg-sky-100">Schedule a team demo <ArrowRight size={18} aria-hidden="true" /></a>
        </div>
      </div>
    </>
  );
}
