import type { Metadata } from "next";
import Image from "next/image";
import {
  AppWindow,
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
import { Section } from "@/components/Section";
import { GITHUB_URL } from "@/lib/site";
import flatcode from "@/data/flatcode.json";

const SOURCE = `${GITHUB_URL}/tree/main/flatcode`;
const ASSETS = `${GITHUB_URL}/releases/download/${flatcode.release}`;

export const metadata: Metadata = {
  title: "FlatCode, the coding agent for VS Code",
  description:
    "FlatCode is the coding agent of FlatClaw for VS Code. It reads and changes the files of your project, runs commands and shows every step, with a model on your own hardware or any provider you have a key for. Open source. Downloads for Windows, macOS and Linux.",
  alternates: { canonical: "https://flatclaw.org/flatcode/" },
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
  "Your messages, the files and command results the agent reads, and its answers go to the provider you chose. With a model on your own hardware, they stay there.",
  "FlatCode has no account and no usage reporting. It sends nothing to its makers.",
  "Web pages the agent opens are fetched by your own computer. When your provider cannot be reached, FlatCode opens example.com or cloudflare.com to find out whether you are online.",
  "Your sessions stay on your computer. Provider keys are in a file in your home folder that only your user account can read, and the key of a FlatClaw server is in the secret storage of VS Code.",
];

const PLACES: Array<[string, string]> = [
  ["Sessions of all projects", "sessions.db in VS Code's storage for the extension, globalStorage/flatclaw.flatcode/"],
  ["Settings, commands, agents and skills for every project", "~/.config/flatcode/"],
  ["Settings and instructions of one project", "kilo.json or .kilo/, AGENTS.md and CLAUDE.md in the project"],
  ["Keys of model providers", "~/.local/share/flatcode/auth.json"],
  ["Memory, when it is switched on for a project", "~/.local/share/flatcode/memory/"],
  ["Logs", "~/.local/share/flatcode/log/"],
];

const size = (bytes: number) => `${Math.round(bytes / 1048576)} MB`;

export default function FlatCodePage() {
  return (
    <>
      <div className="relative bg-[hsl(var(--brand-primary))] text-[hsl(var(--brand-accent-fg))] overflow-hidden">
        <div
          className="absolute inset-0 opacity-40 pointer-events-none"
          style={{
            background:
              "radial-gradient(ellipse at top right, hsl(var(--brand-accent)/0.55), transparent 60%), radial-gradient(ellipse at bottom left, hsl(var(--brand-accent-deep)/0.45), transparent 55%)",
          }}
        />
        <div className="relative mx-auto max-w-6xl px-5 pt-12 md:pt-20 pb-14 md:pb-20">
          <div className="text-xs font-semibold uppercase tracking-widest text-[hsl(var(--brand-accent))] mb-4">
            FlatCode {flatcode.version} · Preview · Open source
          </div>
          <h1 className="text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight leading-[1.1] max-w-4xl">
            The coding agent of FlatClaw, in VS&nbsp;Code.
          </h1>
          <p className="mt-5 text-base md:text-lg max-w-3xl leading-relaxed text-[hsl(var(--brand-accent-fg))/0.9]">
            FlatCode reads and changes the files of your project, runs commands, and shows you every step. It works with
            the model you choose: one on your own hardware, or any provider you have a key for. It has no account and no
            cloud of its own.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <a
              href="#download"
              className="inline-flex items-center gap-2 rounded-md bg-[hsl(var(--brand-accent))] text-[hsl(var(--brand-accent-fg))] px-5 py-2.5 font-semibold hover:brightness-110 transition"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              Download
            </a>
            <a
              href={SOURCE}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 rounded-md ring-1 ring-[hsl(var(--brand-accent-fg))/0.3] px-5 py-2.5 font-medium hover:bg-[hsl(var(--brand-accent-fg))/0.08] transition"
            >
              View the source
            </a>
          </div>
          <Shot
            file="work"
            alt="FlatCode in VS Code. At the left, the agent explains what it did and shows the passing tests. At the right, the changed files as a comparison."
            priority
            className="mt-10 md:mt-12 ring-[hsl(var(--brand-accent))/0.35] shadow-2xl"
          />
        </div>
      </div>

      <Section
        id="download"
        eyebrow="Download"
        title="FlatCode for your system"
        lede={
          <>
            Version {flatcode.version}, released {flatcode.released}, for VS Code {flatcode.vscode} or newer. It is a
            preview: it changes often, and we want to hear what does not work for you.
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
                        href={`${ASSETS}/${f.file}`}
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
                          {size(f.bytes)}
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
          <a className="text-[hsl(var(--brand-accent-deep))] underline" href={`${GITHUB_URL}/releases/tag/${flatcode.release}`} target="_blank" rel="noreferrer">
            release {flatcode.release} on GitHub
          </a>
          , with their{" "}
          <a className="text-[hsl(var(--brand-accent-deep))] underline" href={`${ASSETS}/SHA256SUMS`}>
            SHA-256 checksums
          </a>
          . All of them are built from source with the scripts in the{" "}
          <a className="text-[hsl(var(--brand-accent-deep))] underline" href={SOURCE} target="_blank" rel="noreferrer">
            repository
          </a>
          .
        </p>

        <ol className="mt-12 grid gap-6 md:grid-cols-3">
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
        <Shot
          file="providers"
          alt="The provider settings in FlatCode: FlatClaw, Anthropic, DeepSeek, OpenAI, Google, OpenRouter, Vercel AI Gateway and a custom provider, each with a Connect button."
          className="mt-10"
        />
      </Section>

      <Section id="does" eyebrow="Features" title="What FlatCode does" variant="soft">
        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          {DOES.map((d) => (
            <div key={d.title} className="bg-[hsl(var(--fc-bg-surface))] rounded-xl ring-1 ring-[hsl(var(--fc-bg-tertiary))] p-6">
              <d.icon className="w-6 h-6 text-[hsl(var(--brand-accent-deep))]" aria-hidden="true" />
              <h3 className="mt-3 font-semibold">{d.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))]">{d.body}</p>
            </div>
          ))}
        </div>
        <div className="mt-8 grid gap-6 lg:grid-cols-2">
          <figure>
            <Shot file="asks" width={1600} alt="FlatCode asks before it changes a file. It shows the new lines, with the buttons Allow once and Deny." />
            <figcaption className="mt-3 text-sm text-[hsl(var(--fc-fg-secondary))]">
              Review first: the agent shows the change it wants to make, and waits.
            </figcaption>
          </figure>
          <figure>
            <Shot file="agents" width={1600} alt="The Agent Manager with three jobs, each with the number of lines it has changed, and the result of one of them." />
            <figcaption className="mt-3 text-sm text-[hsl(var(--fc-fg-secondary))]">
              The Agent Manager: three jobs in three working copies, each with the lines it has changed.
            </figcaption>
          </figure>
        </div>
      </Section>

      <Section
        id="flatclaw"
        eyebrow="With FlatClaw, in development"
        title="One place to manage it for a whole team"
        lede="FlatClaw is one of the providers in FlatCode. A person who chooses it will enter the address of their company's server and a key. From then on, an administrator will manage FlatCode for them, in the same pages that manage their FlatClaw agent."
        variant="dark"
      >
        <div className="grid gap-5 md:grid-cols-3">
          {[
            [SlidersHorizontal, "Models, limits and rules", "The administrator will choose the models each person uses, how much, and what the agent has to ask before doing."],
            [Plug, "The company's systems", "The connections of the person's FlatClaw agent will work in FlatCode too. Their credentials stay on the server."],
            [ShieldCheck, "Approvals", "What would be sent, shared or deleted in another system will wait until a person approves it."],
          ].map(([Icon, title, body]) => {
            const I = Icon as typeof Plug;
            return (
              <div key={title as string} className="rounded-xl bg-white/5 ring-1 ring-white/10 p-6">
                <I className="w-6 h-6 text-[hsl(var(--brand-accent))]" aria-hidden="true" />
                <h3 className="mt-3 font-semibold">{title as string}</h3>
                <p className="mt-2 text-sm leading-relaxed text-white/80">{body as string}</p>
              </div>
            );
          })}
        </div>
        <p className="mt-6 text-sm leading-relaxed text-white/80 max-w-3xl">
          The panel side of this is in the preview. The server side comes with one of the next releases of FlatClaw. The{" "}
          <a className="text-[hsl(var(--brand-accent))] underline" href={`${GITHUB_URL}/blob/main/flatcode/ARCHITECTURE.md`} target="_blank" rel="noreferrer">
            architecture
          </a>{" "}
          and the{" "}
          <a className="text-[hsl(var(--brand-accent))] underline" href={`${GITHUB_URL}/blob/main/flatcode/CONTRACT.md`} target="_blank" rel="noreferrer">
            interface between the two
          </a>{" "}
          are public.
        </p>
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
                  <td className="py-2.5 px-4 text-[hsl(var(--fc-fg-secondary))] font-mono text-xs leading-relaxed">{where}</td>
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
            ["How do I add an MCP server?", "In the FlatCode settings under Agent Behaviour, MCP Servers. Or ask FlatCode to add it for you."],
            ["Which editors does it work in?", "FlatCode is made and tested for Visual Studio Code."],
            ["How do I remove it?", "In the Extensions view, or with: code --uninstall-extension flatclaw.flatcode"],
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

/** A picture of FlatCode at work, 16 by 10: public/flatcode/<file>.webp. */
function Shot({ file, alt, width = 2880, priority, className = "" }: { file: string; alt: string; width?: number; priority?: boolean; className?: string }) {
  return (
    <Image
      src={`/flatcode/${file}.webp`}
      alt={alt}
      width={width}
      height={(width * 10) / 16}
      priority={priority}
      sizes="(min-width: 1152px) 1112px, 100vw"
      className={`w-full h-auto rounded-xl ring-1 ring-[hsl(var(--fc-bg-tertiary))] shadow-lg ${className}`}
    />
  );
}
