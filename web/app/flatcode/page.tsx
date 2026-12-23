import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  Download,
  Files,
  GitCompare,
  Layers,
  Plug,
  Server,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import { AppHero, AppScreenshot, ProductArt } from "@/components/AppPreview";
import { Section } from "@/components/Section";
import { VsixDownloads } from "@/components/VsixDownloads";
import { GITHUB_URL, SITE_VERSION } from "@/lib/site";
import { extension as flatcode, fileSize, hasCurrentLinuxVsix, pycharm } from "@/lib/downloads";

const SOURCE = `${GITHUB_URL}/tree/${flatcode.release}/flatcode`;
const docs = `${GITHUB_URL}/blob/${flatcode.release}/flatcode`;
const title = `FlatCode for VS Code · ${flatcode.version} on Linux x64`;
const description = "Choose a VSIX for your system. Review edits, run tests and reuse project notes. Connect your own provider or FlatClaw Gateway.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "https://flatclaw.org/flatcode/" },
  openGraph: { title, description, url: "/flatcode/", siteName: "FlatClaw", type: "website" },
  twitter: { card: "summary_large_image", title, description },
};

const DOES = [
  {
    icon: Files,
    title: "Works in your project",
    body: "With a tool-capable model, search files, propose edits and run commands and tests. FlatCode reads the AGENTS.md and CLAUDE.md instructions in your project.",
  },
  {
    icon: GitCompare,
    title: "Shows every change",
    body: "Compare edits for one file or the whole branch and undo changes. Reasoning displays depend on your model and provider.",
  },
  {
    icon: ShieldCheck,
    title: "Controls local permissions",
    body: "Use Review first for local edit and command prompts, or adjust individual rules. High autonomy can work inside your project without asking. It cannot grant access to team files or approve a managed service change.",
  },
  {
    icon: Server,
    title: "Runs on the model you choose",
    body: "Connect a provider with your own key, or any server with an OpenAI-compatible address: SGLang or vLLM on your own hardware, or a model on your laptop.",
  },
  {
    icon: Layers,
    title: "Several jobs at once",
    body: "The Agent Manager runs agents side by side, each in its own working copy of the repository, and brings the results together when you are ready.",
  },
  {
    icon: Plug,
    title: "Reaches your systems",
    body: "With your own provider, add MCP servers, commands, agents and skills. With Gateway, use Manage connections to authorize the accounts your administrator has enabled.",
  },
];

const STEPS = [
  {
    title: "Install the file",
    body: (
      <>
        Compare the file’s SHA-256 checksum first. In VS Code, open <b>Extensions → … → Install from VSIX…</b> and pick the verified file. Reload if prompted.
      </>
    ),
  },
  {
    title: "Choose a model",
    body: (
      <>
        Open FlatCode in the sidebar. Choose <b>Use my own provider</b> for direct access or{" "}
        <a href="#flatclaw" className="font-semibold text-sky-800 underline">connect to FlatClaw</a> with a Portal device key.
      </>
    ),
  },
  {
    title: "Ask for something",
    body: (
      <>
        Pick the model under the message field and write what you need, for example: <i>The test for one item fails. Find
        out why and fix it.</i>
      </>
    ),
  },
];

const DATA = [
  "Your messages, file contents and command results can go to the model you choose. With your own provider, FlatCode connects to it directly. With managed access, requests go through your company’s Portal to the configured model.",
  "FlatCode does not require a Kilo account. A managed Portal records model usage and audit events. External providers can retain data according to their own policies.",
  "Web pages the agent opens are fetched by your own computer. When your provider cannot be reached, FlatCode opens example.com or cloudflare.com to find out whether you are online.",
  "Your sessions stay on your computer. FlatCode stores your own provider keys in your home folder and your FlatClaw device key in VS Code’s secret storage. Company provider keys and connection credentials stay on the server.",
];

const PLACES: Array<[string, string]> = [
  ["VS Code sessions", "sessions.db in VS Code's storage for the extension, globalStorage/flatclaw.flatcode/"],
  ["PyCharm sessions", "~/.local/share/flatcode/pycharm.db"],
  ["Settings, commands, agents and skills for every project", "~/.config/flatcode/"],
  ["Settings and instructions of one project", "kilo.json or .kilo/, AGENTS.md and CLAUDE.md in the project"],
  ["Keys for providers you connect yourself", "~/.local/share/flatcode/auth.json"],
  ["Project memory (private default, when enabled)", "~/.local/share/flatcode/memory/"],
  ["Logs", "~/.local/share/flatcode/log/"],
];

export default function FlatCodePage() {
  return (
    <>
      <AppHero
        eyebrow={`FlatCode ${flatcode.version} · Linux x64 preview`}
        title={<>FlatCode for VS&nbsp;Code.</>}
        lede="Ask about your project, review edits and run tests. Keep project notes for the next chat or index code for local search. Use your own provider or FlatClaw Gateway."
        screen="work"
      >
        <div className="mt-8 flex flex-wrap gap-3 text-sm sm:text-base">
          <a
            href="#download"
            className="inline-flex items-center gap-2 rounded-md bg-[hsl(var(--brand-accent))] px-4 sm:px-5 py-2.5 font-semibold hover:brightness-110 transition"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            Choose a VSIX
          </a>
          <a
            href="#flatclaw"
            className="inline-flex items-center rounded-md ring-1 ring-white/30 px-4 sm:px-5 py-2.5 font-medium hover:bg-white/10 transition"
          >
            Gateway setup
          </a>
          <a href="#indexing" className="inline-flex items-center rounded-md ring-1 ring-white/30 px-4 sm:px-5 py-2.5 font-medium hover:bg-white/10 transition">Local search</a>
          <a href="#memory" className="inline-flex items-center py-2.5 hover:underline">Project memory</a>
          <a href="#pycharm" className="inline-flex items-center py-2.5 hover:underline">PyCharm preview</a>
          <a href={SOURCE} target="_blank" rel="noreferrer" className="inline-flex items-center sm:px-3 py-2.5 hover:underline">
            View VSIX source
          </a>
        </div>
      </AppHero>

      <Section
        id="download"
        eyebrow={`Download · ${flatcode.release}`}
        title="Install the VS Code extension"
        lede={
          <>
            Linux x64 preview {flatcode.version}, released {flatcode.released}. Requires VS Code {flatcode.vscode} or newer.
            Choose the operating system and processor where the extension runs. No FlatClaw server is required when using your own provider.
          </>
        }
      >
        <VsixDownloads />
        <p className="mt-6 text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))] max-w-3xl">
          <a className="text-[hsl(var(--brand-accent-deep))] underline" href={flatcode.notes} target="_blank" rel="noreferrer">
            VSIX release notes for {flatcode.release} on GitHub
          </a>
        </p>

        <ol id="install" className="mt-12 scroll-mt-24 grid gap-6 md:grid-cols-3">
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <div className="w-9 h-9 rounded-full bg-[hsl(var(--brand-primary))] text-white flex items-center justify-center text-sm font-bold">
                {i + 1}
              </div>
              <h3 className="mt-3 font-semibold">{s.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))]">{s.body}</p>
            </li>
          ))}
        </ol>
        <figure className="mt-10">
          <AppScreenshot screen="providers" />
          <figcaption className="mt-3 text-sm text-slate-600">In VS Code, choose FlatClaw for managed access. Use a custom provider to connect directly to an OpenAI-compatible endpoint.</figcaption>
        </figure>
        <section id="pycharm" className="mt-12 scroll-mt-24 rounded-xl bg-[hsl(var(--fc-bg-surface))] p-6 shadow-sm ring-1 ring-[hsl(var(--fc-bg-tertiary))] sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-5">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-[hsl(var(--brand-accent-deep))]">Mac · Apple silicon (M1 or newer)</p>
              <h2 className="mt-2 text-2xl font-bold tracking-tight">FlatCode for PyCharm</h2>
              <p className="mt-2 text-sm text-[hsl(var(--fc-fg-secondary))]">Plugin {pycharm.version} · FlatCode engine {pycharm.engine} · PyCharm {pycharm.requires} or newer</p>
            </div>
            <a href={pycharm.url} className="inline-flex items-center gap-2 rounded-md bg-[hsl(var(--brand-accent-deep))] px-4 py-3 text-sm font-semibold text-white hover:brightness-110">
              <Download className="h-4 w-4" aria-hidden="true" /> Download PyCharm ZIP · {fileSize(pycharm.bytes)}
            </a>
          </div>
          <p className="mt-5 max-w-3xl leading-relaxed">This separate preview uses your own provider, not Gateway. Attach selected code and review actions in the FlatCode tool window. PyCharm saves chats on your Mac.</p>
          <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm leading-relaxed">
            <li>Keep the ZIP intact. In PyCharm, open <b>Settings → Plugins</b>.</li>
            <li>Click the gear, choose <b>Install Plugin from Disk…</b> and select the ZIP. Restart if prompted.</li>
            <li>Open a trusted project, then <b>View → Tool Windows → FlatCode</b>. Click <b>Connect</b> to sign in with ChatGPT or enter a provider API key, then select a model.</li>
          </ol>
          <p className="mt-4 text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
            Direct download only, not on JetBrains Marketplace. The preview is not notarized. If macOS blocks it, keep your security settings in place.{" "}
            <a href={`${pycharm.url}.sha256`} className="text-[hsl(var(--brand-accent-deep))] underline">SHA-256 checksum</a>
          </p>
          <details className="mt-2 text-sm text-[hsl(var(--fc-fg-secondary))]">
            <summary className="cursor-pointer">Verify the ZIP on your Mac</summary>
            <p className="my-2">Run <code className="break-all">shasum -a 256 ~/Downloads/{pycharm.file}</code> in Terminal. The result should start with:</p>
            <code className="break-all">{pycharm.sha256}</code>
          </details>
        </section>
      </Section>

      <Section
        id="flatclaw"
        eyebrow="VS Code · Managed access preview"
        title="Connect to FlatClaw Gateway"
        lede={
          <>
            In your company’s Portal, open <strong>Your apps and teams</strong>. Connect the accounts you need, then select <strong>Device keys → New key</strong>. Name this installation and choose <strong>Create key</strong>.
          </>
        }
        variant="dark"
      >
        <p className="border-l-2 border-[hsl(var(--brand-accent))] pl-4 text-sm leading-relaxed text-white/90">
          In FlatCode choose <strong>Connect to FlatClaw</strong>. Use the Portal address shown in the dialog and paste the key in <strong>Device key</strong>, never in chat. Choose <strong>Connect</strong>. Already using another provider? Select FlatClaw in the provider list.{" "}
          <Link href="/gateway/#setup" className="font-semibold text-sky-200 underline underline-offset-4">Device sign-in guide</Link>
        </p>
        <div className="mt-8 grid items-center gap-8 lg:grid-cols-[2fr_3fr] lg:gap-12">
          <div className="space-y-6">
            {[
              {
                Icon: SlidersHorizontal,
                title: "Switch models without starting over",
                body: "Choose another assigned model in the current conversation. The next turn can send prior messages, file contents and tool results to the new provider. Reasoning levels depend on the model and can be locked by your administrator.",
              },
              {
                Icon: Server,
                title: "Choose Personal or a FlatCrate",
                body: "Personal does not inherit team tools. In a FlatCrate you can read shared files, but uploads require write access. To change teams, finish active work, choose Switch FlatClaw workspace and reload the window. This does not isolate your local project directory.",
              },
              {
                Icon: Plug,
                title: "Connect Marketplace services",
                body: "Manage connections opens the Portal. Choose a workspace and connect your account. Team writes need an admin’s grant and can run immediately. Team tool reviews are off by default. If the Gateway holds a request, decide it in Portal Approvals, not at a local prompt.",
              },
            ].map(({ Icon, title, body }) => (
              <div key={title} className="flex gap-3">
                <Icon className="mt-0.5 w-5 h-5 shrink-0 text-[hsl(var(--brand-accent))]" aria-hidden="true" />
                <div>
                  <h3 className="font-semibold">{title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-white/80">{body}</p>
                </div>
              </div>
            ))}
          </div>
          <ProductArt screen="gateway" />
        </div>
        <p className="mt-8 text-sm leading-relaxed text-white/80">
          <Link href="/gateway/#services" className="text-sky-200 underline underline-offset-4">See Marketplace setup and approvals</Link> or read the FlatClaw {SITE_VERSION}{" "}
          <a className="text-white underline underline-offset-4" href={`${GITHUB_URL}/blob/${SITE_VERSION}/flatcode/ARCHITECTURE.md`} target="_blank" rel="noreferrer">
            architecture
          </a>{" "}
          and the{" "}
          <a className="text-white underline underline-offset-4" href={`${GITHUB_URL}/blob/${SITE_VERSION}/flatcode/CONTRACT.md`} target="_blank" rel="noreferrer">
            API contract
          </a>.
        </p>
        <Link href="/flatcoworker" className="mt-6 flex items-center justify-between gap-5 rounded-xl bg-white/5 ring-1 ring-white/15 p-5 hover:bg-white/10 transition">
          <span>
            <span className="block font-semibold">Working with bid sheets instead of code? Explore FlatCoworker.</span>
            <span className="mt-1 block text-sm leading-relaxed text-white/80">
              Build the native desktop app from source. It uses the same Gateway without VS Code.
            </span>
          </span>
          <ArrowRight className="h-5 w-5 shrink-0" aria-hidden="true" />
        </Link>
      </Section>

      <Section id="follow-ups" eyebrow="VS Code · Optional" title="Follow up on unfinished work"
        lede="Open FlatCode Settings → Models → Session model timer and select an open chat. You can schedule a model switch, watch unfinished to-dos, or use both.">
        <div className="grid gap-8 leading-relaxed text-slate-700 md:grid-cols-2 lg:gap-12">
          <div>
            <h3 className="mb-2 text-xl font-semibold">Continue unfinished to-dos (Linux x64 preview)</h3>
            <p>Enable this option for a connected model with tools. No timer is required. After a normal reply leaves checklist items open, FlatCode can send up to three reminders in an hour. It stops if a reminder doesn’t reduce the open count. Uncheck the option or use <strong>Stop</strong> to cancel.</p>
          </div>
          <div>
            <h3 className="mb-2 text-xl font-semibold">Switch the model for the next turn</h3>
            <p>Choose a connected model and a delay or local time. The timer won’t interrupt a request. <strong>Continue a running task</strong> can queue one follow-up if the chat is busy. It won’t start work in an idle chat. Closing or reloading the window cancels timers.</p>
          </div>
        </div>
        <p className="mt-6 max-w-3xl border-l-2 border-sky-700 pl-4 text-sm leading-relaxed">Follow-ups can send chat context to the selected provider, use credits and run tools under existing permissions. They don’t approve actions. Neither automatic continuation option applies to the optional local Claude Code integration.</p>
      </Section>

      <Section id="memory" variant="soft" eyebrow={hasCurrentLinuxVsix ? `FlatCode ${flatcode.version} · Linux x64 preview` : `FlatCode source · ${SITE_VERSION}`} title="Choose where project memory lives"
        lede={<>Memory starts off for each project. Open <strong>Settings → Context → Project memory</strong>, check the project name and confirm the location. In a window with several folders, the first one is the chat project.</>}>
        <div className="grid gap-8 leading-relaxed text-slate-700 md:grid-cols-2 lg:gap-12">
          <div>
            <h3 className="mb-2 text-xl font-semibold">Keep notes between chats</h3>
            <p>Use <code>/memory on</code> for private storage. Try <code>/memory remember Run tests with npm test</code>, then check <code>/memory show</code> in a new chat. Turn memory off with <code>/memory off</code> without deleting notes.</p>
          </div>
          <div>
            <h3 className="mb-2 text-xl font-semibold">Use your own notes</h3>
            <p>Choose a Markdown or text file, a folder of notes or <strong>Keep in this project</strong> for <code className="wrap-anywhere">.flatcode/memory</code>. Returning to the default leaves those files in place. Session summaries stay in private storage.</p>
          </div>
        </div>
        <p className="mt-6 max-w-3xl border-l-2 border-sky-700 pl-4 text-sm leading-relaxed">Only use trusted notes without secrets. Notes can reach the model, and files in your project may be committed to Git. Memory is separate from indexing. <a className="font-semibold text-sky-800 underline underline-offset-4" href={`${GITHUB_URL}/blob/${SITE_VERSION}/flatcode/README.md#start`}>Read the memory guide</a>.</p>
      </Section>

      <Section id="indexing" eyebrow="VS Code · Optional" title="Search your project by meaning"
        lede="Indexing is off until you enable it for the project. You can use local code search without a Kilo account. The service that turns code into a searchable index is separate from your chat model.">
        <div className="grid items-center gap-8 lg:grid-cols-[1fr_1.4fr] lg:gap-12">
          <div className="text-slate-700">
            <ol className="list-decimal space-y-3 pl-5 leading-relaxed">
              <li>Start <a className="font-semibold text-sky-800 underline" href="https://ollama.com/">Ollama</a> on the machine running the extension and run <code className="wrap-anywhere text-sm">ollama pull nomic-embed-text</code>.</li>
              <li>Open <strong>FlatCode Settings → Indexing</strong>. Confirm the project, choose <strong>Ollama (local)</strong> and <strong>LanceDB</strong>, then turn on <strong>Enable indexing</strong>.</li>
              <li>Wait for <strong>IDX Complete</strong>. Try asking, “Where do we validate a new order?” The first run may download the database library.</li>
            </ol>
            <p className="mt-6 border-l-2 border-sky-700 pl-4 text-sm leading-relaxed">A remote embedding provider receives code fragments and search queries. Even with a local index, search results can become context for the selected chat model.</p>
          </div>
          <AppScreenshot screen="indexing" />
        </div>
      </Section>

      <Section
        id="does"
        eyebrow="VS Code features"
        title="What FlatCode inherits from Kilo Code"
        lede="Each FlatCode build starts from a specific Kilo Code release. We keep the editor panel and agent engine, leave out Kilo’s account and cloud services, and add the FlatClaw provider."
        variant="soft"
      >
        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          {DOES.map((d) => (
            <div key={d.title} className="bg-[hsl(var(--fc-bg-surface))] rounded-xl ring-1 ring-[hsl(var(--fc-bg-tertiary))] p-6">
              <d.icon className="w-6 h-6 text-[hsl(var(--brand-accent-deep))]" aria-hidden="true" />
              <h3 className="mt-3 font-semibold">{d.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))]">{d.body}</p>
            </div>
          ))}
        </div>
        <figure className="mt-10">
          <AppScreenshot screen="work" />
          <figcaption className="mt-4 text-sm text-[hsl(var(--fc-fg-secondary))]">
            The loop skipped the first item. FlatCode shows the fix alongside the five passing tests.
          </figcaption>
        </figure>
        <div className="mt-8 grid gap-6 lg:grid-cols-2">
          <figure>
            <AppScreenshot screen="asks" />
            <figcaption className="mt-3 text-sm text-[hsl(var(--fc-fg-secondary))]">
              Review first: the agent shows the change it wants to make, and waits.
            </figcaption>
          </figure>
          <figure>
            <AppScreenshot screen="agents" />
            <figcaption className="mt-3 text-sm text-[hsl(var(--fc-fg-secondary))]">
              The Agent Manager: three jobs in three working copies, each with the lines it has changed.
            </figcaption>
          </figure>
        </div>
      </Section>

      <Section id="data" eyebrow="Privacy" title="What data goes where">
        <ul className="space-y-3 max-w-3xl">
          {DATA.map((d) => (
            <li key={d} className="flex gap-3 text-[15px] leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
              <span className="text-[hsl(var(--brand-accent))] mt-0.5" aria-hidden="true">▸</span>
              <span>{d}</span>
            </li>
          ))}
        </ul>
        <h3 className="mt-10 font-semibold">Where FlatCode keeps things on your computer</h3>
        <div className="mt-4 overflow-x-auto rounded-xl ring-1 ring-[hsl(var(--fc-bg-tertiary))] bg-[hsl(var(--fc-bg-surface))]">
          <table className="w-full text-sm">
            <tbody className="divide-y divide-[hsl(var(--fc-bg-tertiary))]">
              {PLACES.map(([what, where]) => (
                <tr key={what}>
                  <td className="py-2.5 px-4 align-top font-medium">{what}</td>
                  <td className="py-2.5 px-4 text-[hsl(var(--fc-fg-secondary))] font-mono text-xs leading-relaxed wrap-anywhere">{where}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-sm text-[hsl(var(--fc-fg-secondary))]">
          <a className="text-[hsl(var(--brand-accent-deep))] underline" href={`${docs}/layer/WHERE.md`} target="_blank" rel="noreferrer">
            The whole list, for all three systems
          </a>
        </p>
      </Section>

      <Section id="questions" eyebrow="Questions" title="Common questions" variant="soft">
        <dl className="grid gap-x-10 gap-y-8 md:grid-cols-2">
          {[
            ["How do I get a new version?", "Download it here and install it the same way. Your sessions and settings stay as they are. A package installed from a file does not update itself."],
            ["Can I use it beside Kilo Code?", "Yes. Each has its own icon, sessions, settings and keys. They share only the files of a project, so a project set up for one works in the other."],
            ["Can I use project memory without indexing?", "Yes. Use /memory on for the private store and /memory status to check the active project. Memory does not require a code index or an embedding provider."],
            ["How do I manage long conversations?", "Use /compact to summarize older turns. In Settings → Context, set Auto Compaction Limit to a percentage to summarize earlier. A blank setting uses the model’s safety limit, not the example value."],
            ["How do I add an MCP server?", "With your own provider, open Agent Behaviour, then MCP Servers in FlatCode settings. For Gateway, use Manage connections to authorize your own accounts in the Portal. Administrators set access to each service per member in each FlatCrate."],
            ["Which editors does it work in?", `Use the VSIX for Visual Studio Code or the ZIP for PyCharm ${pycharm.requires} or newer on an Apple silicon Mac. Agent Manager and managed access are not part of the PyCharm preview.`],
            ["How do I remove it?", "In PyCharm, open Settings → Plugins → Installed and uninstall FlatCode. In VS Code, use the Extensions view or run code --uninstall-extension flatclaw.flatcode."],
          ].map(([q, a]) => (
            <div key={q}>
              <dt className="font-semibold">{q}</dt>
              <dd className="mt-1.5 text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))]">{a}</dd>
            </div>
          ))}
          <div>
            <dt className="font-semibold">Where do I report a problem?</dt>
            <dd className="mt-1.5 text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
              On{" "}
              <a className="text-[hsl(var(--brand-accent-deep))] underline" href={`${GITHUB_URL}/issues`} target="_blank" rel="noreferrer">
                GitHub
              </a>
              , with your system and the version of FlatCode.
            </dd>
          </div>
        </dl>
        <p className="mt-10 text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))] max-w-3xl">
          FlatCode is built from{" "}
          <a className="text-[hsl(var(--brand-accent-deep))] underline" href="https://github.com/Kilo-Org/kilocode" target="_blank" rel="noreferrer">
            Kilo Code
          </a>{" "}
          (MIT), which is built from{" "}
          <a className="text-[hsl(var(--brand-accent-deep))] underline" href="https://github.com/anomalyco/opencode" target="_blank" rel="noreferrer">
            opencode
          </a>{" "}
          (MIT). It is made by the FlatClaw project and is not made or supported by either of them. Our own part is under the
          Apache License 2.0.
        </p>
      </Section>
    </>
  );
}
