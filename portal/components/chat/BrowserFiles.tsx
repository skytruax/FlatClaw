"use client";

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowUp, ChevronRight, CloudUpload, Download, FilePlus2, FileText, Folder, FolderOpen,
  HardDrive, Import, Paperclip, Pencil, RefreshCw, Server, Trash2, type LucideIcon,
} from "lucide-react";
import { ErrorMessage, GatewayDialog } from "../flatcode/GatewayUI";
import { accessLabels } from "../flatcrates/AccessBadge";
import { changeLocal, createLocal, listLocal, readLocal, textFile } from "./browser-local";
import { maxAttachmentBytes, type Root } from "./browser-gateway";

export { createLocal, listLocal, readLocal };

type Props = {
  scopeKey: string;
  roots: Root[];
  busy: boolean;
  onAttach: (file: File, source: string) => void;
  requestFiles: (id: string, path: string, action: "list" | "download" | "upload", file?: File) => Promise<Response>;
  revision: number;
  editor?: { current: string | null };
};
type Entry = { name: string; size: number };
type ServerEntry = Entry & { path: string; directory: boolean };
type Dialog =
  | { kind: "edit"; file?: File; text: string }
  | { kind: "delete"; file: File }
  | { kind: "upload"; file: File; destination: string };

const MAX_UPLOAD = 50 * 1024 * 1024;
const MAX_TEXT = 1024 * 1024;
const secondary = "text-[hsl(var(--fc-fg-secondary))]";
const rootLabels = { personal: "Server workspace", flatcrate: "FlatCrate", shared: "Shared folder" };
const rootLabel = (root: Root) => `${rootLabels[root.kind]}: ${root.name}`;
const problem = (err: unknown) => err instanceof Error ? err.message : "Could not access files. Please try again.";

function formatSize(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function download(file: File) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(file.slice(0, file.size, "application/octet-stream"));
  link.download = file.name;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Action({ label, icon: Icon, disabled, onClick }: {
  label: string; icon: LucideIcon; disabled: boolean; onClick: () => void;
}) {
  return <button type="button" title={label} aria-label={label} disabled={disabled} onClick={onClick}
    className={`grid size-7 shrink-0 cursor-pointer place-items-center rounded-md enabled:hover:bg-[hsl(var(--fc-bg-tertiary))] disabled:cursor-default disabled:opacity-50 ${secondary}`}>
    <Icon aria-hidden size={15} />
  </button>;
}

function FileGroup({ root, children }: { root?: Root; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  const label = root ? rootLabel(root) : "Local files";
  const Icon = !root ? HardDrive : root.kind === "personal" ? Server : open ? FolderOpen : Folder;
  const color = root?.kind === "flatcrate" ? "bg-orange-500/10 text-orange-800 [html.dark_&]:text-orange-300" : "hover:bg-[hsl(var(--fc-bg-soft))]";
  return <section role="group" aria-label={label} className="border-t border-[hsl(var(--fc-bg-tertiary))] py-2">
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
      className={`flex w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1.5 text-left ${color}`}>
      <ChevronRight aria-hidden size={14} className={open ? "shrink-0 rotate-90" : "shrink-0"} />
      <Icon aria-hidden size={16} className="shrink-0" />
      <span className="min-w-0 flex-1 font-semibold wrap-anywhere">{label}</span>
      {root && <span className="text-[11px]">{accessLabels[root.files]}</span>}
    </button>
    {open && children}
  </section>;
}

function Listing<T extends Entry>({ load, revision, refresh, empty, children }: {
  load: () => Promise<T[]>; revision: number; refresh: number; empty: string; children: (entry: T) => ReactNode;
}) {
  const [result, setResult] = useState<T[] | string>();
  // Each folder is keyed by path. A parent chat render alone is not a refresh.
  const read = useEffectEvent(() => load());
  useEffect(() => {
    let current = true;
    read().then(files => {
      if (current) setResult(files);
    }, err => {
      if (current) setResult(problem(err));
    });
    return () => { current = false; };
  }, [revision, refresh]);

  if (typeof result === "string") return <ErrorMessage>{result}</ErrorMessage>;
  if (!result?.length) return <p role="status" className={`px-2 py-1.5 ${secondary}`}>{result ? empty : "Loading files..."}</p>;
  return <ul className="mt-1">{result.map(entry => <li key={entry.name}>{children(entry)}</li>)}</ul>;
}

export default function BrowserFiles(props: Props) {
  const { scopeKey, roots, busy, requestFiles, revision } = props;
  const [folders, setFolders] = useState(new Map<string, string>());
  const [localRefresh, setLocalRefresh] = useState(0);
  const [serverRefresh, setServerRefresh] = useState(0);
  const [dialog, setDialog] = useState<Dialog>();
  const { editor: editorRef } = props;
  useLayoutEffect(() => {
    if (!editorRef) return;
    editorRef.current = dialog?.kind === "edit" ? dialog.file?.name ?? "" : null;
    return () => { editorRef.current = null; };
  }, [dialog, editorRef]);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const active = useRef<Props | null>(null);
  const disabled = busy || !!pending;
  const writable = roots.filter(root => root.files === "write");
  const target = dialog?.kind === "upload" ? writable.find(root => root.id === dialog.destination) : undefined;
  const folder = (root: Root) => folders.get(root.id) || "";
  const destination = (root: Root) => `${rootLabel(root)} /${folder(root)}`;

  // Reads can outlive the keyed pane, or a chat can start during a download.
  useLayoutEffect(() => {
    active.current = props;
    return () => { active.current = null; };
  }, [props]);

  function show(next?: Dialog) {
    setDialog(next);
    setError("");
    setNotice("");
  }

  async function run(message: string, work: () => Promise<void>) {
    if (pending) return;
    setPending(message);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (err) {
      setError(problem(err));
    } finally {
      setPending("");
    }
  }

  function importFiles(files: File[]) {
    if (!files.length || disabled) return;
    void run("Importing files...", async () => {
      const failed: string[] = [];
      for (const file of files) {
        try {
          await createLocal(scopeKey, file);
        } catch (err) {
          failed.push(`${file.name}: ${problem(err)}`);
        }
      }
      setLocalRefresh(n => n + 1);
      setNotice(`Imported ${files.length - failed.length} of ${files.length} locally.`);
      if (failed.length) setError(failed.join(" "));
    });
  }

  function openLocal(name: string, kind: Dialog["kind"]) {
    void run("Opening file...", async () => {
      const file = await readLocal(scopeKey, name);
      if (kind === "delete") return show({ kind, file });
      if (kind === "upload") return show({ kind, file, destination: writable.length === 1 ? writable[0].id : "" });
      show({ kind, file, text: await textFile(file, MAX_TEXT) });
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog || disabled) return;
    const data = new FormData(event.currentTarget);
    void run(dialog.kind === "upload" ? "Uploading..." : "Saving...", async () => {
      const { kind, file } = dialog;
      if (kind === "upload") {
        if (!target || file.size > MAX_UPLOAD) throw new Error("Choose a writable destination and a file up to 50 MB.");
        const path = folder(target);
        await requestFiles(target.id, path ? `${path}/${file.name}` : file.name, "upload", file);
        setServerRefresh(n => n + 1);
        setNotice(`Uploaded ${file.name} to ${destination(target)}.`);
      } else {
        if (kind === "delete") {
          await changeLocal(scopeKey, file);
          setNotice(`Deleted ${file.name} locally.`);
        } else {
          const name = file?.name ?? String(data.get("name"));
          const contents = String(data.get("contents"));
          const text = dialog.text.includes("\r\n") ? contents.replace(/\r?\n/g, "\r\n") : contents;
          const next = new File([text], name, { type: file?.type || "text/plain" });
          if (next.size > MAX_TEXT) throw new Error("The text editor supports files up to 1 MB.");
          if (file) await changeLocal(scopeKey, file, next);
          else await createLocal(scopeKey, next);
          setNotice(`Saved ${name} locally.`);
        }
        setLocalRefresh(n => n + 1);
      }
      setDialog(undefined);
    });
  }

  function fileRow({ name, size }: Entry, root?: Root, path = name) {
    function getFile(attach: boolean) {
      void run(attach ? "Preparing attachment..." : "Downloading...", async () => {
        if (attach && size > maxAttachmentBytes) throw new Error("Attachments cannot exceed 4 MiB.");
        let file: File;
        if (root) {
          const blob = await (await requestFiles(root.id, path, "download")).blob();
          file = new File([blob], name, { type: blob.type });
        } else {
          file = await readLocal(scopeKey, name);
        }
        const current = active.current;
        if (current?.scopeKey !== scopeKey || (root && !current.roots.some(r => r.id === root.id))) return;
        if (!attach) return download(file);
        if (current.busy) throw new Error("Wait for the chat to finish before attaching a file.");
        current.onAttach(file, root ? rootLabel(root) : "Local files");
      });
    }
    return <div className="flex flex-wrap items-center gap-1 rounded-md px-1.5 py-1 hover:bg-[hsl(var(--fc-bg-soft))]">
      <div className="flex min-w-0 flex-[1_1_6rem] items-center gap-1.5">
        <FileText size={14} aria-hidden className={`shrink-0 ${secondary}`} />
        <div className="min-w-0">
          <div className="wrap-anywhere" title={path}>{name}</div>
          <div className={`text-[11px] tabular-nums ${secondary}`}>{formatSize(size)}</div>
        </div>
      </div>
      <div className="ml-auto flex flex-wrap">
        {!root && <Action label={`Edit ${name}`} icon={Pencil} disabled={disabled} onClick={() => openLocal(name, "edit")} />}
        <Action label={`Attach ${name} to chat`} icon={Paperclip} disabled={disabled} onClick={() => getFile(true)} />
        <Action label={`Download ${name}`} icon={Download} disabled={!!pending} onClick={() => getFile(false)} />
        {!root && writable.length > 0 && <Action label={`Upload ${name}`} icon={CloudUpload} disabled={disabled} onClick={() => openLocal(name, "upload")} />}
        {!root && <Action label={`Delete ${name}`} icon={Trash2} disabled={disabled} onClick={() => openLocal(name, "delete")} />}
      </div>
    </div>;
  }

  return <section aria-label="Workspace Files" className="flex max-h-full min-h-0 w-full max-w-[300px] min-w-0 flex-auto flex-col text-xs text-[hsl(var(--fc-fg-primary))]">
    <div className="flex items-center justify-between gap-2 px-3 py-2">
      <h2 className="fc-card-title">Workspace Files</h2>
      <Action label="Refresh files" icon={RefreshCw} disabled={!!pending} onClick={() => {
        show();
        setLocalRefresh(n => n + 1);
        setServerRefresh(n => n + 1);
      }} />
    </div>
    {!dialog && <div className="max-h-1/3 overflow-y-auto px-3">
      <p role="status" className={`wrap-anywhere not-empty:pb-2 ${secondary}`}>{pending || notice}</p>
      {error && <ErrorMessage>{error}</ErrorMessage>}
    </div>}
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2">
      <FileGroup>
        <p className={`px-2 pt-1 ${secondary}`}>Stored in this browser. No automatic uploads.</p>
        <div className="flex flex-wrap gap-1.5 px-2 pt-2 pb-1">
          <input type="file" hidden multiple ref={picker} aria-label="Import local files" disabled={disabled} onChange={event => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            importFiles(files);
          }} />
          <button type="button" disabled={disabled} className="fc-btn fc-btn-sm fc-btn-secondary text-[hsl(var(--fc-fg-primary))]" onClick={() => picker.current?.click()}>
            <Import size={14} aria-hidden /> Import
          </button>
          <button type="button" disabled={disabled} className="fc-btn fc-btn-sm fc-btn-secondary text-[hsl(var(--fc-fg-primary))]" onClick={() => show({ kind: "edit", text: "" })}>
            <FilePlus2 size={14} aria-hidden /> New file
          </button>
        </div>
        <Listing load={() => listLocal(scopeKey)} revision={revision} refresh={localRefresh} empty="No local files yet.">
          {entry => fileRow(entry)}
        </Listing>
      </FileGroup>
      {roots.map(root => {
        const path = folder(root);
        const browse = (next: string) => setFolders(prev => new Map(prev).set(root.id, next));
        return <FileGroup root={root} key={root.id}>
          {path && <div className={`flex items-center gap-1 p-1 ${secondary}`}>
            <Action label="Up one folder" icon={ArrowUp} disabled={false} onClick={() => browse(path.split("/").slice(0, -1).join("/"))} />
            <span className="wrap-anywhere">/{path}</span>
          </div>}
          <Listing<ServerEntry> key={path} revision={revision} refresh={serverRefresh} empty="This folder is empty." load={async () => {
            const result = await (await requestFiles(root.id, path, "list")).json();
            if (!Array.isArray(result.files)) throw new Error("Could not list this folder.");
            return result.files;
          }}>
            {entry => entry.directory ? <button type="button" aria-label={`Open ${entry.name}`} onClick={() => browse(entry.path)}
              className="flex w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-2 text-left wrap-anywhere hover:bg-[hsl(var(--fc-bg-soft))]">
              <Folder aria-hidden size={15} className="shrink-0" />{entry.name}
              <ChevronRight aria-hidden size={14} className="ml-auto shrink-0" />
            </button> : fileRow(entry, root, entry.path)}
          </Listing>
        </FileGroup>;
      })}
    </div>
    {dialog && <GatewayDialog pending={!!pending} close={() => show()} title={dialog.kind === "upload" ? "Upload local file" :
      dialog.kind === "delete" ? "Delete local file?" : dialog.file ? "Edit local file" : "New local file"}>
      <form onSubmit={submit} className="space-y-3 wrap-anywhere">
        {dialog.kind === "edit" && <>
          <label className="block">File name
            <input name="name" required readOnly={!!dialog.file} disabled={!!pending} defaultValue={dialog.file?.name} placeholder="Notes.txt" className="fc-input mt-1" />
          </label>
          <label className="block">File contents
            <textarea name="contents" defaultValue={dialog.text} disabled={!!pending} rows={10} spellCheck={false} className="fc-input mt-1 max-h-[45dvh] resize-y font-mono" />
          </label>
          <p className={`text-xs ${secondary}`}>UTF-8 text up to 1 MB. Saved in this browser only.</p>
        </>}
        {dialog.kind === "delete" && <p>Delete <strong>{dialog.file.name}</strong> from this browser? This cannot be undone.</p>}
        {dialog.kind === "upload" && <>
          <p>Upload a copy of <strong>{dialog.file.name}</strong> ({formatSize(dialog.file.size)}) to the server.</p>
          <label className="block">Upload destination
            <select className="fc-input mt-1" required disabled={!!pending} value={target?.id ?? ""}
              onChange={event => setDialog({ ...dialog, destination: event.currentTarget.value })}>
              <option value="" disabled>Choose a writable folder</option>
              {writable.map(root => <option key={root.id} value={root.id}>{destination(root)}</option>)}
            </select>
          </label>
          {target && <p className="rounded-md bg-[hsl(var(--fc-bg-soft))] p-2 font-medium">{destination(target)}{folder(target) && "/"}{dialog.file.name}</p>}
          {target && target.kind !== "personal" && <p>Everyone with access to this {rootLabels[target.kind]} can read the uploaded file.</p>}
          {dialog.file.size > MAX_UPLOAD ? <ErrorMessage>Uploads cannot exceed 50 MB.</ErrorMessage> :
            <p className={`text-xs ${secondary}`}>Up to 50 MB. To change folders, cancel and open the folder first.</p>}
        </>}
        {error && <ErrorMessage>{error}</ErrorMessage>}
        {pending && <p role="status">{pending}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="fc-btn fc-btn-secondary" disabled={!!pending} onClick={() => show()}>Cancel</button>
          <button type="submit" className={dialog.kind === "delete" ? "fc-btn fc-btn-danger" : "fc-btn fc-btn-primary"}
            disabled={disabled || (dialog.kind === "upload" && (!target || dialog.file.size > MAX_UPLOAD))}>
            {dialog.kind === "delete" ? "Delete file" : dialog.kind === "upload" ? "Upload file" : "Save"}
          </button>
        </div>
      </form>
    </GatewayDialog>}
  </section>;
}
