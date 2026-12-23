import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Download } from "lucide-react";
import { DesktopSource } from "@/components/DesktopSource";
import { VsixDownloads } from "@/components/VsixDownloads";
import { extension, fileSize, nativeDesktop, pycharm } from "@/lib/downloads";
import { GITHUB_URL, SITE_RELEASE_DATE, SITE_VERSION } from "@/lib/site";

const title = "FlatCode downloads and FlatCoworker source";
const description = `Get FlatCode ${extension.version} for Linux x64 or a previous VSIX for other systems. Build FlatCoworker ${nativeDesktop.version} from source for Windows, macOS or Linux.`;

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
    <div className="mx-auto max-w-6xl px-5 py-8 md:py-10">
      <p className="text-xs font-semibold uppercase tracking-widest text-sky-800">FlatClaw preview {SITE_VERSION} · {SITE_RELEASE_DATE}</p>
      <h1 className="mt-3 text-4xl font-bold tracking-tight md:text-5xl">Downloads and source</h1>
      <p className="mt-3 max-w-3xl leading-relaxed text-slate-600">Download FlatCode {extension.version} for Linux x64 or choose a package for another system. The source ZIP includes FlatCoworker {nativeDesktop.version}, Portal {SITE_VERSION} and <Link className={textLink} href="/gateway/#services">121 public Marketplace connectors</Link>. Desktop installers are not included.</p>
      <nav aria-label="Downloads" className="mt-5 flex flex-wrap gap-x-6 gap-y-3 text-sm">
        <a className={textLink} href="#flatcode">VS Code packages</a>
        <a className={textLink} href="#flatcoworker">FlatClaw source ZIP</a>
        <a className={textLink} href="#pycharm">PyCharm plugin</a>
        <a className={textLink} href="#gateway">Browser and Gateway</a>
        <a className={textLink} href={`${GITHUB_URL}/releases/tag/${SITE_VERSION}`}>FlatClaw {SITE_VERSION} release notes</a>
      </nav>
      <div className="mt-7 grid gap-6 md:grid-cols-2">
        <section id="flatcode" className={panel}>
          <p className="text-xs font-semibold uppercase tracking-widest text-sky-800">VS Code extension · {extension.release}</p>
          <h2 className="mt-2 text-2xl font-bold tracking-tight">FlatCode for VS Code</h2>
          <p className="mt-3 text-sm leading-relaxed">For VS Code {extension.vscode} or newer. Match the operating system and processor where the extension will run.</p>
          <VsixDownloads />
          <h3 className="mt-5 border-t border-slate-200 pt-4 font-semibold">Install in VS Code</h3>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm leading-relaxed">
            <li>Open <strong>Extensions → … → Install from VSIX…</strong></li>
            <li>Select the verified file. Reload if prompted.</li>
            <li>Open FlatCode in the sidebar and choose your own provider or <a href="#gateway" className={textLink}>FlatClaw Gateway</a>.</li>
          </ol>
          <Link className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-sky-800 hover:underline" href="/flatcode/#install">FlatCode setup guide <ArrowRight size={16} aria-hidden="true" /></Link>
        </section>
        <section id="flatcoworker" className={panel}>
          <p className="text-xs font-semibold uppercase tracking-widest text-sky-800">Native desktop preview · Source only</p>
          <h2 className="mt-2 text-2xl font-bold tracking-tight">FlatCoworker {nativeDesktop.version}</h2>
          <div className="mt-3"><DesktopSource /></div>
          <Link className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-sky-800 hover:underline" href="/flatcoworker/#workspace">Connect and choose file permissions <ArrowRight size={16} aria-hidden="true" /></Link>
        </section>
        <section id="pycharm" className={panel}>
          <p className="text-xs font-semibold uppercase tracking-widest text-sky-800">Separate preview · Apple silicon</p>
          <h2 className="mt-2 text-xl font-bold">FlatCode for PyCharm {pycharm.requires} or newer</h2>
          <p className="mt-3 text-sm leading-relaxed">Plugin {pycharm.version} uses engine {pycharm.engine} and your own provider, not Gateway. This Mac preview is not notarized. Keep your security settings in place if macOS blocks it.</p>
          <a className="mt-4 inline-flex items-center gap-2 rounded-lg bg-sky-800 px-4 py-3 text-sm font-semibold text-white hover:bg-sky-900" href={pycharm.url}>
            <Download size={16} aria-hidden="true" /> Download PyCharm ZIP · {fileSize(pycharm.bytes)}
          </a>
          <p className="mt-3 text-sm"><a className={textLink} href={`${pycharm.url}.sha256`}>Download ZIP checksum (SHA-256)</a></p>
          <p className="mt-3 text-sm leading-relaxed">Keep the ZIP intact. In <strong>Settings → Plugins</strong>, open the gear menu, choose <Link className={textLink} href="/flatcode/#pycharm">Install Plugin from Disk…</Link> and select the ZIP.</p>
        </section>
        <section id="gateway" className={`${panel} bg-linear-to-br from-sky-50 to-white`}>
          <p className="text-xs font-semibold uppercase tracking-widest text-sky-800">Managed access · Portal</p>
          <h2 className="mt-2 text-xl font-bold">Use FlatClaw Gateway in your browser</h2>
          <p className="mt-3 text-sm leading-relaxed">No download or device key needed. Once your administrator enables access and assigns a model, sign in to your organization’s Portal and open <strong>Chat</strong>.</p>
          <p className="mt-3 text-sm leading-relaxed">For managed access in FlatCoworker or FlatCode for VS Code, open <strong>Your apps and teams</strong> in the Portal. Connect your accounts and create a separate device key for each installation.</p>
          <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm">
            <Link className={textLink} href="/gateway/#browser">Browser chat</Link>
            <Link className={textLink} href="/gateway/#setup">Device sign-in</Link>
            <Link className={textLink} href="/gateway/#flatcrates">Member permissions</Link>
            <Link className={textLink} href="/gateway/#reviews">Team tool reviews</Link>
            <a className={textLink} href={`${GITHUB_URL}/blob/${SITE_VERSION}/portal/README.md#administrator-setup`}>Administrator guide</a>
          </div>
        </section>
      </div>
      <p className="mt-7 text-sm text-slate-600">Looking for an older version? See <a className={textLink} href={`${GITHUB_URL}/releases`}>all FlatClaw releases</a>.</p>
    </div>
  );
}
