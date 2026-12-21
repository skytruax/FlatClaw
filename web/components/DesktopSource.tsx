import { BookOpen, Download } from "lucide-react";
import { nativeDesktop } from "@/lib/downloads";
import { SITE_VERSION } from "@/lib/site";

export function DesktopSource() {
  return (
    <div className="max-w-3xl text-sm leading-relaxed">
      <p>One source ZIP for all platforms. It contains the full FlatClaw repository, <strong>not a desktop installer</strong>.</p>
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3 font-semibold text-sky-800">
        <a href={nativeDesktop.archive} className="inline-flex items-center gap-2 rounded-lg bg-sky-800 px-4 py-3 text-white hover:bg-sky-900">
          <Download size={18} aria-hidden="true" />Download source ZIP
        </a>
        <a href={`${nativeDesktop.readme}#build-from-source`} className="inline-flex items-center gap-2 underline underline-offset-4">
          <BookOpen size={17} aria-hidden="true" />Build instructions
        </a>
      </div>
      <dl className="my-5 divide-y divide-slate-200 border-y border-slate-200">
        {[
          ["Windows x64 / ARM64", "Use current Evergreen WebView2. ARM64 builds also need ARM64 MSVC tools, Windows SDK and LLVM/Clang."],
          ["macOS 13+", "Apple silicon (ARM64) or Intel (x64). Install Xcode Command Line Tools."],
          ["Linux x64", "Install development packages for GTK 3, WebKitGTK 4.1 and D-Bus."],
        ].map(([platform, setup]) => (
          <div key={platform} className="py-3">
            <dt className="font-semibold">{platform}</dt>
            <dd className="text-slate-600">{setup}</dd>
          </div>
        ))}
      </dl>
      <p>Install Node.js 24 with npm, stable Rust, Git, tar and the <a className="font-medium text-sky-800 underline underline-offset-4" href="https://v2.tauri.app/start/prerequisites/">Tauri 2 prerequisites</a>. Extract the entire ZIP. From <code>flatcoworker/</code>, run:</p>
      <pre className="mt-3 overflow-x-auto rounded-lg bg-[hsl(var(--brand-primary))] p-4 text-xs text-white sm:text-sm"><code>{`npm ci --ignore-scripts
npm test
npm run build`}</code></pre>
      <p className="mt-3 text-slate-600">Run the FlatCoworker executable from <code className="wrap-anywhere">src-tauri/target/release/</code>. Install Poppler separately to read PDF text.</p>
      <a className="mt-4 inline-block font-medium text-sky-800 underline underline-offset-4" href={nativeDesktop.source}>Browse source for {SITE_VERSION}</a>
    </div>
  );
}
