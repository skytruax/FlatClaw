"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowRight, Boxes, FolderClosed, Plus, Trash2 } from "lucide-react";
import type { Model } from "@/lib/flatcode/catalog";
import { modelGroups, modelSource } from "@/lib/flatcode/model-groups";
import { INFERENCE_PROVIDER_ID, PRIVATE_PROVIDER_ID } from "@/lib/settings/inference-config";
import { ErrorMessage, GatewayDialog, GatewayHeader, GatewayLoad, Heading, request, type Option } from "./GatewayUI";
import ModelAssignmentDialog from "./ModelAssignmentDialog";
import { SyntheticImport } from "./SyntheticPassthrough";

const url = "/api/portal/gateway";
type Catalog = { models: Model[]; spaces: Option[] };
type Editor = { row: Model | Option; remove?: boolean; suggestedId?: string };
type User = { id: string; email: string };

export default function GatewayCatalog({ presets, primary, users }: {
  presets: Model[]; primary: "missing" | "responses" | "chat"; users: User[];
}) {
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState("");
  const [userId, setUserId] = useState("");
  const [editing, setEditing] = useState<User | null>(null);
  const selected = users.find(user => user.id === userId);
  return (
    <section id="gateway-catalog" className="fc-card @container">
      <GatewayHeader title="FlatClaw Gateway catalog">
        <Link href="/admin/gateway" className="fc-btn fc-btn-on-dark">Gateway overview <ArrowRight size={15} aria-hidden /></Link>
      </GatewayHeader>
      <p className={`px-4 py-3 text-[13px] @xl:px-6 ${primary === "chat" ? "bg-[hsl(var(--fc-bg-soft))]" : "bg-amber-50 text-amber-900"}`}>
        <a className="font-semibold underline underline-offset-2" href="#inference">Inference</a>: {primary === "missing"
          ? "Set a Chat completions endpoint to use primary models."
          : primary === "responses"
            ? "The primary endpoint uses the Responses API. FlatClaw Gateway needs Chat completions for primary models."
            : "Chat completions configured. Adding a model to the catalog does not grant app access."}
      </p>
      <div className="space-y-2 border-b border-[hsl(var(--fc-bg-tertiary))] p-4 @xl:px-6">
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-0 flex-1 basis-56 text-sm font-semibold">Models by user
            <select className="fc-input mt-1.5 font-normal" value={userId} onChange={event => {
              setUserId(event.target.value);
              setNotice("");
            }}>
              <option value="">Choose a user</option>
              {users.map(user => <option key={user.id} value={user.id}>{user.email}</option>)}
            </select>
          </label>
          <button type="button" className="fc-btn fc-btn-primary" disabled={!selected} aria-haspopup="dialog"
            onClick={() => selected && setEditing(selected)}>Assign models</button>
          {presets.some(m => m.passthrough === "synthetic") && <SyntheticImport onImported={message => {
            setNotice(message);
            // Reload the entire catalog before a subsequent edit can overwrite the import.
            setRevision(value => value + 1);
          }} />}
        </div>
        {notice && <p role="status" className="text-sm wrap-anywhere">{notice}</p>}
      </div>
      {editing && <ModelAssignmentDialog user={editing} close={() => setEditing(null)} onSaved={setNotice} />}
      <GatewayLoad<Catalog> key={revision} url={url}>
        {(initial) => <CatalogList initial={initial} presets={presets} />}
      </GatewayLoad>
    </section>
  );
}

function CatalogList({ initial, presets }: { initial: Catalog; presets: Model[] }) {
  const [catalog, setCatalog] = useState<Catalog>(initial);
  const synthetic = presets.some(m => m.passthrough === "synthetic");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [status, setStatus] = useState("");
  const available = presets.filter((preset) => !catalog.models.some((m) => m.id === preset.id ||
    ((m.provider ?? INFERENCE_PROVIDER_ID) === (preset.provider ?? INFERENCE_PROVIDER_ID) && m.upstream === preset.upstream)));

  function renderRow(row: Model | Option) {
    return (
      <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[hsl(var(--fc-bg-tertiary))] p-3">
        <div className="min-w-0 flex-1 basis-48 space-y-1 wrap-anywhere">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">{row.name}</span>
            <code className="fc-chip fc-chip-muted min-w-0">{row.id}</code>
          </div>
          {"upstream" in row && <>
            <div className="text-xs text-[hsl(var(--fc-fg-secondary))]">Upstream model: <code>{row.upstream}</code></div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[hsl(var(--fc-fg-secondary))] tabular-nums">
              <span>{row.context.toLocaleString()} context</span>
              <span>{row.output.toLocaleString()} output</span>
              <span>{row.places} parallel</span>
              <span>{row.images ? "Text and images" : "Text only"}</span>
            </div>
          </>}
        </div>
        <div className="ml-auto flex gap-2">
          <button type="button" className="fc-btn fc-btn-sm fc-btn-secondary" aria-label={`Edit ${row.name}`}
            onClick={() => setEditor({ row })}>Edit</button>
          <button type="button" className="fc-btn fc-btn-sm fc-btn-danger" title="Remove" aria-label={`Remove ${row.name}`}
            onClick={() => setEditor({ row, remove: true })}><Trash2 size={14} aria-hidden /></button>
        </div>
      </li>
    );
  }

  return (
    <div className="space-y-6 p-4 @xl:p-6">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3><Heading icon={Boxes}>Models by provider</Heading></h3>
          <button type="button" className="fc-btn fc-btn-secondary" disabled={catalog.models.length >= 64}
            onClick={() => setEditor({ row: {
              id: "", name: "", upstream: "", context: 131072, output: 8192, places: 1, images: false,
              ...(synthetic && { passthrough: "synthetic" }),
            } })}><Plus size={16} aria-hidden /> {synthetic ? "Add Synthetic model" : "Add primary model"}</button>
        </div>
        <p className="mt-1 mb-3 text-xs text-[hsl(var(--fc-fg-secondary))]">
          Add named models to give users different choices. Each agent&apos;s policy still applies.
          Adding models can also change the choices in Portal chat.
        </p>
        {available.length > 0 && catalog.models.length < 64 && (
          <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
            <span>Provider presets</span>
            {available.map((preset) => (
              <button key={preset.id} type="button" className="fc-btn fc-btn-sm fc-btn-secondary"
                onClick={() => setEditor({ row: { ...preset, id: "" }, suggestedId: preset.id })}>
                <Plus size={14} aria-hidden /> {preset.name}
              </button>
            ))}
          </div>
        )}
        {modelGroups(catalog.models, m => modelSource(m, synthetic)).map(([label, models]) => (
          <div key={label} className="mt-4">
            <h4 className="mb-2 text-sm font-semibold">{label}</h4>
            <ul className="space-y-2">{models.map(renderRow)}</ul>
          </div>
        ))}
        {!catalog.models.length && <p className="text-sm">No models yet. Add or import models before assigning users.</p>}
      </div>
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3><Heading icon={FolderClosed}>Shared folders</Heading></h3>
          <button type="button" className="fc-btn fc-btn-secondary" disabled={catalog.spaces.length >= 128}
            onClick={() => setEditor({ row: { id: "", name: "" } })}><Plus size={16} aria-hidden /> Add folder</button>
        </div>
        <p className="mt-1 mb-3 text-xs text-[hsl(var(--fc-fg-secondary))]">
          Assign these workspaces on each user&apos;s page. Only members can see their files.
        </p>
        <ul className="space-y-2">{catalog.spaces.map(renderRow)}</ul>
        {!catalog.spaces.length && <p className="text-sm">No shared folders yet.</p>}
      </div>
      {status && <p role="status" className="text-sm text-[hsl(var(--fc-fg-secondary))]">{status}</p>}
      {editor && <CatalogDialog {...editor} catalog={catalog} close={() => setEditor(null)} save={async (next) => {
        const { warning } = await request<{ warning?: string }>(url, "PUT", next);
        setCatalog(next);
        setStatus(warning ?? (editor.remove ? "Removed from the FlatClaw Gateway catalog." : "FlatClaw Gateway catalog saved."));
        setEditor(null);
      }} />}
    </div>
  );
}

function CatalogDialog({ row, remove, suggestedId, catalog, close, save }: Editor & {
  catalog: Catalog;
  close: () => void;
  save: (next: Catalog) => Promise<void>;
}) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const model = "upstream" in row;
  const privateModel = model && row.provider === PRIVATE_PROVIDER_ID;
  const kind = model ? "model" : "folder";
  const title = `${remove ? "Remove" : row.id ? "Edit" : "Add"} ${kind}`;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const id = row.id || String(form.get("id")).trim();
    const name = String(form.get("name")).trim();
    const reserved = model ? "default" : "personal";
    if (!remove) {
      if (!name) return setError("Enter a display name.");
      if (!/^[a-z][a-z0-9_-]{0,39}$/.test(id)) return setError("Use a valid lowercase ID.");
      if (id === reserved || id === "constructor") return setError(`The ID '${id}' is reserved.`);
      if (!row.id && (model ? catalog.models : catalog.spaces).some((item) => item.id === id)) {
        return setError(`Another ${kind} already uses this ID.`);
      }
    }
    function change<T extends Option>(list: T[], item: T) {
      if (remove) return list.filter((entry) => entry.id !== id);
      return row.id ? list.map((entry) => entry.id === id ? item : entry) : [...list, item];
    }
    const next = { ...catalog };
    if (model) {
      const upstream = String(form.get("upstream")).trim();
      const context = Number(form.get("context"));
      const output = Number(form.get("output"));
      if (!remove && !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(upstream)) {
        return setError("Start the upstream ID with a letter or number. Only letters, numbers and . _ : / - are allowed.");
      }
      if (!remove && output >= context) return setError("Output must be smaller than the context window.");
      next.models = change(catalog.models, { id, name, upstream, context, output, provider: row.provider, passthrough: row.passthrough,
        places: Number(form.get("places")), images: form.has("images") });
    } else {
      next.spaces = change(catalog.spaces, { id, name });
    }
    setPending(true);
    setError("");
    try {
      await save(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the catalog.");
      setPending(false);
    }
  }

  return (
    <GatewayDialog title={title} pending={pending} close={close}>
      <form onSubmit={submit}>
        <fieldset disabled={pending} className="min-w-0 space-y-4">
          {remove ? <p className="wrap-anywhere">
            Remove <strong>{row.name}</strong> from the catalog? Unassign it from all users first.
            {!model && " This folder ID cannot be reused."}
          </p> : <>
            <label className="block">Display name
              <input className="fc-input mt-1" name="name" defaultValue={row.name} maxLength={80} required />
            </label>
            <label className="block">{model ? "Model ID" : "Folder ID"}
              <input className="fc-input mt-1 font-mono read-only:bg-[hsl(var(--fc-bg-soft))]" name="id" defaultValue={suggestedId ?? row.id}
                readOnly={!!row.id} maxLength={40} required autoCapitalize="none" spellCheck={false} />
              {!row.id && <span className="mt-1 block text-xs text-[hsl(var(--fc-fg-secondary))]">
                Start with a lowercase letter. Use up to 40 lowercase letters, numbers, hyphens or underscores. IDs are permanent.
              </span>}
            </label>
            {model && <>
              <p className="text-xs">Provider: <strong>{privateModel ? "Private SGLang endpoint" : row.passthrough ? "Synthetic passthrough" : "Primary (Inference)"}</strong>.
                {privateModel || row.passthrough ? " This provider has no automatic fallback." : " Saving updates the model list on each gateway."}</p>
              <label className="block">Upstream model ID
                <input className="fc-input mt-1 font-mono" name="upstream" defaultValue={row.upstream} required maxLength={128} readOnly={privateModel}
                  placeholder="As named on the inference server" autoCapitalize="none" spellCheck={false} />
              </label>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <label>Context (tokens)
                  <input className="fc-input mt-1" type="number" name="context" defaultValue={row.context} min={1024} max={16777216} required />
                </label>
                <label>Output (tokens)
                  <input className="fc-input mt-1" type="number" name="output" defaultValue={row.output} min={1} required />
                </label>
                <label>Parallel requests
                  <input className="fc-input mt-1" type="number" name="places" defaultValue={row.places} min={1} max={256} required />
                </label>
                <label className="flex items-center gap-2 pt-4">
                  <input type="checkbox" name="images" disabled={privateModel} defaultChecked={row.images} className="size-4 accent-[hsl(var(--brand-accent))]" /> Accept images
                </label>
              </div>
            </>}
          </>}
          {error && <ErrorMessage>{error}</ErrorMessage>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="fc-btn fc-btn-secondary" onClick={close}>Cancel</button>
            <button type="submit" className={`fc-btn ${remove ? "fc-btn-danger" : "fc-btn-primary"}`}>
              {pending ? "Saving..." : remove ? title : `Save ${kind}`}
            </button>
          </div>
        </fieldset>
      </form>
    </GatewayDialog>
  );
}
