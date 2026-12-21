"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ChevronRight, Download, FolderClosed, RefreshCw } from "lucide-react";
import { ErrorMessage } from "@/components/flatcode/GatewayUI";
import { AccessBadge } from "./AccessBadge";

interface Entry {
  path: string;
  name: string;
  size: number;
  directory: boolean;
}

async function filesRequest(url: string, init: RequestInit) {
  const response = await fetch(url, { ...init, cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message ?? data.error ?? "Could not access shared files.");
  return data;
}

export default function MemberFiles({ id, name, access }: { id: string; name: string; access: "read" | "write" }) {
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState("");
  const [files, setFiles] = useState<Entry[]>();
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [revision, setRevision] = useState(0);
  const url = `/api/portal/me/flatcrates/${encodeURIComponent(id)}/files?path=`;

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    filesRequest(url + encodeURIComponent(path), { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setFiles(data.files);
    }, err => {
      if (!controller.signal.aborted) setError(err.message);
    });
    return () => controller.abort();
  }, [url, open, path, revision]);

  function browse(folder: string) {
    setPath(folder);
    setFiles(undefined);
    setError("");
    setRevision(n => n + 1);
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (access !== "write") return;
    const form = event.currentTarget;
    const file = new FormData(form).get("file");
    if (!(file instanceof File) || !file.name) return;
    if (file.size > 50 * 1024 * 1024) return setError("Choose a file no larger than 50 MB.");
    setUploading(true);
    setError("");
    try {
      await filesRequest(url + encodeURIComponent(path ? `${path}/${file.name}` : file.name), {
        method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file,
      });
      form.reset();
      browse(path);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed. Try again.");
    } finally {
      setUploading(false);
    }
  }

  return (
    <details className="group border-t border-[hsl(var(--fc-bg-tertiary))] pt-3 text-sm"
      onToggle={event => { setOpen(event.currentTarget.open); browse(path); }}>
      <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 font-medium"
        aria-label={`Shared files in ${name}`} aria-describedby={`${id}-file-access`}>
        <span className="flex items-center gap-1"><ChevronRight size={16} aria-hidden className="group-open:rotate-90" />Shared files</span>
        <span id={`${id}-file-access`}><AccessBadge mode={access} /></span>
      </summary>
      {open && <fieldset disabled={uploading} className="mt-3 min-w-0 space-y-3">
        <div className="flex items-center gap-2">
          {path && <button type="button" className="fc-btn fc-btn-sm fc-btn-secondary"
            onClick={() => browse(path.split("/").slice(0, -1).join("/"))}>Up</button>}
          <span className="flex-1 wrap-anywhere">{path || name}</span>
          <button type="button" aria-label="Refresh files" className="fc-btn fc-btn-sm fc-btn-secondary"
            onClick={() => browse(path)}><RefreshCw aria-hidden size={14} /></button>
        </div>
        {error && <ErrorMessage>{error}</ErrorMessage>}
        {!files && !error && <p role="status">Loading files...</p>}
        {files && (files.length ? <ul className="max-h-64 divide-y divide-[hsl(var(--fc-bg-tertiary))] overflow-auto">
          {files.map(file => <li key={file.path}>
            {file.directory ? <button type="button" className="flex w-full items-center gap-2 py-2 text-left wrap-anywhere hover:underline"
              onClick={() => browse(file.path)}><FolderClosed size={16} aria-hidden />{file.name}</button>
              : <a href={`${url}${encodeURIComponent(file.path)}&download=1`} download={file.name}
                className="flex items-center gap-2 py-2 hover:underline">
                <Download size={16} aria-hidden /><span className="flex-1 wrap-anywhere">{file.name}</span>
                <span className="text-xs">{Math.ceil(file.size / 1024)} KB</span>
              </a>}
          </li>)}
        </ul> : <p>This folder is empty.</p>)}
        {access === "write" && files && <form key={path} onSubmit={upload} className="space-y-2">
          <label className="block text-xs">Uploads are shared with everyone in this FlatCrate. Up to 50 MB per file.
            <input type="file" required name="file" className="fc-input mt-2" />
          </label>
          <button className="fc-btn fc-btn-sm fc-btn-primary">{uploading ? "Uploading..." : "Upload file"}</button>
        </form>}
      </fieldset>}
    </details>
  );
}
