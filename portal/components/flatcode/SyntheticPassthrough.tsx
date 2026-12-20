"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowDownToLine, Waypoints } from "lucide-react";
import type { Model } from "@/lib/flatcode/catalog";
import { ErrorMessage, GatewayDialog, GatewayLoad, Heading, request } from "./GatewayUI";

const url = "/api/portal/gateway";

export default function SyntheticPassthrough({ ready, registered }: { ready: boolean; registered: string[] }) {
  const router = useRouter();
  const [message, setMessage] = useState("");
  return (
    <section className="fc-card flex flex-wrap items-center gap-4 p-4 text-sm sm:p-6">
      <div className="min-w-0 flex-1 basis-96 space-y-2">
        <h2><Heading icon={Waypoints}>Synthetic passthrough</Heading></h2>
        <p className="text-[hsl(var(--fc-fg-secondary))]">{ready
          ? "The Gateway forwards assigned requests to Synthetic using the Portal key. Synthetic receives the prompt and attached content."
          : "Use Synthetic as the primary Chat Completions provider. Setup also affects Portal chat."}</p>
        {registered.length > 0 && <p className="text-xs wrap-anywhere"><strong>{ready ? "Imported" : "Unavailable"}:</strong> {registered.join(", ")}</p>}
        {message && <p role="status" className="font-medium">{message}</p>}
      </div>
      {ready ? <SyntheticImport onImported={message => { setMessage(message); router.refresh(); }} />
        : <Link className="fc-btn fc-btn-secondary" href="/admin/settings?provider=synthetic#inference">Set up Synthetic</Link>}
    </section>
  );
}

export function SyntheticImport({ onImported }: { onImported: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string[]>([]);

  async function addModels() {
    setPending(true);
    setError("");
    try {
      const result = await request<{ warning?: string }>(url, "POST", { synthetic: selected });
      setOpen(false);
      onImported(result.warning ?? "Imported. Choose Assign models for each user who needs access.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not import Synthetic models.");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <button type="button" className="fc-btn fc-btn-secondary" aria-haspopup="dialog"
        onClick={() => { setSelected([]); setError(""); setOpen(true); }}>
        <ArrowDownToLine size={16} aria-hidden /> Import from Synthetic
      </button>
      {open && <GatewayDialog title="Import from Synthetic" pending={pending} close={() => setOpen(false)}>
        <p>Choose models for the Gateway catalog. Importing registers them with OpenClaw and can change Portal chat choices. It does not grant app access.</p>
        <GatewayLoad<{ models: Model[]; remaining: number }> url={`${url}?provider=synthetic`}>
          {({ models, remaining }) => !remaining ? <p>The catalog is full.</p> : !models.length ? <p>All compatible models are already imported.</p> : (
            <fieldset disabled={pending} className="max-h-[42dvh] min-w-0 divide-y divide-[hsl(var(--fc-bg-tertiary))] overflow-y-auto">
              {models.map(m => <label key={m.upstream} className="flex cursor-pointer items-center gap-3 p-2 hover:bg-[hsl(var(--fc-bg-soft))]">
                <input type="checkbox" className="size-4 shrink-0 accent-[hsl(var(--brand-accent))]" checked={selected.includes(m.upstream)}
                  disabled={selected.length >= remaining && !selected.includes(m.upstream)}
                  onChange={e => setSelected(e.target.checked ? [...selected, m.upstream] : selected.filter(id => id !== m.upstream))} />
                <span className="min-w-0 wrap-anywhere"><strong>{m.name}</strong>
                  <span className="block text-xs text-[hsl(var(--fc-fg-secondary))]">{m.upstream} / {m.images ? "Text and images" : "Text only"}</span>
                </span>
              </label>)}
            </fieldset>
          )}
        </GatewayLoad>
        {error && <ErrorMessage>{error}</ErrorMessage>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" disabled={pending} className="fc-btn fc-btn-secondary" onClick={() => setOpen(false)}>Cancel</button>
          <button type="button" disabled={!selected.length || pending} className="fc-btn fc-btn-primary" onClick={addModels}>
            {pending ? "Importing..." : `Import selected (${selected.length})`}
          </button>
        </div>
      </GatewayDialog>}
    </>
  );
}
