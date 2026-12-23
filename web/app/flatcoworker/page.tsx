import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowDown, ArrowRight, Download, FolderOpen, Network, Plug } from "lucide-react";
import { DesktopSource } from "@/components/DesktopSource";
import { Section } from "@/components/Section";
import { Screenshot } from "@/components/Screenshot";
import { nativeDesktop } from "@/lib/downloads";
import { GITHUB_URL, SCHEDULE_DEMO_URL, SITE_VERSION } from "@/lib/site";
import { BidCalculator, WorkspaceTour } from "./Tour";

const title = `FlatCoworker ${nativeDesktop.version} for desktop`;
const description = "Build the desktop preview from source. Compare local and team files, search the public web with Gateway or try computer use on an isolated Linux display.";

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
            <p className="mt-5 max-w-lg text-lg leading-relaxed text-slate-100">Compare a local quote with your team’s bid. Review edits, queue follow-up questions and save the comparison as a PDF without syncing your folder.</p>
            <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-4 text-sm font-semibold">
              <a href={nativeDesktop.archive} className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-3 text-sky-950 hover:bg-sky-100">
                <Download size={18} aria-hidden="true" />Download source ZIP
              </a>
              <a href="#download" className="inline-flex items-center gap-2 py-2 underline-offset-4 hover:underline">Build instructions <ArrowDown size={17} aria-hidden="true" /></a>
              <a href="#workspace" className="inline-flex items-center gap-2 py-2 text-sky-200 underline-offset-4 hover:underline">Get started <ArrowDown size={17} aria-hidden="true" /></a>
              <a href="#computer-use" className="inline-flex items-center gap-2 py-2 text-sky-200 underline-offset-4 hover:underline">Linux computer use <ArrowDown size={17} aria-hidden="true" /></a>
            </div>
            <p className="mt-4 text-sm text-slate-200">Source only for Windows, macOS and Linux. This preview has no public desktop installers.</p>
          </div>
          <figure className="mx-auto w-full max-w-2xl">
            <Screenshot src="/flatcoworker/flatcrates.webp" alt="Two sample bid sheets selected for comparison in the Estimating FlatCrate." caption="Comparing bids in a FlatCrate" width={2160} height={1520} preload />
            <figcaption className="mt-4 text-sm text-sky-100">This example uses attachments. A model marked <strong>Tools</strong> can also ask to read the bids directly. <a href="#estimating" className="underline underline-offset-4">Try the bid comparison.</a></figcaption>
          </figure>
        </div>
      </div>

      <Section id="download" variant="soft" eyebrow={`FlatClaw ${SITE_VERSION} · FlatCoworker ${nativeDesktop.version}`}
        title="Build the native app from source">
        <DesktopSource />
        <p className="mt-3 text-sm text-slate-600">Prefer not to build? Gateway members can use <Link className="text-sky-800 underline underline-offset-4" href="/gateway/#browser">browser chat in the Portal</Link>. See the <a className="text-sky-800 underline underline-offset-4" href={`${GITHUB_URL}/releases/tag/${SITE_VERSION}`}>release notes</a>.</p>
        <details id="kilo-eval" className="mt-6 scroll-mt-24 text-sm leading-relaxed text-slate-600">
          <summary className="cursor-pointer font-semibold text-sky-800">Historical versions</summary>
          <p className="mt-2">The <a className="text-sky-800 underline" href={`${GITHUB_URL}/blob/v0.4.10/README.md#flatcoworker-eval`}>v0.4.10 Kilo Desktop evaluation</a> was a separate source experiment with its <a className="text-sky-800 underline" href="https://github.com/Kilo-Org/kilo-desktop/blob/v1.0.2/LICENSE.md">own license</a>.</p>
        </details>
      </Section>

      <Section id="workspace" eyebrow="Getting started" title="Choose where your messages go">
        <div className="grid items-center gap-8 md:grid-cols-[1fr_1.2fr] lg:gap-14">
          <div className="space-y-6">
            {[
              { Icon: Network, name: "FlatClaw Gateway", body: "In the Portal, open Your apps and teams. Connect the accounts you need and choose Device keys → New key. In the app, enter the Portal address in Gateway address and the key in Device token. Choose Connect to Gateway." },
              { Icon: Plug, name: "Use another provider", body: "Choose Synthetic, OpenAI or a compatible endpoint and select Start chatting. Messages, attachments and file results go directly to that provider, outside Gateway policy and budgets. Chat and Plan can request local reads. Local writes require Agent mode." },
              { Icon: FolderOpen, name: "Work offline", body: "Open or create a local folder, edit text files and review changes against Git without connecting to a provider. Save your changes before switching projects. You need a connection to send a message." },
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
        lede="Chat has no project files. Choose Local Projects for a folder on your computer, or select a FlatCrate under Team Projects to work with shared files alongside a local folder. Each project keeps its own chats and drafts.">
        <div className="grid items-center gap-9 md:grid-cols-[1fr_1.4fr] lg:gap-16">
          <div className="space-y-6 leading-relaxed text-slate-700">
            <div>
              <h3 className="mb-2 text-xl font-semibold text-slate-900">Review edits in your folder</h3>
              <p>Choose a model marked <strong>Tools</strong>. Ask it to find the rental charge and update your local notes. Reads share names or content with the model. Local changes don’t sync to the team. <strong>Undo edit</strong> restores the last local edit if the file hasn’t changed, but won’t delete a new file.</p>
            </div>
            <div>
              <h3 className="mb-2 text-xl font-semibold text-slate-900">Decide who gets the PDF</h3>
              <p>With Gateway’s PDF tool enabled, review the request and choose a new local file in the save dialog. To publish a reply instead, use <strong>Save to team</strong> for Markdown or PDF where available. This requires shared write access and creates a new document visible to current and future members.</p>
            </div>
            <div>
              <h3 className="mb-2 text-xl font-semibold text-slate-900">Switch models in the same chat</h3>
              <p>Press Ctrl+K (Cmd+K on Mac) to change models. You keep your conversation, draft and attachments. Switching does not send them, but your next request can include earlier context, even when the provider changes.</p>
            </div>
          </div>
          <figure className="mx-auto w-full max-w-2xl">
            <Screenshot src="/flatcoworker/models.webp" caption="Change models in a conversation" alt="FlatCoworker’s model picker shows the assigned models grouped by provider." width={2160} height={1520} />
            <figcaption className="mt-4 text-sm leading-relaxed text-slate-600">Sample model choices. Without Tools, attach the files or paste the text you want to share. Switching teams changes your conversations and permissions.</figcaption>
            <p className="mt-4 text-sm leading-relaxed text-slate-600"><strong>Reading PDFs:</strong> Poppler (<code>pdftotext</code>) extracts text locally. The limit is 16 MiB per PDF read or per batch of PDF attachments. Text is truncated at 64,000 bytes. There’s no OCR for image-only scans. Creating a PDF doesn’t need Poppler.</p>
            <details className="mt-5 text-sm leading-relaxed text-slate-600">
              <summary className="cursor-pointer font-semibold text-sky-800">Does it remember my folders?</summary>
              <p className="mt-2">Folder links stay on this device, separate for each verified Gateway account and server. Offline projects have their own list. Direct providers with a key use their encrypted history. Reopening a folder doesn’t restore file approvals. <strong>Forget folder</strong> removes the link, drafts and Gateway chats, not your files.</p>
            </details>
            <details className="mt-5 text-sm leading-relaxed text-slate-600">
              <summary className="cursor-pointer font-semibold text-sky-800">What happens to my history?</summary>
              <p className="mt-2">Managed chats stay in memory on this device until you disconnect, switch providers, quit or the app detects lost access. Direct chats with a key are encrypted locally for that connection. Forgetting a saved key doesn’t erase that history or revoke a device in the Portal.</p>
            </details>
          </figure>
        </div>
        <div id="permissions" className="mt-10 scroll-mt-24 border-t border-slate-300 pt-8">
          <h3 className="text-2xl font-bold tracking-tight">What runs without asking?</h3>
          <p className="mt-3 max-w-3xl leading-relaxed text-slate-700">Open <strong>Auto-approve</strong> below the message box, choose what to allow and select <strong>Apply</strong>. Tool results can become part of the conversation sent to your model.</p>
          <div className="mt-6 grid gap-6 text-sm leading-relaxed text-slate-700 md:grid-cols-3">
            <p><strong className="mb-1 block text-base">File tools ask by default</strong>You can separately allow local reads, local writes, shared reads and new shared documents without prompts. These choices reset when your model, project, connection or access changes.</p>
            <p><strong className="mb-1 block text-base">Eligible lookups start on</strong>Turn off <strong>Lookups, calculations and direct service requests</strong> to inspect these calls before submission. This choice covers Gateway chats on this device. It doesn’t change your team’s grants.</p>
            <p><strong className="mb-1 block text-base">Team reviews are off by default</strong>A team write grant can let you create a Jira issue immediately. An admin can require review for specific tools, including reads. Choose <strong>Review request</strong> and sign in to decide a held request. A device key can’t approve it.</p>
          </div>
          <p className="mt-5 max-w-3xl text-sm leading-relaxed text-slate-700"><strong>Check the result.</strong> Ask “Did it go through?” in the original chat. FlatCoworker checks the existing approval without repeating the request. An approval alone doesn’t confirm completion. If the outcome is unclear, check the service before trying again.</p>
          <Link href="/gateway/#reviews" className="mt-5 inline-flex items-center gap-2 font-semibold text-sky-800 hover:underline">See team reviews and Marketplace setup <ArrowRight size={17} aria-hidden="true" /></Link>
        </div>
        <div className="mt-8 grid gap-6 rounded-xl bg-white p-6 text-sm leading-relaxed text-slate-700 ring-1 ring-slate-200 md:grid-cols-2">
          <p><strong className="mb-1 block text-base">Search and read public pages</strong>With Gateway’s built-in tools enabled, search the web or fetch a public page without linking a folder. Search sends queries to Exa by default. Page requests contact the site. Keep private details out of both.</p>
          <p><strong className="mb-1 block text-base">See what’s connected</strong>Open <strong>Connections → Show tools</strong> to inspect available operations without running them. Check <strong>Needs attention</strong> for missing sign-ins or disabled services. After connecting in the Portal, select <strong>Refresh</strong>.</p>
          <p><strong className="mb-1 block text-base">Queue a follow-up in chat</strong>While a reply runs, queue up to ten messages per chat. Edit, pause or remove them before they send. Stopping a reply or waiting on approval pauses the queue. Unsent messages don’t survive quitting the app.</p>
          <p><strong className="mb-1 block text-base">Schedule work on your agent</strong>Use <strong>Scheduled tasks</strong> with Gateway for work that should run even when the app is closed. Jobs use your agent’s permissions, not local approvals, and cannot read files that exist only on your computer. Check run history for results.</p>
        </div>
        <div id="computer-use" className="mt-10 scroll-mt-24 border-t border-slate-300 pt-8">
          <h3 className="text-2xl font-bold tracking-tight">Try an app on an isolated Linux display</h3>
          <p className="mt-3 max-w-3xl leading-relaxed text-slate-700">With a Tools model, review each request to open an app, click or type on a private offline display. The model can see window details and, with vision, screenshots of that display. It can’t operate your desktop.</p>
          <div className="mt-6 grid items-center gap-8 text-sm leading-relaxed text-slate-700 lg:grid-cols-2 lg:gap-12">
            <div className="space-y-5">
              <p><strong className="mb-1 block text-base">For one reply</strong>In Chat, choose <strong>Auto-approve → Enable computer use in a temporary workspace → Apply</strong>. No local folder or attachment is mounted. Finishing or stopping the reply discards the temporary files.</p>
              <p><strong className="mb-1 block text-base">To keep changes</strong>Enable project tools only in a trusted working copy. Commands can modify or delete files there. In a team project, they see the linked local folder, not shared server files. Direct providers require Agent mode.</p>
              <p>Requires a compatible Linux sandbox with bubblewrap and Xvfb. Managed sessions also need Gateway Bash permission. <a className="font-semibold text-sky-800 underline underline-offset-4" href={`${nativeDesktop.readme}#project-tools`}>Check prerequisites and limits</a>.</p>
            </div>
            <Screenshot src="/flatcoworker/computer-use.webp" caption="Enable computer use on Linux" alt="The Chat settings show computer use turned off and explain that each action on the temporary display asks first." width={2160} height={1520} />
          </div>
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
