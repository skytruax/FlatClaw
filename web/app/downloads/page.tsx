import type { Metadata } from "next";
import Link from "next/link";
import { Download } from "lucide-react";
import { desktop, extension, fileSize, pycharm } from "@/lib/downloads";
import { GITHUB_URL } from "@/lib/site";

export const metadata: Metadata = {
  title: "Downloads for desktop, VS Code and PyCharm",
  description: "Download FlatCoworker for macOS or Windows, FlatCode for VS Code, or the PyCharm plugin for Apple silicon Macs.",
  alternates: { canonical: "/downloads/" },
  openGraph: { title: "FlatClaw downloads", url: "/downloads/", type: "website" },
};

const systems: Record<string, string> = { windows: "Windows", macos: "macOS", linux: "Linux" };
const textLink = "text-[hsl(var(--brand-accent-deep))] underline underline-offset-4";

function Packages({ name, release, format }: {
  name: string;
  release: typeof extension | NonNullable<typeof desktop>;
  format: string;
}) {
  return (
    <>
      <ul className="my-5 divide-y divide-slate-200 border-y border-slate-200">
        {release.files.map(({ system, label, file, bytes }) => (
          <li key={file}>
            <a href={`${release.assets}/${file}`} className="group flex items-center justify-between gap-3 py-3 hover:bg-sky-50">
              <span>
                <span className="sr-only">Download {name} {release.version} for </span>
                <strong className="block">{systems[system] ?? system}</strong>
                <span className="text-sm text-slate-600">{label}</span>
              </span>
              <span className="shrink-0 text-right">
                <span className="flex items-center justify-end gap-1.5 text-sm font-semibold text-[hsl(var(--brand-accent-deep))] group-hover:underline">
                  <Download size={16} aria-hidden="true" />{format}
                </span>
                <span className="text-xs tabular-nums text-slate-600">{fileSize(bytes)}</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        <a href={release.notes} className={textLink}>{name} {release.version} release notes</a>
        <a href={`${release.assets}/SHA256SUMS`} className={textLink}><span className="sr-only">{name} </span>SHA-256 checksums</a>
      </div>
    </>
  );
}

export default function DownloadsPage() {
  return (
    <div className="mx-auto max-w-6xl px-5 py-10 md:py-14">
      <h1 className="text-4xl font-bold tracking-tight md:text-5xl">Downloads</h1>
      <p className="mt-3 text-lg text-[hsl(var(--fc-fg-secondary))]">Choose the latest preview for your operating system and processor.</p>
      <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2 font-medium md:hidden">
        <a className={textLink} href="#flatcoworker">Desktop app</a>
        <a className={textLink} href="#flatcode">VS Code extension</a>
        <a className={textLink} href="#pycharm">PyCharm plugin</a>
      </div>
      <div className="mt-8 grid items-start gap-6 md:grid-cols-2">
        <section id="flatcoworker" className="scroll-mt-24 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200 lg:p-7">
          <p className="text-xs font-semibold uppercase tracking-widest text-[hsl(var(--brand-accent-deep))]">Desktop app</p>
          <h2 className="mt-2 text-2xl font-bold tracking-tight">FlatCoworker {desktop?.version}</h2>
          {desktop ? (
            <>
              <p className="mt-3 text-sm leading-relaxed">Start a blank chat with Synthetic, OpenAI or a compatible provider. Bring your own notes and files. No FlatClaw account required.</p>
              {desktop.unsigned && (
                <p className="mt-3 border-l-2 border-amber-500 bg-amber-50 px-3 py-2 text-sm leading-relaxed">
                  <strong>Unsigned preview.</strong> The Mac app is not notarized. If your system blocks the app, keep your security settings in place and wait for a signed installer.
                </p>
              )}
              <Packages name="FlatCoworker" release={desktop} format={desktop.unsigned ? "Unsigned ZIP" : "Installer"} />
              {desktop.unsigned && <p className="mt-5 text-sm leading-relaxed"><strong>Windows:</strong> Right-click the ZIP, choose <strong>Extract All</strong> and open <strong>FlatCoworker.exe</strong> in the extracted folder. Keep the other files alongside it. On Mac, unzip and open FlatCoworker.</p>}
              <p className="mt-3 text-sm leading-relaxed">Select <strong>Use Synthetic</strong>, paste your API key and choose <strong>Start chatting</strong>. See <Link className={textLink} href="/flatcoworker/#workspace">other connection options</Link>.</p>
            </>
          ) : <p className="mt-3">Desktop downloads are currently unavailable.</p>}
          <p className="mt-5 border-t border-slate-200 pt-4 text-sm leading-relaxed">Looking for the full Kilo Desktop workspace? <Link className={textLink} href="/flatcoworker/#kilo-eval">FlatCoworker Eval</Link> is a separate source-only evaluation. No Kilo Desktop installer is included here.</p>
        </section>
        <section id="flatcode" className="scroll-mt-24 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200 lg:p-7">
          <p className="text-xs font-semibold uppercase tracking-widest text-[hsl(var(--brand-accent-deep))]">VS Code and PyCharm</p>
          <h2 className="mt-2 text-2xl font-bold tracking-tight">FlatCode {extension.version}</h2>
          <p className="mt-3 text-sm leading-relaxed">For VS Code {extension.vscode} or newer. Connect your own model provider without a FlatClaw server. The Mac extension requires Apple silicon.</p>
          <Packages name="FlatCode" release={extension} format="VSIX" />
          <p className="mt-5 text-sm leading-relaxed">In VS Code, open the Extensions menu and select <Link className={textLink} href="/flatcode/#install">Install from VSIX</Link>. Choose the file you downloaded.</p>
          <section id="pycharm" className="mt-6 scroll-mt-24 border-t border-slate-200 pt-5">
            <h3 className="text-lg font-bold">FlatCode for PyCharm {pycharm.requires} or newer</h3>
            <p className="mt-2 text-sm">Plugin {pycharm.version} for macOS on Apple silicon (M1 or newer). This preview is not notarized.</p>
            <a className={`${textLink} mt-3 inline-flex items-center gap-2 text-sm font-semibold`} href={pycharm.url}>
              <Download size={16} aria-hidden="true" /> Download PyCharm ZIP · {fileSize(pycharm.bytes)}
            </a>
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm">
              <Link className={textLink} href="/flatcode/#pycharm">Install from disk</Link>
              <a className={textLink} href={`${pycharm.url}.sha256`}>SHA-256 checksum</a>
            </div>
          </section>
        </section>
      </div>
      <p className="mt-7 text-sm text-slate-600">For source code and previous versions, see <a className={textLink} href={`${GITHUB_URL}/releases`}>all FlatClaw releases</a>.</p>
    </div>
  );
}
