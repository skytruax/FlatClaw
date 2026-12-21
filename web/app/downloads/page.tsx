import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BookOpen, Download } from "lucide-react";
import { VsixDownloads } from "@/components/VsixDownloads";
import { extension, fileSize, nativeDesktop, pycharm } from "@/lib/downloads";
import { GITHUB_URL, SITE_RELEASE_DATE, SITE_VERSION } from "@/lib/site";

const title = "FlatCode downloads and FlatCoworker source";
const description = `Get FlatCode ${extension.version} for VS Code, build FlatCoworker ${nativeDesktop.version} from source or install the separate PyCharm preview. Learn how to connect to FlatClaw Gateway.`;

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/downloads/" },
  openGraph: { title, description, url: "/downloads/", type: "website" },
  twitter: { card: "summary_large_image", title, description },
};

const textLink = "font-medium text-sky-800 underline underline-offset-4";
const panel = "min-w-0 scroll-mt-24 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200 lg:p-7";

export default function DownloadsPage() {
  return (
    <div className="mx-auto max-w-6xl px-5 py-10 md:py-14">
      <p className="text-xs font-semibold uppercase tracking-widest text-sky-800">FlatClaw {SITE_VERSION} · {SITE_RELEASE_DATE}</p>
      <h1 className="mt-3 text-4xl font-bold tracking-tight md:text-5xl">Downloads and source</h1>
      <p className="mt-3 max-w-3xl text-lg leading-relaxed text-slate-600">Install the VS Code extension or build the native desktop app. Both can use your own model provider or connect to your organization’s FlatClaw Gateway.</p>
      <nav aria-label="Downloads" className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <a className={textLink} href="#flatcode">VS Code</a>
        <a className={textLink} href="#flatcoworker">Desktop source</a>
        <a className={textLink} href="#pycharm">PyCharm</a>
        <a className={textLink} href="#gateway">Gateway setup</a>
        <a className={textLink} href={`${GITHUB_URL}/releases/tag/${SITE_VERSION}`}>Release notes</a>
      </nav>
      <div className="mt-8 grid gap-6 md:grid-cols-2">
        <section id="flatcode" className={panel}>
          <p className="text-xs font-semibold uppercase tracking-widest text-sky-800">VS Code extension · {extension.release}</p>
          <h2 className="mt-2 text-2xl font-bold tracking-tight">FlatCode {extension.version}</h2>
          <p className="mt-3 text-sm leading-relaxed">For VS Code {extension.vscode} or newer. Review edits, run tests and opt in to local code indexing.</p>
          <VsixDownloads />
          <p className="mt-5 text-sm leading-relaxed">In VS Code, open the Extensions menu and select <Link className={textLink} href="/flatcode/#install">Install from VSIX</Link>. Choose the file you downloaded.</p>
        </section>
        <section id="flatcoworker" className={panel}>
          <p className="text-xs font-semibold uppercase tracking-widest text-sky-800">Native desktop preview · Source only</p>
          <h2 className="mt-2 text-2xl font-bold tracking-tight">FlatCoworker {nativeDesktop.version}</h2>
          <p className="mt-3 text-sm leading-relaxed">Choose a model marked Tools to ask about files in chat. Approve each listing or read. PDF text requires Poppler. This preview has no public desktop installers.</p>
          <div className="mt-5 flex flex-wrap items-center gap-4 text-sm">
            <a className="inline-flex items-center gap-2 rounded-lg bg-sky-800 px-4 py-3 font-semibold text-white hover:bg-sky-900" href={nativeDesktop.readme}><BookOpen size={18} aria-hidden="true" />Build instructions</a>
            <a className={textLink} href={nativeDesktop.source}>Source on GitHub</a>
          </div>
          <Link className="mt-5 inline-flex items-center gap-2 text-sm font-semibold text-sky-800 hover:underline" href="/flatcoworker/#workspace">Tour the native app <ArrowRight size={16} aria-hidden="true" /></Link>
        </section>
        <section id="pycharm" className={panel}>
          <p className="text-xs font-semibold uppercase tracking-widest text-sky-800">Separate preview · Apple silicon</p>
          <h2 className="mt-2 text-xl font-bold">FlatCode for PyCharm {pycharm.requires} or newer</h2>
          <p className="mt-3 text-sm leading-relaxed">Plugin {pycharm.version} uses engine {pycharm.engine} and your own provider, not Gateway. This Mac preview is not notarized. Keep your security settings in place if macOS blocks it.</p>
          <a className={`${textLink} mt-4 inline-flex items-center gap-2 text-sm`} href={pycharm.url}>
            <Download size={16} aria-hidden="true" /> Download PyCharm ZIP · {fileSize(pycharm.bytes)}
          </a>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm">
            <Link className={textLink} href="/flatcode/#pycharm">Install from disk</Link>
            <a className={textLink} href={`${pycharm.url}.sha256`}>SHA-256 checksum</a>
          </div>
        </section>
        <section id="gateway" className={`${panel} bg-linear-to-br from-sky-50 to-white`}>
          <p className="text-xs font-semibold uppercase tracking-widest text-sky-800">Managed access · Portal</p>
          <h2 className="mt-2 text-xl font-bold">Connect to FlatClaw Gateway</h2>
          <p className="mt-3 text-sm leading-relaxed">Gateway is part of the Portal, not another app to install. Once your administrator enables access, open <strong>Your apps and teams</strong> in the Portal to connect your accounts and create one device key per installation.</p>
          <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm">
            <Link className={textLink} href="/gateway/#setup">Device sign-in</Link>
            <a className={textLink} href={`${GITHUB_URL}/blob/${SITE_VERSION}/portal/README.md#flatclaw-gateway`}>Administrator guide</a>
          </div>
        </section>
      </div>
      <p className="mt-7 text-sm text-slate-600">Looking for an older version? See <a className={textLink} href={`${GITHUB_URL}/releases`}>all FlatClaw releases</a>.</p>
    </div>
  );
}
