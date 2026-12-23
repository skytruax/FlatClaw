import { Download } from "lucide-react";
import { extension, fileSize, hasCurrentLinuxVsix, vsixReleases } from "@/lib/downloads";

const systems: Record<string, string> = { windows: "Windows", macos: "macOS", linux: "Linux" };

export function VsixDownloads() {
  return (
    <>
      {vsixReleases.length > 1 && <p className="mt-3 text-sm leading-relaxed">Linux x64 uses the {extension.version} preview{hasCurrentLinuxVsix && " with a choice of file or folder for project memory"}. Other targets use {vsixReleases[1].version}. Use the checksum for your version.</p>}
      <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,19rem),1fr))] gap-2.5">
        {vsixReleases.flatMap(({ files, assets, version }) => files.map(({ file, system, label, bytes }) => (
          <a key={file} href={`${assets}/${file}`}
            className="flex items-center gap-3 rounded-lg bg-sky-800 px-4 py-2.5 text-sm text-white hover:bg-sky-900">
            <Download size={18} aria-hidden="true" className="shrink-0" />
            <span>
              <strong className="block">{systems[system] ?? system} VSIX {version}</strong>
              <span className="text-sky-100">{label}</span>
            </span>
            <span className="ml-auto shrink-0 text-xs tabular-nums text-sky-100">{fileSize(bytes)}</span>
          </a>
        )))}
      </div>
      <p className="mt-4 text-sm leading-relaxed text-slate-600">
        {vsixReleases.map(({ version, assets }) => <a key={version} className="block py-1 font-semibold text-sky-800 underline underline-offset-4" href={`${assets}/SHA256SUMS`}>Download {version} checksums (SHA256SUMS)</a>)}
      </p>
      <details className="mt-3 text-sm leading-relaxed">
        <summary className="cursor-pointer font-semibold text-sky-800">Verify your file with SHA-256</summary>
        <p className="mt-2">In your download folder, replace <code>FILE</code> with the VSIX filename. Compare the result with the matching checksum below. If they differ, do not install the file.</p>
        <ul className="mt-2 wrap-anywhere">
          <li>Windows PowerShell: <code>Get-FileHash FILE -Algorithm SHA256</code></li>
          <li>macOS: <code>shasum -a 256 FILE</code></li>
          <li>Linux: <code>sha256sum FILE</code></li>
        </ul>
        {vsixReleases.flatMap(({ files }) => files).map(({ file, sha256 }) => (
          <div key={file} className="mt-3 break-all">
            <div className="font-medium">{file}</div>
            <code className="select-all text-xs">{sha256}</code>
          </div>
        ))}
      </details>
      <details className="mt-3 text-sm leading-relaxed">
        <summary className="cursor-pointer font-semibold text-sky-800">Which processor do I have?</summary>
        <ul className="mt-2 space-y-1 text-slate-600">
          <li><strong>Windows:</strong> Check System type in Settings → System → About.</li>
          <li><strong>Mac:</strong> Check the chip or processor in About This Mac. Apple silicon uses ARM64, Intel uses x64.</li>
          <li><strong>Linux:</strong> Run <code>uname -m</code>. Choose x64 for <code>x86_64</code> or ARM64 for <code>aarch64</code>.</li>
        </ul>
        <p className="mt-2">System not listed? See the <a className="font-medium text-sky-800 underline underline-offset-4" href={extension.readme}>FlatCode source guide</a>.</p>
      </details>
    </>
  );
}
