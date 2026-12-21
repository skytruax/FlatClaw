"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

/**
 * Inline form for configuring a tenant's OAuth client_id / client_secret /
 * redirect_uri for one service. Posts to PATCH /api/portal/services/<svc>/oauth-app.
 *
 * A secret can only be retained for the same client ID. Never put it in
 * React state, props, a query string or the server response.
 */
export function OauthAppForm({
  service,
  providerLabel,
  clientIdInitial,
  redirectUri,
  saved,
  callbackChanged,
  invalidClient,
}: {
  service: string;
  providerLabel: string;
  clientIdInitial: string;
  redirectUri: string | null;
  saved: boolean;
  callbackChanged: boolean;
  invalidClient: boolean;
}) {
  const router = useRouter();
  const [clientId, setClientId] = useState(clientIdInitial);
  const secret = useRef<HTMLInputElement>(null);
  const requireSecret = !saved || !clientIdInitial || clientId.trim() !== clientIdInitial;
  const [pending, startTransition] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!redirectUri || !secret.current) return;
    const clientSecret = secret.current.value.trim();
    secret.current.value = "";
    setMsg(null);
    setErr(null);
    startTransition(async () => {
      const res = await fetch(`/api/portal/services/${service}/oauth-app`, {
        method: "PATCH", redirect: "error", cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: clientId.trim(),
          clientSecret, redirectUri,
          ...(service === "google" && { clientType: "web" }),
        }),
      }).catch(() => null);
      if (!res) return setErr("Could not reach the Portal.");
      const result = await res.json().catch(() => null);
      if (!res.ok || !result?.configured) {
        return setErr(result?.error ?? "Could not confirm the saved app. Reload and check the configuration.");
      }
      setClientId(clientId.trim());
      setMsg(`${providerLabel} app saved in Portal. ${clientSecret ? "Secret stored." : "Existing secret kept."} Verify the provider setup by signing in.`);
      router.refresh();
    });
  };

  const onDelete = async () => {
    if (
      !window.confirm(
        `Clear the ${providerLabel} OAuth app? New sign-ins and token refreshes will be unavailable until you configure it again.`,
      )
    )
      return;
    setMsg(null);
    setErr(null);
    if (secret.current) secret.current.value = "";
    startTransition(async () => {
      const res = await fetch(`/api/portal/services/${service}/oauth-app`, {
        method: "DELETE", redirect: "error", cache: "no-store",
      }).catch(() => null);
      if (!res) return setErr("Could not reach the Portal.");
      const result = await res.json().catch(() => null);
      if (!res.ok || result?.saved !== false) {
        return setErr(result?.error ?? "Could not confirm removal. Reload and check the configuration.");
      }
      setClientId("");
      setMsg(`${providerLabel} OAuth app config cleared.`);
      router.refresh();
    });
  };

  return (
    <form method="post" autoComplete="off" onSubmit={submit} className="space-y-3">
      {redirectUri ? (
        <div className="space-y-2">
          <label htmlFor={`${service}-redirect`} className="block text-xs font-medium text-[hsl(var(--fc-fg-secondary))]">
            {providerLabel} redirect URI (Portal callback)
          </label>
          <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center">
            <textarea id={`${service}-redirect`} readOnly rows={2} spellCheck={false} value={redirectUri}
              aria-describedby={`${service}-redirect-help`} onFocus={e => e.currentTarget.select()}
              className="field-sizing-content w-full min-w-0 break-all rounded bg-[hsl(var(--fc-bg-primary))] ring-1 ring-[hsl(var(--fc-bg-tertiary))] px-2 py-1 text-xs font-mono" />
            <button type="button" className="fc-btn fc-btn-sm fc-btn-secondary" onClick={async () => {
              try {
                await navigator.clipboard.writeText(redirectUri);
                setMsg("Redirect URI copied.");
              } catch {
                setMsg("Select the redirect URI and copy it manually.");
              }
            }}>Copy URI</button>
          </div>
          <p id={`${service}-redirect-help`} className="text-xs leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
            Copy this entire URI exactly, without a trailing slash. Saving here does not register it with {providerLabel}.
          </p>
          {callbackChanged && <p role="alert" className="text-xs text-amber-800">The saved callback differs. Register this exact URI with {providerLabel}, then update the app here.</p>}
        </div>
      ) : <p role="alert" className="text-xs text-amber-800">Set PORTAL_PUBLIC_URL to the public HTTPS origin of this Portal. HTTP is only allowed on localhost.</p>}
      <div className="space-y-1">
        <label htmlFor={`${service}-client-id`} className="block text-[11px] text-[hsl(var(--fc-fg-muted))]">
          {service === "google" ? "Web application client ID" : "Client ID"}
          <span className="text-red-500"> *</span>
        </label>
        <input
          id={`${service}-client-id`}
          type="text"
          value={clientId}
          onChange={(e) => {
            setClientId(e.target.value);
            setMsg(null);
            setErr(null);
          }}
          placeholder={service === "google" ? "123456-example.apps.googleusercontent.com" : "OAuth client ID"}
          required
          disabled={pending || !redirectUri}
          spellCheck={false}
          autoComplete="off"
          className="w-full rounded bg-[hsl(var(--fc-bg-primary))] ring-1 ring-[hsl(var(--fc-bg-tertiary))] px-2 py-1 text-sm font-mono"
        />
        {invalidClient && <p role="alert" className="text-xs text-amber-800">The stored Google client ID is invalid. Enter the Web application ID and matching secret.</p>}
        {service === "google" && requireSecret && saved && <p className="text-xs">Disconnect existing Google accounts before changing the client ID.</p>}
      </div>
      <div className="space-y-1">
        <label htmlFor={`${service}-secret`} className="block text-[11px] text-[hsl(var(--fc-fg-muted))]">
          Client Secret
          {!requireSecret ? (
            <span className="ml-1 text-[hsl(var(--fc-fg-muted))]">
              (leave blank to keep existing)
            </span>
          ) : (
            <span className="text-red-500"> *</span>
          )}
        </label>
        <input
          ref={secret}
          id={`${service}-secret`}
          type="password"
          placeholder={requireSecret ? "Matching OAuth client secret" : "Already configured"}
          autoComplete="off"
          required={requireSecret}
          disabled={pending || !redirectUri}
          className="w-full rounded bg-[hsl(var(--fc-bg-primary))] ring-1 ring-[hsl(var(--fc-bg-tertiary))] px-2 py-1 text-sm font-mono"
        />
      </div>

      {msg && (
        <div role="status" className="rounded bg-[hsl(var(--brand-accent))/0.12] text-[hsl(var(--brand-accent))] text-xs px-3 py-2">
          {msg}
        </div>
      )}
      {err && (
        <div role="alert" className="rounded bg-red-50 text-red-700 text-xs px-3 py-2">
          {err}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          {saved && (
            <button
              type="button"
              onClick={onDelete}
              disabled={pending}
              className="text-xs text-red-600 hover:underline disabled:opacity-50"
            >
              Clear config
            </button>
          )}
        </div>
        <button
          type="submit"
          disabled={pending || !redirectUri}
          className="fc-btn fc-btn-sm fc-btn-primary disabled:opacity-70"
        >
          {pending
            ? "Saving…"
            : saved
              ? "Update"
              : `Configure ${providerLabel}`}
        </button>
      </div>
    </form>
  );
}
