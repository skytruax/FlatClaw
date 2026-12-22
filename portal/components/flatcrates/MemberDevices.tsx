"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Copy, KeyRound, Plus } from "lucide-react";
import { ErrorMessage, GatewayDialog, GatewayLoad, Heading, request } from "@/components/flatcode/GatewayUI";
import type { DeviceKey } from "@/components/flatcode/DeviceKeys";

const url = "/api/portal/me/keys";
type Key = Omit<DeviceKey, "lastPanel">;
type Devices = { model: string | null; keys: Key[]; models: { name: string; preferred: boolean; source: string; locked?: string }[] };

export default function MemberDevices() {
  return (
    <section className="fc-card scroll-mt-4" id="device-keys" aria-label="Device keys">
      <GatewayLoad<Devices> url={url}>{data => <MemberKeyList initial={data} />}</GatewayLoad>
    </section>
  );
}

export function MemberKeyList({ initial }: { initial: Devices }) {
  const [keys, setKeys] = useState(initial.keys);
  const [dialog, setDialog] = useState<Key | "new" | null>(null);
  const model = initial.model;
  const active = keys.filter(k => !k.revokedAt && (!k.expiresAt || new Date(k.expiresAt) > new Date()));
  return (
    <div className="space-y-3 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2><Heading icon={KeyRound}>Device keys</Heading></h2>
        {model && <button type="button" className={`fc-btn ${active.length ? "fc-btn-secondary" : "fc-btn-primary"}`} onClick={() => setDialog("new")}>
          <Plus aria-hidden size={16} /> New key
        </button>}
      </div>
      <p className="text-sm text-[hsl(var(--fc-fg-secondary))]">
        {model ? <>Choose <strong>FlatClaw Gateway</strong> in FlatCoworker or FlatCode. Use a separate key for each installation, not for each project.</>
          : "Ask your administrator to check Gateway access, your agent and default model. You can still revoke a lost device's key."}
      </p>
      {model && <>
        <p className="text-sm font-medium" role="status">{!active.length ? "Create a key for your first app."
          : active.some(k => k.lastUsedAt) ? "Your device has connected to the Gateway."
          : "Key issued. Enter it once in your app. If already connected, reload this page to update the status."}</p>
        <details className="rounded-md bg-[hsl(var(--fc-bg-soft))] p-3 text-sm">
          <summary className="cursor-pointer font-semibold wrap-anywhere">Starting model: {model} · {initial.models.length} available</summary>
          <ul className="mt-3 max-h-56 space-y-2 overflow-y-auto">
            {initial.models.map((m, i) => <li key={i} className="wrap-anywhere">
              <span className="font-medium">{m.name}</span>{m.preferred && " (default)"}
              <p className="text-xs text-[hsl(var(--fc-fg-secondary))]">{m.source}{m.locked && ` · Reasoning locked: ${m.locked}`}</p>
            </li>)}
          </ul>
          {initial.models.length > 1 && <p className="mt-3 text-xs">Change models in your app without starting a new chat. Your next message may send earlier context to the selected provider.</p>}
        </details>
      </>}
      <ul className="divide-y divide-[hsl(var(--fc-bg-tertiary))] text-sm">
        {keys.map(key => {
          const expired = key.expiresAt && new Date(key.expiresAt) <= new Date();
          return <li key={key.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0 wrap-anywhere">
              <strong>{key.label}</strong> <span className="fc-chip fc-chip-muted">{key.id}</span>
              <p className="mt-1 text-xs text-[hsl(var(--fc-fg-secondary))]">
                {key.lastUsedAt ? `Last used ${new Date(key.lastUsedAt).toLocaleDateString()}` : "Not used yet"}.{" "}
                {key.revokedAt ? "Revoked" : key.expiresAt ? `${expired ? "Expired" : "Expires"} ${new Date(key.expiresAt).toLocaleDateString()}` : "No expiration"}
              </p>
            </div>
            {!key.revokedAt && !expired && <button type="button" className="fc-btn fc-btn-sm fc-btn-danger"
              aria-label={`Revoke ${key.label}`} onClick={() => setDialog(key)}>Revoke</button>}
          </li>;
        })}
      </ul>
      {dialog && <KeyDialog revoke={dialog === "new" ? null : dialog} update={setKeys} close={() => setDialog(null)} />}
    </div>
  );
}

function KeyDialog({ revoke, update, close }: { revoke: Key | null; update: (keys: Key[]) => void; close: () => void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [secret, setSecret] = useState("");
  const [show, setShow] = useState(false);
  const [copied, setCopied] = useState(false);
  // Do not restore a one-time secret from the browser's back/forward cache.
  useEffect(() => {
    window.addEventListener("pagehide", close);
    return () => window.removeEventListener("pagehide", close);
  }, [close]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      if (revoke) {
        const result = await request<{ keys: Key[] }>(url, "DELETE", { id: revoke.id });
        update(result.keys);
        close();
      } else {
        const expiry = form.get("expiry");
        const result = await request<{ key: string; keys: Key[] }>(url, "POST", {
          label: form.get("label"), expiresAt: expiry ? new Date(`${expiry}T23:59:59.999`).toISOString() : null,
        });
        update(result.keys);
        setSecret(result.key);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update this device.");
    } finally {
      setPending(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(secret);
      setError("");
      setCopied(true);
    } catch {
      setCopied(false);
      setError("Clipboard unavailable. Show the key and copy it manually.");
    }
  }

  return (
    <GatewayDialog title={secret ? "Connect your device" : revoke ? "Revoke device key?" : "New device key"}
      pending={pending} close={close}>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {secret ? <>
        <p role="status">This key is shown only once. Keep this window open until the app connects. Never share the key or paste it into chat.</p>
        <ol className="list-decimal space-y-1 pl-5">
          <li>In FlatCoworker or FlatCode, choose <strong>FlatClaw Gateway</strong>.</li>
          <li>Enter the Portal address below, then paste the key in the device key field.</li>
          <li>Select your FlatCrate to use the accounts you connected here.</li>
        </ol>
        <label className="block">Portal address
          <input className="fc-input mt-1" readOnly value={window.location.origin} onFocus={event => event.target.select()} />
        </label>
        {show && <label className="block">Device key
          <textarea className="fc-input mt-1 font-mono text-xs break-all" rows={3} autoComplete="off" spellCheck={false}
            readOnly value={secret} onFocus={event => event.target.select()} />
        </label>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="fc-btn fc-btn-secondary" onClick={() => setShow(!show)}>{show ? "Hide" : "Show"} key</button>
          <button type="button" className="fc-btn fc-btn-primary" onClick={copy}><Copy aria-hidden size={15} />{copied ? "Copied" : "Copy key"}</button>
          <button type="button" className="fc-btn fc-btn-secondary" onClick={close}>Done</button>
        </div>
      </> : <form onSubmit={submit}>
        <fieldset className="min-w-0 space-y-4" disabled={pending}>
          {revoke ? <p className="wrap-anywhere"><strong>{revoke.label}</strong> ({revoke.id}) will lose access on its next request. This cannot be undone.</p> : <>
            <label className="block">Device name
              <input className="fc-input mt-1" name="label" placeholder="Work laptop" required maxLength={80} autoComplete="off" />
            </label>
            <label className="block">Expiration date (optional, end of day)
              <input className="fc-input mt-1" name="expiry" type="date" />
            </label>
          </>}
          <div className="flex justify-end gap-2">
            <button type="button" className="fc-btn fc-btn-secondary" onClick={close}>Cancel</button>
            <button className={`fc-btn ${revoke ? "fc-btn-danger" : "fc-btn-primary"}`}>{pending ? "Saving..." : revoke ? "Revoke key" : "Create key"}</button>
          </div>
        </fieldset>
      </form>}
    </GatewayDialog>
  );
}
