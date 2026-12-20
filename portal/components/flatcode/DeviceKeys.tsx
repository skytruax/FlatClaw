import { useState, type FormEvent } from "react";
import { Copy, KeyRound, Monitor, Plus } from "lucide-react";
import { ErrorMessage, GatewayDialog, Heading, request } from "./GatewayUI";

export interface DeviceKey {
  id: string;
  label: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  lastPanel: string | null;
  revokedAt: string | null;
}

export function keyExpired(key: DeviceKey) {
  return key.expiresAt !== null && new Date(key.expiresAt) <= new Date();
}

function date(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

interface KeyActions {
  url: string;
  refresh: () => Promise<void>;
}

function KeyDialog({ url, refresh, close, revoke }: KeyActions & { close: () => void; revoke: DeviceKey | null }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [secret, setSecret] = useState("");
  const [copied, setCopied] = useState<"address" | "key" | null>(null);
  const [revoked, setRevoked] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      if (revoke) {
        await request(url, "DELETE", { id: revoke.id });
        setRevoked(true);
      } else {
        const label = String(form.get("label")).trim();
        const expiry = form.get("expiry");
        const end = expiry ? new Date(`${expiry}T23:59:59.999`) : null;
        if (!label) throw new Error("Enter a name for the device.");
        if (end && !(end > new Date())) throw new Error("Choose today or a later date.");
        const result = await request<{ key: string }>(url, "POST", { label, expiresAt: end?.toISOString() ?? null });
        setSecret(result.key);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update this key.");
      setPending(false);
      return;
    }

    // A failed list refresh must not hide the only copy of a newly issued key.
    try {
      await refresh();
      if (revoke) close();
    } catch (err) {
      setError(`Refresh the device list. ${err instanceof Error ? err.message : "The list could not be loaded."}`);
    } finally {
      setPending(false);
    }
  }

  async function copy(field: "address" | "key") {
    try {
      await navigator.clipboard.writeText(field === "key" ? secret : window.location.origin);
      setCopied(field);
    } catch {
      setCopied(null);
      setError(`Clipboard unavailable. Select the ${field} and copy it manually.`);
    }
  }

  return (
    <GatewayDialog title={secret ? "Copy your device key" : revoked ? "Key revoked" : revoke ? "Revoke device key?" : "New device key"}
      pending={pending} close={close}>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {secret || revoked ? (
        <>
          {secret && <>
            <p role="status">This key is shown only once. Share it securely with the device owner. Enter the Portal address and key in FlatCode or FlatCoworker to connect to FlatClaw Gateway.</p>
            <label className="block">Portal address
              <input className="fc-input mt-1" readOnly value={window.location.origin} onFocus={(e) => e.target.select()} />
            </label>
            <label className="block">Device key
              <textarea className="fc-input mt-1 font-mono text-xs break-all" rows={3}
                readOnly value={secret} spellCheck={false} autoComplete="off" onFocus={(e) => e.target.select()} />
            </label>
          </>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="fc-btn fc-btn-secondary" disabled={pending} onClick={close}>Done</button>
            {secret && <button type="button" className="fc-btn fc-btn-secondary" onClick={() => copy("address")}>
              <Copy size={15} aria-hidden /> {copied === "address" ? "Address copied" : "Copy address"}
            </button>}
            {secret && <button type="button" className="fc-btn fc-btn-primary" onClick={() => copy("key")}>
              <Copy size={15} aria-hidden /> {copied === "key" ? "Key copied" : "Copy key"}
            </button>}
          </div>
        </>
      ) : (
        <form onSubmit={save}>
          <fieldset disabled={pending} className="min-w-0 space-y-4">
            {revoke ? <p className="wrap-anywhere">
              <strong>{revoke.label}</strong> (ID: {revoke.id}) will lose access on its next request. This cannot be undone.
            </p> : <>
              <p>Use one key per installation of FlatCode or FlatCoworker.</p>
              <label className="block">Device name
                <input name="label" required maxLength={80} autoComplete="off" placeholder="Work laptop" className="fc-input mt-1" />
              </label>
              <label className="block">Expiration date (optional)
                <input name="expiry" type="date" className="fc-input mt-1" />
                <span className="mt-1 block text-xs text-[hsl(var(--fc-fg-secondary))]">Expires at the end of the day in your time zone. Leave blank for no expiration.</span>
              </label>
            </>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="fc-btn fc-btn-secondary" onClick={close}>Cancel</button>
              <button type="submit" className={`fc-btn ${revoke ? "fc-btn-danger" : "fc-btn-primary"}`}>
                {pending ? "Saving..." : revoke ? "Revoke key" : "Create key"}
              </button>
            </div>
          </fieldset>
        </form>
      )}
    </GatewayDialog>
  );
}

export default function DeviceKeys({ keys, enabled, busy, url, refresh }: KeyActions & {
  keys: DeviceKey[];
  enabled: boolean;
  busy: boolean;
}) {
  const [dialog, setDialog] = useState<"new" | DeviceKey | null>(null);
  return (
    <section id="device-keys" className="p-4 @xl:px-6 @xl:py-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3><Heading icon={KeyRound}>Device keys</Heading></h3>
        <button type="button" className="fc-btn fc-btn-secondary" disabled={!enabled || busy} onClick={() => setDialog("new")}>
          <Plus size={16} aria-hidden /> New key
        </button>
      </div>
      {(!enabled || !keys.length) && <p className="mt-2 text-sm text-[hsl(var(--fc-fg-secondary))]">
        {!enabled ? "Enable FlatClaw Gateway and save access before creating a key." : "No device keys yet. Create one per installation."}
      </p>}
      <div className="mt-3 divide-y divide-[hsl(var(--fc-bg-tertiary))]">
        {keys.map((key) => {
          const expired = keyExpired(key);
          const inactive = key.revokedAt || expired;
          return (
          <div key={key.id} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 py-3 text-[13px] text-[hsl(var(--fc-fg-secondary))] last:pb-1 @3xl:grid-cols-[1fr_1fr_1fr_auto]">
            <div className="flex items-center gap-2.5 text-sm font-semibold text-[hsl(var(--fc-fg-primary))] wrap-anywhere">
              <Monitor size={17} aria-hidden className="shrink-0 text-[hsl(var(--fc-fg-secondary))]" />
              <div title={`Key ID: ${key.id}`}>{key.label} {key.lastPanel && <span className="fc-chip fc-chip-muted ml-1">v{key.lastPanel}</span>}</div>
            </div>
            <div className="col-span-2 flex items-center gap-2 @3xl:col-span-1" title={key.lastUsedAt ? new Date(key.lastUsedAt).toLocaleString() : undefined}>
              <span className={"size-2 shrink-0 rounded-full " + (inactive || !enabled ? "bg-[hsl(var(--fc-fg-muted))]" : "bg-emerald-500")} />
              {key.lastUsedAt ? `Last used ${date(key.lastUsedAt)}` : "Not used yet"}
            </div>
            <span className="col-span-2 @3xl:col-span-1">{key.revokedAt ? `Revoked ${date(key.revokedAt)}` :
              key.expiresAt ? `${expired ? "Expired" : "Expires"} ${date(key.expiresAt)}` : "No expiration"}</span>
            <div className="col-start-2 row-start-1 @3xl:col-start-auto @3xl:row-start-auto">
              {!inactive && <button type="button" className="fc-btn fc-btn-sm fc-btn-danger" aria-label={`Revoke ${key.label}`}
                disabled={busy} onClick={() => setDialog(key)}>Revoke</button>}
            </div>
          </div>
          );
        })}
      </div>
      {dialog && <KeyDialog revoke={dialog === "new" ? null : dialog} url={url} refresh={refresh} close={() => setDialog(null)} />}
    </section>
  );
}
