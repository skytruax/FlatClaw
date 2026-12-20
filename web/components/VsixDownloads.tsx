import { Download } from "lucide-react";
import { extension, fileSize } from "@/lib/downloads";

const systems: Record<string, string> = { windows: "Windows", macos: "macOS", linux: "Linux" };

export function VsixDownloads() {
  return (
    <>
      <div className="mt-5 flex flex-wrap gap-3">
        {extension.files.map(({ file, system, label, bytes }) => (
          <a key={file} href={`${extension.assets}/${file}`}
            className="inline-flex items-center gap-3 rounded-lg bg-sky-800 px-4 py-3 text-sm text-white hover:bg-sky-900">
            <Download size={18} aria-hidden="true" className="shrink-0" />
            <span>
              <strong className="block">Download {systems[system] ?? system} VSIX</strong>
              <span className="text-sky-100">{label} · {fileSize(bytes)}</span>
            </span>
          </a>
        ))}
      </div>
      <p className="mt-4 text-sm leading-relaxed text-slate-600">
        {extension.files.length === 1 ? "This is the only VSIX for this release." : "Choose the package that matches your operating system and processor."}{" "}
        If your system is missing, see the <a className="font-semibold text-sky-800 underline underline-offset-4"
          href={extension.readme}>source build instructions</a>.
      </p>
      <details className="mt-4 text-sm">
        <summary className="cursor-pointer font-semibold text-sky-800">SHA-256 checksums</summary>
        {extension.files.map(({ file, sha256 }) => (
          <div key={file} className="mt-3 break-all">
            <div className="font-medium">{file}</div>
            <code className="select-all text-xs">{sha256}</code>
          </div>
        ))}
      </details>
    </>
  );
}
