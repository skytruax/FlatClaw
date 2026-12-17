import type { Metadata } from "next";
import Link from "next/link";
import {
  AppWindow,
  ArrowRight,
  Download,
  Files,
  GitCompare,
  Laptop,
  Layers,
  Plug,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Terminal,
} from "lucide-react";
import { AppHero, AppScreenshot, ProductArt } from "@/components/AppPreview";
import { Section } from "@/components/Section";
import { GITHUB_URL } from "@/lib/site";
import { extension as flatcode, fileSize, pycharm } from "@/lib/downloads";

const SOURCE = `${GITHUB_URL}/tree/main/flatcode`;

export const metadata: Metadata = {
  title: "FlatCode for VS Code and PyCharm",
  description:
    "Download FlatCode for VS Code or the PyCharm plugin for Apple silicon Macs. Connect your own model provider and review edits in your project.",
  alternates: { canonical: "https://flatclaw.org/flatcode/" },
  openGraph: { title: "FlatCode for VS Code and PyCharm", url: "/flatcode/", siteName: "FlatClaw", type: "website",
    description: "Review changes and run tests with a coding agent built on Kilo Code." },
  twitter: { card: "summary_large_image", title: "FlatCode for VS Code and PyCharm" },
};

const SYSTEMS = [
  { id: "windows", name: "Windows", icon: AppWindow, hint: "Settings, System, About shows the type of your processor." },
  { id: "macos", name: "macOS", icon: Laptop, hint: "There is no package for Macs with Intel chips yet." },
  { id: "linux", name: "Linux", icon: Terminal, hint: "uname -m in a terminal shows the type: x86_64 or aarch64 (ARM)." },
] as const;

const DOES = [
  {
    icon: Files,
    title: "Works in your project",
    body: "It searches and reads your files, edits them, and runs your commands and tests until the job is done. It follows the AGENTS.md and CLAUDE.md files your projects already have.",
  },
  {
    icon: GitCompare,
    title: "Shows every change",
    body: "Each edit appears as a comparison, for one file or the whole branch, and can be taken back. You see the model's reasoning while it works.",
  },
  {
    icon: ShieldCheck,
    title: "Asks as often as you want",
    body: "Review first asks before every edit and every command. High autonomy works inside the project without asking. Rules for single commands and files refine either one.",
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
    body: "Add MCP servers for the tools your team works with, and commands, agents and skills of your own.",
  },
];

const STEPS = [
  {
    title: "Install the file",
    body: (
      <>
        In VS Code, open the Extensions view, choose <b>Install from VSIX…</b> in its menu (the three dots) and pick the
        file you downloaded. A double click on the file itself does not work.
      </>
    ),
  },
  {
    title: "Choose a model",
    body: (
      <>
        Open FlatCode from the bar at the left and press <b>Use my own provider</b>. Connect a provider with your key. For
        a server of your own, choose <b>Custom provider</b> and enter its address.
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
  "FlatCode has no account or cloud of its own. It does not report usage to its makers.",
  "Web pages the agent opens are fetched by your own computer. When your provider cannot be reached, FlatCode opens example.com or cloudflare.com to find out whether you are online.",
  "Your sessions stay on your computer. FlatCode stores your own provider keys in your home folder and your FlatClaw device key in VS Code’s secret storage. Company provider keys and connection credentials stay on the server.",
];

const PLACES: Array<[string, string]> = [
  ["VS Code sessions", "sessions.db in VS Code's storage for the extension, globalStorage/flatclaw.flatcode/"],
  ["PyCharm sessions", "~/.local/share/flatcode/pycharm.db"],
  ["Settings, commands, agents and skills for every project", "~/.config/flatcode/"],
  ["Settings and instructions of one project", "kilo.json or .kilo/, AGENTS.md and CLAUDE.md in the project"],
  ["Keys for providers you connect yourself", "~/.local/share/flatcode/auth.json"],
  ["Memory, when it is switched on for a project", "~/.local/share/flatcode/memory/"],
  ["Logs", "~/.local/share/flatcode/log/"],
];

export default function FlatCodePage() {
  return (
    <>
      <AppHero
        eyebrow={`FlatCode ${flatcode.version} · Preview · Open source`}
        title={<>FlatCode for VS&nbsp;Code and PyCharm.</>}
        lede="Ask about your project, review edits and run tests with your own model provider. FlatCode builds on Kilo Code. The VS Code extension also includes Agent Manager and a preview of managed access through FlatClaw."
        screen="work"
      >
        <div className="mt-8 flex flex-wrap gap-3 text-sm sm:text-base">
          <a
            href="#download"
            className="inline-flex items-center gap-2 rounded-md bg-[hsl(var(--brand-accent))] px-4 sm:px-5 py-2.5 font-semibold hover:brightness-110 transition"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            VS Code · VSIX {flatcode.version}
          </a>
          <a href="#pycharm" className="inline-flex items-center gap-2 rounded-md ring-1 ring-white/30 px-4 sm:px-5 py-2.5 font-medium hover:bg-white/10 transition">
            <Download className="w-4 h-4" aria-hidden="true" />
            PyCharm · Mac
          </a>
          <a
            href="#flatclaw"
            className="inline-flex items-center rounded-md ring-1 ring-white/30 px-4 sm:px-5 py-2.5 font-medium hover:bg-white/10 transition"
          >
            Managed access
          </a>
          <a href={SOURCE} target="_blank" rel="noreferrer" className="inline-flex items-center sm:px-3 py-2.5 hover:underline">
            View the source
          </a>
        </div>
      </AppHero>

      <Section
        id="download"
        eyebrow="Download · Standalone preview"
        title="FlatCode for VS Code"
        lede={
          <>
            Version {flatcode.version}, released {flatcode.released}, for VS Code {flatcode.vscode} or newer. Connect
            with your own provider key or use an OpenAI-compatible server on your hardware. No FlatClaw server is required.
          </>
        }
      >
        <div className="grid gap-5 md:grid-cols-3">
          {SYSTEMS.map((s) => (
            <div
              key={s.id}
              className="flex flex-col bg-[hsl(var(--fc-bg-surface))] rounded-xl ring-1 ring-[hsl(var(--fc-bg-tertiary))] p-6 shadow-sm"
            >
              <div className="flex items-center gap-3">
                <s.icon className="w-6 h-6 text-[hsl(var(--brand-accent-deep))]" aria-hidden="true" />
                <h3 className="text-lg font-semibold">{s.name}</h3>
              </div>
              <ul className="mt-4 space-y-2.5">
                {flatcode.files
                  .filter((f) => f.system === s.id)
                  .map((f) => (
                    <li key={f.file}>
                      <a
                        href={`${flatcode.assets}/${f.file}`}
                        aria-label={`Download FlatCode ${flatcode.version} VSIX for ${s.name}, ${f.label}, ${fileSize(f.bytes)}`}
                        className={
                          "flex items-center justify-between gap-3 rounded-md px-4 py-2.5 text-sm transition " +
                          (f.main
                            ? "bg-[hsl(var(--brand-accent-deep))] text-white font-semibold hover:brightness-110"
                            : "ring-1 ring-[hsl(var(--fc-bg-tertiary))] font-medium hover:ring-[hsl(var(--brand-accent))]")
                        }
                      >
                        <span className="inline-flex items-center gap-2">
                          <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                          {f.label}
                        </span>
                        <span className={"font-normal tabular-nums whitespace-nowrap " + (f.main ? "text-white/85" : "text-[hsl(var(--fc-fg-secondary))]")}>
                          {fileSize(f.bytes)}
                        </span>
                      </a>
                    </li>
                  ))}
              </ul>
              <p className="mt-4 text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))]">{s.hint}</p>
            </div>
          ))}
        </div>
        <p className="mt-6 text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))] max-w-3xl">
          The files are attached to{" "}
          <a className="text-[hsl(var(--brand-accent-deep))] underline" href={flatcode.notes} target="_blank" rel="noreferrer">
            release {flatcode.release} on GitHub
          </a>
          , with their{" "}
          <a className="text-[hsl(var(--brand-accent-deep))] underline" href={`${flatcode.assets}/SHA256SUMS`}>
            SHA-256 checksums
          </a>
          . All of them are built from source with the scripts in the{" "}
          <a className="text-[hsl(var(--brand-accent-deep))] underline" href={SOURCE} target="_blank" rel="noreferrer">
            repository
          </a>
          .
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
          <p className="mt-5 max-w-3xl leading-relaxed">Chat about a project, attach selected code and review actions in the FlatCode tool window. This preview uses your own provider and keeps PyCharm chats on your Mac.</p>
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
        <div className="mt-10">
          <AppScreenshot screen="providers" />
        </div>
      </Section>

      <Section
        id="flatclaw"
        eyebrow="VS Code · Managed access · Development preview"
        title="Choose FlatClaw once for models and tools"
        lede={
          <>
            Select <strong>FlatClaw</strong> as your provider. Enter your company’s Portal address and the device key
            your administrator gives you. That one connection gives you both a model gateway and an MCP gateway.
          </>
        }
        variant="dark"
      >
        <p className="border-l-2 border-[hsl(var(--brand-accent))] pl-4 text-sm leading-relaxed text-white/90">
          <strong>A newer Portal is required.</strong> The public server does not yet include the managed API.{" "}
          <Link href="/gateway/" className="font-semibold text-sky-200 underline underline-offset-4">Tour the Gateway and try its policy simulator.</Link>
        </p>
        <div className="mt-8 grid items-center gap-8 lg:grid-cols-[2fr_3fr] lg:gap-12">
          <div className="space-y-6">
            {[
              {
                Icon: SlidersHorizontal,
                title: "Your administrator sets access",
                body: "In the Portal, your administrator configures credentials and chooses which models, connections and tools each person can use. Provider keys and service credentials stay on the server.",
              },
              {
                Icon: Server,
                title: "Model requests go straight to inference",
                body: "The Portal checks your access and forwards requests directly to SGLang or another configured Chat Completions endpoint. They do not go through OpenClaw chat.",
              },
              {
                Icon: Plug,
                title: "Your agent’s connections work here, too",
                body: "The Model Context Protocol (MCP) gateway reuses the connections your FlatClaw agent already has. For example, you can read an allowed Jira issue in VS Code without setting up Jira again. Actions that need approval wait in the Portal.",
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
          Read the{" "}
          <a className="text-white underline underline-offset-4" href={`${GITHUB_URL}/blob/main/flatcode/ARCHITECTURE.md`} target="_blank" rel="noreferrer">
            architecture
          </a>{" "}
          and the{" "}
          <a className="text-white underline underline-offset-4" href={`${GITHUB_URL}/blob/main/flatcode/CONTRACT.md`} target="_blank" rel="noreferrer">
            API contract
          </a>.
        </p>
        <Link href="/flatcoworker" className="mt-6 flex items-center justify-between gap-5 rounded-xl bg-white/5 ring-1 ring-white/15 p-5 hover:bg-white/10 transition">
          <span>
            <span className="block font-semibold">Working with bid sheets instead of code? Preview FlatCoworker.</span>
            <span className="mt-1 block text-sm leading-relaxed text-white/80">
              Our separate desktop app in development uses the same gateway for shared workspaces, files and tools. No VS Code required.
            </span>
          </span>
          <ArrowRight className="h-5 w-5 shrink-0" aria-hidden="true" />
        </Link>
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
          <a className="text-[hsl(var(--brand-accent-deep))] underline" href={`${GITHUB_URL}/blob/main/flatcode/layer/WHERE.md`} target="_blank" rel="noreferrer">
            The whole list, for all three systems
          </a>
        </p>
      </Section>

      <Section id="questions" eyebrow="Questions" title="Common questions" variant="soft">
        <dl className="grid gap-x-10 gap-y-8 md:grid-cols-2">
          {[
            ["How do I get a new version?", "Download it here and install it the same way. Your sessions and settings stay as they are. A package installed from a file does not update itself."],
            ["Can I use it beside Kilo Code?", "Yes. Each has its own icon, sessions, settings and keys. They share only the files of a project, so a project set up for one works in the other."],
            ["How do I turn on project memory?", "Memory starts off for each project. Use /memory on, then /memory remember followed by a project fact. Check /memory show in a new chat. Notes stay on this machine and can be included in requests to your model."],
            ["How do I add an MCP server?", "With your own provider, open Agent Behaviour, then MCP Servers in FlatCode settings. With managed access, ask your administrator to enable the connection in the Portal."],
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
