import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowDown, ArrowRight, BookOpen, CodeXml, FolderOpen, Network, Plug } from "lucide-react";
import { Section } from "@/components/Section";
import { Screenshot } from "@/components/Screenshot";
import { nativeDesktop } from "@/lib/downloads";
import { GITHUB_URL, SCHEDULE_DEMO_URL, SITE_VERSION } from "@/lib/site";
import { BidCalculator, WorkspaceTour } from "./Tour";

const title = `FlatCoworker ${nativeDesktop.version} for desktop`;
const description = "Build the native preview from source. Compare local and team files in chat with your approval. Use your own provider or connect to FlatClaw Gateway.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "https://flatclaw.org/flatcoworker/" },
  openGraph: { title, description, url: "/flatcoworker/", siteName: "FlatClaw", type: "website" },
  twitter: { card: "summary_large_image", title, description },
};

export default function FlatCoworkerPage() {
  return (
    <>
      <div className="overflow-hidden bg-[hsl(var(--brand-primary))] text-white" style={{ backgroundImage: "radial-gradient(ellipse at 82% 60%, #125f98, transparent 59%)" }}>
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-12 sm:py-16 lg:grid-cols-[0.88fr_1.12fr] lg:gap-14 lg:py-20">
          <div>
            <div className="mb-6 flex flex-wrap items-center gap-3">
              <Image src="/flatcoworker/mark.svg" width={42} height={42} alt="" />
              <span className="text-xl font-semibold tracking-tight">FlatCoworker</span>
              <span className="border-l border-white/30 pl-3 text-sm text-sky-200">{nativeDesktop.version} · Native desktop preview</span>
            </div>
            <h1 className="text-balance text-[2.65rem] font-bold leading-[1.05] tracking-tight sm:text-6xl lg:text-[3.4rem] xl:text-6xl">
              Your files. <span className="text-sky-300">Your choice of AI.</span>
            </h1>
            <p className="mt-5 max-w-lg text-lg leading-relaxed text-slate-100">Compare a quote on your computer with the bid your team shared. Ask in chat, review each file request and draft a follow-up without syncing your folder.</p>
            <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-4 text-sm font-semibold">
              <a href={nativeDesktop.source} className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-3 text-sky-950 hover:bg-sky-100">
                <CodeXml size={18} aria-hidden="true" />View source on GitHub
              </a>
              <a href="#download" className="inline-flex items-center gap-2 py-2 underline-offset-4 hover:underline">Build instructions <ArrowDown size={17} aria-hidden="true" /></a>
              <a href="#workspace" className="inline-flex items-center gap-2 py-2 text-sky-200 underline-offset-4 hover:underline">Get started <ArrowDown size={17} aria-hidden="true" /></a>
            </div>
            <p className="mt-4 text-sm text-slate-200">Source only. This preview has no public desktop installers.</p>
          </div>
          <figure className="mx-auto w-full max-w-2xl">
            <Screenshot src="/flatcoworker/flatcrates.webp" alt="Two sample bid sheets selected for comparison in the Estimating FlatCrate." caption="Comparing bids in a FlatCrate" width={2160} height={1520} preload />
            <figcaption className="mt-4 text-sm text-sky-100">This example uses attachments. A model marked <strong>Tools</strong> can also ask to read the bids directly. <a href="#estimating" className="underline underline-offset-4">Try the bid comparison.</a></figcaption>
          </figure>
        </div>
      </div>

      <Section id="download" variant="soft" eyebrow={`FlatClaw ${SITE_VERSION} · FlatCoworker ${nativeDesktop.version}`}
        title="Build the native app from source"
        lede="The README lists the prerequisites and build steps. If you need an installer, wait for signing and native verification. Keep your operating system’s security checks enabled.">
        <div className="flex flex-wrap items-center gap-5 text-sm font-semibold text-sky-800">
          <a href={nativeDesktop.readme} className="inline-flex items-center gap-2 rounded-lg bg-sky-800 px-5 py-3 text-white hover:bg-sky-900"><BookOpen size={17} aria-hidden="true" />Read the build guide</a>
          <a className="underline underline-offset-4" href={nativeDesktop.source}>Source for {SITE_VERSION}</a>
          <a className="underline underline-offset-4" href={`${GITHUB_URL}/releases/tag/${SITE_VERSION}`}>Release notes</a>
        </div>
        <details id="kilo-eval" className="mt-6 scroll-mt-24 text-sm leading-relaxed text-slate-600">
          <summary className="cursor-pointer font-semibold text-sky-800">Historical versions</summary>
          <p className="mt-3">The <a className="text-sky-800 underline" href={`${GITHUB_URL}/releases/tag/v0.4.9`}>v0.4.9 release</a> contains the old unsigned FlatCoworker 0.2.0 ZIPs. They do not include the current Gateway changes. The Mac preview was not notarized.</p>
          <p className="mt-2">The <a className="text-sky-800 underline" href={`${GITHUB_URL}/blob/v0.4.10/README.md#flatcoworker-eval`}>v0.4.10 Kilo Desktop evaluation</a> was a separate source experiment with its <a className="text-sky-800 underline" href="https://github.com/Kilo-Org/kilo-desktop/blob/v1.0.2/LICENSE.md">own license</a>.</p>
        </details>
      </Section>

      <Section id="workspace" eyebrow="Getting started" title="Choose where your messages go">
        <div className="grid items-center gap-8 md:grid-cols-[1fr_1.2fr] lg:gap-14">
          <div className="space-y-6">
            {[
              { Icon: Network, name: "FlatClaw Gateway", body: "In the Portal, open Your apps and teams. Connect the accounts you need and choose Device keys → New key. In the app, enter the Portal address in Gateway address and the key in Device token. Choose Connect to Gateway." },
              { Icon: Plug, name: "Use another provider", body: "Choose Synthetic, OpenAI or a compatible endpoint, enter its settings and select Start chatting. Messages, attachments and approved file results go directly to that provider. This connection has no team tools." },
              { Icon: FolderOpen, name: "Work offline", body: "Open a local folder and edit files without connecting to a provider. You need a connection to send a message. Save your work before switching to Gateway: local files close and unsent drafts and attachments are cleared." },
            ].map(({ Icon, name, body }) => (
              <article key={name} className="border-t border-slate-300 pt-5">
                <h3 className="flex items-center gap-3 text-lg font-semibold"><Icon size={21} className="shrink-0 text-sky-800" aria-hidden="true" />{name}</h3>
                <p className="mt-3 text-sm leading-relaxed text-slate-600">{body}</p>
              </article>
            ))}
          </div>
          <figure>
            <Screenshot src="/flatcoworker/native-setup.webp" caption="Connect the native desktop app" alt="FlatCoworker offers Gateway address and Device token fields, another provider, or offline work." width={2160} height={1520} />
            <figcaption className="mt-4 text-sm leading-relaxed text-slate-600">Use a different key for each installation. Enter it only in the device field, never in a chat. Use <strong>Connections and account setup</strong> to copy the Portal setup link after connecting.</figcaption>
          </figure>
        </div>
        <Link href="/gateway/#setup" className="mt-7 inline-flex items-center gap-2 font-semibold text-sky-800 hover:underline">Follow the device sign-in guide <ArrowRight size={17} aria-hidden="true" /></Link>
      </Section>

      <Section id="native-preview" variant="soft" eyebrow="FlatCrates · Managed access" title="Share the bid sheets, not the conversation"
        lede="Choose My files for your personal server workspace or a FlatCrate for your team. Members can read shared files. Administrators grant upload access and access to each service separately for each member.">
        <div className="grid items-center gap-9 md:grid-cols-[1fr_1.4fr] lg:gap-16">
          <div className="space-y-6 leading-relaxed text-slate-700">
            <div>
              <h3 className="mb-2 text-xl font-semibold text-slate-900">Link one local folder</h3>
              <p>Keep your team selected. Under <strong>Local project</strong>, choose <strong>New</strong>, name the folder and choose its parent, or use <strong>Open</strong> for an existing folder. The link lasts for this connection. Nothing uploads or syncs automatically.</p>
            </div>
            <div>
              <h3 className="mb-2 text-xl font-semibold text-slate-900">Ask in chat without attaching files</h3>
              <p>Choose a model marked <strong>Tools</strong>. In chat it can ask to list or read files in the active personal or team workspace on the server, or in your selected local project. Approve each request separately to share names or text with the model.</p>
            </div>
            <div>
              <h3 className="mb-2 text-xl font-semibold text-slate-900">Switch models in the same chat</h3>
              <p>Press Ctrl+K (Cmd+K on Mac) to change models. You keep your conversation, draft and attachments. Switching does not send them, but your next request can include earlier context, even when the provider changes.</p>
            </div>
            <div>
              <h3 className="mb-2 text-xl font-semibold text-slate-900">Review a tool request</h3>
              <p>Check the target and action before choosing <strong>Allow once</strong> or <strong>Decline</strong>. Writes to the six managed services also need Portal approval before they run.</p>
              <Link href="/gateway/#services" className="mt-3 inline-flex items-center gap-2 font-semibold text-sky-800 hover:underline">See how tool access works <ArrowRight size={17} aria-hidden="true" /></Link>
            </div>
          </div>
          <figure className="mx-auto w-full max-w-2xl">
            <Screenshot src="/flatcoworker/models.webp" caption="Change models in a conversation" alt="FlatCoworker’s model picker shows the assigned models grouped by provider." width={2160} height={1520} />
            <figcaption className="mt-4 text-sm leading-relaxed text-slate-600">Sample model choices. Without Tools, attach the files or paste the text you want to share. Switching teams changes your conversations and permissions.</figcaption>
            <p className="mt-4 text-sm leading-relaxed text-slate-600"><strong>Reading PDFs:</strong> Install Poppler (<code>pdftotext</code>) for local text extraction. The limit is 16 MiB per PDF read or per batch of PDF attachments. Text is truncated at 64,000 bytes. There’s no OCR for image-only scans.</p>
            <details className="mt-5 text-sm leading-relaxed text-slate-600">
              <summary className="cursor-pointer font-semibold text-sky-800">What happens to my history?</summary>
              <p className="mt-2">Managed chats stay in memory on this device until you disconnect, switch providers, quit or the app detects lost access. Direct chats with a key are encrypted locally for that connection. Forgetting a saved key doesn’t erase that history or revoke a device in the Portal.</p>
            </details>
          </figure>
        </div>
      </Section>

      <Section id="teams" eyebrow="Website examples" title="From the invoice to the job site"
        lede="Choose a sample workspace to see which files to compare and what to ask. These examples run in your browser without sending files or contacting a model.">
        <WorkspaceTour />
      </Section>

      <Section id="estimating" variant="soft" eyebrow="Website example · Estimating" title="Is the lower bid really $8,400 cheaper?"
        lede="Bid A starts at $186,200 but excludes cleanup and leaves equipment rental unpriced. Bid B includes both for $194,600. Try adding $5,600 for cleanup and $3,400 for rental to compare the same scope.">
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
