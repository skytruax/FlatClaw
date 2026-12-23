"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ProviderLink } from "./ProviderLink";
import Switch from "./Switch";

/**
 * Generic per-user services panel. Renders one card per registered managed
 * MCP service, with a plugin-driven credential form (fields come from the
 * service descriptor in `lib/openclaw/services/<svc>.plugin.ts`).
 *
 * The admin (or the user themselves, where allowed) connects / rotates /
 * disconnects each service through the same UX, no per-service component
 * code.
 */

type FieldType = "text" | "secret" | "url" | "number" | "boolean";

interface FieldSpec {
  name: string;
  label: string;
  placeholder?: string;
  type: FieldType;
  required?: boolean;
  defaultValue?: string | number | boolean;
  help?: string;
}

interface ServiceStatus {
  connected: boolean;
  identity?: string | null;
  updatedAt?: number | null;
  lastUsedAt?: number | null;
  meta?: Record<string, unknown> | null;
}

interface BrowserAuth {
  kind: "oauth";
  provider: string;
  providerLabel: string;
  scopes: string[];
  appConfigured: boolean;
}

type ServiceAuth = BrowserAuth | { kind: "form"; fields: FieldSpec[]; browserAuth?: BrowserAuth };

interface ServiceDescriptor {
  service: string;
  label: string;
  emoji: string | null;
  description: string;
  setupUrl?: string;
  auth: ServiceAuth;
  status: ServiceStatus;
  administratorManaged: boolean;
  ownerOnly: boolean;
  requiresAssignment: boolean;
  crateOnly: boolean;
  tenantEnabled: boolean;
}

type ServiceList = { ok: true; isAdmin: boolean; services: ServiceDescriptor[] } | { error: string };

// Keep the same provider destination on the card and beside its password input.
function personalCredential(service: string) {
  switch (service) {
    case "jira": return {
      field: "apiToken", name: "API token", label: "Atlassian API token (without scopes)",
      link: <ProviderLink to="atlassianTokens">Manage Atlassian API tokens</ProviderLink>,
      summary: "Use browser sign-in and select one Atlassian Cloud site for Jira and Confluence. For an existing token, enter the site and matching account email.",
      help: "The legacy form accepts an unscoped API token only. Prefer browser sign-in for new connections.",
      setup: "/admin/settings/oauth-apps#oauth-jira",
    };
    case "fireflies": return {
      field: "apiKey", name: "API key", label: "Fireflies API key",
      link: <ProviderLink to="firefliesKey">Get your Fireflies API key</ProviderLink>,
      summary: "With an API key, Portal can only read meetings, transcripts and summaries.",
      help: "Copy your own key from Integrations → Fireflies API, not an OAuth client secret.",
      setup: "/admin/settings/oauth-apps#oauth-fireflies",
    };
    case "slack": return {
      field: "userToken", name: "user token", label: "Slack User OAuth Token (xoxp-)",
      link: <ProviderLink to="slackApps">Find your user token in Slack apps</ProviderLink>,
      summary: "For limited reads only, use a personal user token, not a bot token.",
      help: "In OAuth & Permissions, add User Token Scopes as needed (channels:read, channels:history, groups:read, groups:history, search:read). Install the app and copy the User OAuth Token (xoxp-), not the bot token (xoxb-).",
      setup: "/admin/settings/oauth-apps#oauth-slack",
    };
    case "figma": return {
      field: "accessToken", name: "personal token", label: "Figma personal access token",
      link: <ProviderLink to="figmaTokens">How to manage Figma personal tokens</ProviderLink>,
      summary: "Find personal access tokens in Figma Settings → Security.",
      help: "Under Personal access tokens, select Generate new token. For basic reads include current_user:read, file_content:read and file_comments:read.",
      setup: "/admin/settings/oauth-apps#oauth-figma",
    };
  }
}

// Only display local copy, never provider error text, URLs or credentials.
function googleSignInHelp(reason: string | null) {
  switch (reason) {
    case "denied": return "Google access was declined. Start again if you want to connect.";
    case "permissions": return "Some required Google permissions were missing. Review and allow all requested permissions to connect.";
    case "offline": return "Google did not grant offline access. Remove this app from your Google Account connections and sign in again.";
    case "identity": return "Google could not verify your email. Sign in with a verified Google account.";
    case "expired": return "The Google sign-in expired. Start again in the same browser with cookies enabled.";
    case "changed": return "Your connection or team access changed during sign-in. Reload and check your FlatCrate access.";
    case "policy": return "Your organization restricted this Google app. Ask your Workspace administrator to review access.";
    case "setup": return "Ask your administrator to check the Google Web client, redirect URI, audience and enabled APIs.";
    default: return "Could not finish Google sign-in. Retry, or ask your administrator to check the OAuth app and client secret.";
  }
}

async function loadServices(endpoint: string, signal?: AbortSignal): Promise<ServiceList> {
  const res = await fetch(endpoint, { cache: "no-store", signal, redirect: "error" });
  return res.json();
}

export default function ServicesPanel({ userId, memberTeams }: { userId: string; memberTeams?: Record<string, string[]> }) {
  const member = memberTeams !== undefined;
  const selections = memberTeams ? JSON.stringify(memberTeams) : "";
  const query = useSearchParams();
  const endpoint = `/api/portal/users/${encodeURIComponent(userId)}/services${member ? "?member=1" : ""}`;
  const [data, setData] = useState<ServiceList | null>(null);
  const failed = () => setData({ error: "Could not reach the Portal. Reload to try again." });

  useEffect(() => {
    let request: AbortController;
    function refresh() {
      request?.abort();
      request = new AbortController();
      const { signal } = request;
      void loadServices(endpoint, signal).then(
        (result) => { if (!signal.aborted) setData(result); },
        () => { if (!signal.aborted) failed(); },
      );
    }
    refresh();
    if (member) window.addEventListener("focus", refresh);
    return () => {
      request.abort();
      window.removeEventListener("focus", refresh);
    };
  }, [endpoint, member, selections]);

  if (data && "error" in data) {
    return (
      <div className="rounded bg-red-50 text-red-700 text-xs px-3 py-2">
        Failed to load services: {data.error}
      </div>
    );
  }
  if (!data) {
    return (
      <div className="text-xs text-[hsl(var(--fc-fg-muted))]">
        Loading services…
      </div>
    );
  }
  const services = data.services.filter((s) => !memberTeams || Object.hasOwn(memberTeams, s.service));
  const googleMissing = !services.some(s => s.service === "google");

  return (
    <div className="space-y-3">
      {query.get("oauth_error") === "google" && <p className="fc-card p-3 text-xs text-red-700" role="alert">
        {googleSignInHelp(query.get("oauth_reason"))}
      </p>}
      {query.get("oauth_saved") === "google" && <p className="fc-card p-3 text-xs" role="status">
        Google authorization saved. An administrator must check the tenant switch and your agent setup before tools are available.
      </p>}
      {googleMissing && memberTeams?.google && <p className="fc-card p-3 text-xs">
        Google sign-in is unavailable. Ask your administrator to check service visibility and your FlatCrate access.
      </p>}
      {googleMissing && data.isAdmin && !member && <Link className="text-xs underline" href="/admin/settings/oauth-apps#oauth-google">
        Check Google Workspace visibility and OAuth setup
      </Link>}
      {!services.length && !memberTeams?.google && <p className="text-xs text-[hsl(var(--fc-fg-muted))]">
        {member ? "Your administrator manages these connections. No sign-in is available here." : "No services are available here."}
      </p>}
      {member && !!services.length && <div className="space-y-1 text-xs text-[hsl(var(--fc-fg-secondary))]">
        <p className="font-semibold" role="status">
          {services.filter(s => s.status.connected && s.tenantEnabled && !s.status.meta?.reconnectRequired).length} of {services.length} services connected
        </p>
        <p>Open the listed workspace and refresh Connections. Keep your existing device key. Disconnecting an account affects every workspace.</p>
      </div>}
      {services.map((s) => (
        <ServiceCard
          key={`${endpoint}:${s.service}`}
          userId={userId}
          descriptor={s}
          teams={memberTeams?.[s.service]}
          isAdmin={!member && data.isAdmin}
          onChanged={() => loadServices(endpoint).then(setData, failed)}
        />
      ))}
    </div>
  );
}

function ServiceCard({
  userId,
  descriptor,
  teams,
  isAdmin,
  onChanged,
}: {
  userId: string;
  descriptor: ServiceDescriptor;
  teams?: string[];
  isAdmin: boolean;
  onChanged: () => Promise<void>;
}) {
  const [showForm, setShowForm] = useState(false);
  const [pending, startTransition] = useTransition();
  const [opError, setOpError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const base = `/api/portal/users/${encodeURIComponent(userId)}/services/${encodeURIComponent(descriptor.service)}`;
  const suffix = isAdmin ? "" : "?member=1";
  const oauth = `${base}/oauth/start${suffix}`;
  const browser = descriptor.auth.kind === "oauth" ? descriptor.auth : descriptor.auth.browserAuth;
  const usingBrowser = descriptor.auth.kind === "oauth" || descriptor.status.meta?.auth === "oauth";
  const connected = descriptor.status.connected;
  const unavailable = !descriptor.tenantEnabled && (!isAdmin || descriptor.crateOnly);
  const google = descriptor.service === "google";
  const noAccount = descriptor.status.meta?.auth === "none";
  const restriction = noAccount ? "No sign-in required" : descriptor.ownerOnly ? "Account owner connects"
    : descriptor.requiresAssignment ? "Add in FlatCrates first"
    : descriptor.administratorManaged && !isAdmin ? "Managed by your administrator" : null;
  const canEdit = !unavailable && !restriction;
  const credential = descriptor.auth.kind === "form" ? personalCredential(descriptor.service) : undefined;
  const setup = google ? "/admin/settings/oauth-apps#oauth-google" : credential?.setup;
  const fields = descriptor.auth.kind === "form" ? descriptor.auth.fields.map((f) => {
    if (f.type === "secret" && f.name === credential?.field) {
      return { ...f, label: credential.label, help: credential.help };
    }
    if (descriptor.service === "jira" && f.name === "workspaceUrl") {
      return { ...f, label: "Jira Cloud site URL", help: "Use https://example.atlassian.net without /jira, /wiki or an issue path." };
    }
    if (descriptor.service === "jira" && f.name === "email" && f.type === "text") {
      return { ...f, type: "email" as const, help: "Enter the Atlassian account email that created the token. Paste the token in the next field." };
    }
    return f;
  }) : [];

  const submitConnect = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (descriptor.auth.kind !== "form") return;
    setOpError(null);
    setSaved(false);
    const fd = new FormData(e.currentTarget);
    const payload: Record<string, unknown> = {};
    for (const f of descriptor.auth.fields) {
      const raw = fd.get(f.name);
      if (f.type === "boolean") {
        payload[f.name] = raw === "on" || raw === "true";
      } else if (raw !== null && raw !== "") {
        payload[f.name] = raw;
      }
    }
    for (const input of e.currentTarget.querySelectorAll<HTMLInputElement>('input[type="password"]')) input.value = "";
    startTransition(async () => {
      const res = await fetch(
        base + suffix,
        {
          method: "POST", redirect: "error", cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      ).catch(() => null);
      if (!res) return setOpError("Could not confirm the save. Reload the Portal and check the connection before trying again.");
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        provisionError?: string | null;
        note?: string | null;
      };
      if (!res.ok || !data.ok) {
        setOpError(res.status === 400
          ? `Credentials not saved. ${data.error ?? "Check the required fields and permissions."}`
          : data.error ?? `Could not confirm the save (HTTP ${res.status}). Reload and check the connection.`);
        return;
      }
      // Even on `ok:true` the provision step can have failed (credentials
      // saved but per-user MCP not registered). Surface that as an error
      // so the admin doesn't think they're done.
      if (data.provisionError) {
        setOpError(data.note ?? data.provisionError);
        await onChanged();
        return;
      }
      setShowForm(false);
      await onChanged();
      setSaved(true);
    });
  };

  const disconnect = async () => {
    if (teams && !window.confirm(`Disconnect ${descriptor.label} from your account? This affects both apps and every team that uses this connection.`)) return;
    setOpError(null);
    setSaved(false);
    startTransition(async () => {
      const res = await fetch(
        base + suffix,
        { method: "DELETE", redirect: "error", cache: "no-store" },
      ).catch(() => null);
      if (!res) return setOpError("Could not reach the Portal.");
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setOpError(data.error ?? `HTTP ${res.status}`);
        return;
      }
      setShowForm(false);
      await onChanged();
    });
  };

  const toggleTenant = async (enabled: boolean) => {
    setOpError(null);
    setSaved(false);
    startTransition(async () => {
      const res = await fetch(
        `/api/portal/services/${descriptor.service}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled }),
        },
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setOpError(data.error ?? `HTTP ${res.status}`);
        return;
      }
      await onChanged();
    });
  };

  const credentialsSavedNotProvisioned =
    descriptor.status.connected && !descriptor.tenantEnabled;

  return (
    <div className="fc-card min-w-0 scroll-mt-24 wrap-anywhere p-4" id={`connection-${descriptor.service}`}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="w-8 h-8 rounded-full bg-[hsl(var(--fc-bg-tertiary))] flex items-center justify-center text-base shrink-0">
          {descriptor.emoji ?? "🔌"}
        </div>
        <div className="flex-1 min-w-[min(100%,12rem)] break-words">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-sm font-semibold">{descriptor.label}</h3>
            {!isAdmin && !descriptor.tenantEnabled && <span className="text-xs">Off for this Portal</span>}
          </div>
          {teams && <p className="mt-1 text-xs text-[hsl(var(--fc-fg-secondary))] wrap-anywhere">{teams.join(", ")}</p>}
          {teams && !noAccount ? <details className="mt-1.5 text-xs text-[hsl(var(--fc-fg-secondary))]">
            <summary className="cursor-pointer">What this connection can do</summary>
            <p className="mt-1 leading-relaxed">{descriptor.description}</p>
          </details> : <p className="text-xs text-[hsl(var(--fc-fg-muted))] mt-0.5">{descriptor.description}</p>}
          {browser && (google || isAdmin || (!browser.appConfigured && (!connected || usingBrowser))) && <div className="mt-2 space-y-1 text-xs leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
            {!browser.appConfigured && <p>Browser sign-in is not configured.{!isAdmin && (canEdit && credential
              ? ` You can use your ${descriptor.label} ${credential.name} instead.`
              : " Ask your administrator to set it up.")}</p>}
            {isAdmin && setup && <Link className="underline" href={setup}>{browser.providerLabel} OAuth setup and callback</Link>}
            {google && !descriptor.tenantEnabled && <p>{isAdmin ? "The tenant switch is off. Members cannot sign in."
              : "Ask your administrator to turn on Enabled for Google Workspace in Settings. Visibility and team permissions are separate."}</p>}
            {google && canEdit && browser.appConfigured && <p>
              {descriptor.status.meta?.reconnectRequired ? "Reconnect to grant the current permissions. " : ""}
              {connected ? "Signing in again replaces the Google account for all your teams."
                : "Choose your Google account and review all requested permissions. Portal uses offline access for your approved tools across teams."}
            </p>}
          </div>}
          {descriptor.status.connected ? (
            <div className="text-xs mt-1.5">
              <span
                className={
                  descriptor.tenantEnabled
                    ? "text-[hsl(var(--brand-accent))]"
                    : "text-amber-600"
                }
              >
                ●
              </span>{" "}
              <span className="font-medium">
                {noAccount ? descriptor.tenantEnabled ? "Ready" : "Disabled" : usingBrowser ? "Authorization saved" : credential ? `${credential.label} saved` :
                  descriptor.status.meta?.verified === false ? "Key saved, not verified. Check with your first request." : "Credentials saved"}
              </span>
              {descriptor.status.identity && (
                <span className="text-[hsl(var(--fc-fg-muted))]">
                  {" "}
                  as <span className="font-mono">{descriptor.status.identity}</span>
                </span>
              )}
              {!google && credentialsSavedNotProvisioned && (
                <div className="text-[10px] text-amber-600 mt-0.5">
                  This service is disabled. Ask an administrator to enable it.
                </div>
              )}
            </div>
          ) : (
            <div className="text-xs mt-1.5 text-[hsl(var(--fc-fg-muted))]">
              {descriptor.status.meta?.unavailable ? "Status unavailable" : "Not connected"}
            </div>
          )}
        </div>
        <div className="flex max-w-full flex-col gap-2 items-start sm:items-end">
          {isAdmin && (
            <div
              className="flex items-center gap-1.5"
              title={
                descriptor.tenantEnabled
                  ? "On: provisions a per-user MCP for every user with creds saved. Toggle off to deprovision all of them."
                  : "Off: nobody sees this service yet. Toggle on once you're ready to expose it tenant-wide."
              }
            >
              <span className="text-[10px] uppercase tracking-wide text-[hsl(var(--fc-fg-muted))]">
                tenant
              </span>
              <Switch
                checked={descriptor.tenantEnabled}
                onChange={(next) => toggleTenant(next)}
                disabled={pending}
              />
            </div>
          )}
          {restriction ? (
            <span className="text-xs text-[hsl(var(--fc-fg-secondary))]">{restriction}</span>
          ) : (
            <>
              {canEdit && browser?.appConfigured && (
                <a
                  href={pending ? undefined : oauth}
                  aria-disabled={pending}
                  className="fc-btn fc-btn-sm fc-btn-primary max-w-full whitespace-normal"
                >
                  {connected && usingBrowser ? "Reconnect" : "Connect"} with {browser.providerLabel}
                </a>
              )}
              {canEdit && descriptor.auth.kind === "form" && (
                <button
                  type="button"
                  onClick={() => { setSaved(false); setShowForm((v) => !v); }}
                  disabled={pending}
                  aria-expanded={showForm}
                  className={connected || browser?.appConfigured
                    ? "text-xs text-[hsl(var(--fc-fg-secondary))] hover:underline disabled:opacity-50"
                    : "fc-btn fc-btn-sm fc-btn-primary disabled:opacity-70"}
                >
                  {showForm ? "Cancel"
                    : credential ? `${connected && !usingBrowser ? "Manage" : "Use"} ${credential.name}`
                    : browser ? connected && !usingBrowser ? "Replace personal credential" : "Use personal credential"
                    : !connected ? "Connect"
                    : descriptor.auth.fields.some((f) => f.type === "secret") ? "Rotate" : "Edit"}
                </button>
              )}
              {connected && (
                <button
                  type="button"
                  onClick={disconnect}
                  disabled={pending}
                  className="text-xs text-red-600 hover:underline disabled:opacity-50"
                >
                  Disconnect
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {canEdit && credential && (!connected || showForm || descriptor.service === "fireflies" && !usingBrowser) && <p className="mt-2 text-xs leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
        {credential.summary} {credential.link}
      </p>}
      {canEdit && descriptor.setupUrl && (!connected || showForm) && <a className="mt-2 inline-block text-xs underline" target="_blank" rel="noreferrer" href={descriptor.setupUrl}>Set up access at {descriptor.label}</a>}
      {opError && <div role="alert" className="rounded bg-red-50 text-red-700 text-xs px-3 py-2">{opError}</div>}
      {saved && !pending && !opError && connected && descriptor.tenantEnabled && !descriptor.status.meta?.reconnectRequired && (
        <p role="status" className="mt-2 text-xs text-[hsl(var(--fc-fg-secondary))]">
          {descriptor.label} credentials saved. Refresh Connections in the app for the workspace that uses this service.
        </p>
      )}
      {connected && descriptor.auth.kind === "form" && browser && canEdit && (showForm || browser.appConfigured) && (
        <p className="text-xs text-[hsl(var(--fc-fg-secondary))] mt-2">Changing this connection is optional. A new connection replaces the current one{teams ? " for all your teams" : ""}.</p>
      )}
      {showForm && canEdit && descriptor.auth.kind === "form" && (
        <form
          method="post"
          autoComplete="off"
          onSubmit={submitConnect}
          className="mt-3 pt-3 border-t border-[hsl(var(--fc-bg-tertiary))] space-y-3"
        >
          {fields.map((f) => (
            <div key={f.name} className="space-y-1">
              <label htmlFor={`${descriptor.service}-${f.name}`} className="block text-xs font-medium text-[hsl(var(--fc-fg-secondary))]">
                {f.label}
                {f.required !== false && (
                  <span className="text-red-500"> *</span>
                )}
              </label>
              {f.type === "boolean" ? (
                <label className="inline-flex items-center gap-2 text-xs">
                  <input
                  type="checkbox"
                  id={`${descriptor.service}-${f.name}`}
                    name={f.name}
                    defaultChecked={
                      // Prefer the currently-saved value (status.meta) over the
                      // plugin's static default, so editing a connected service
                      // pre-fills with what's in the vault rather than the
                      // factory default — important for role-style configs where
                      // the saved role must show through instead of the default.
                      typeof descriptor.status.meta?.[f.name] === "boolean"
                        ? (descriptor.status.meta?.[f.name] as boolean)
                        : typeof f.defaultValue === "boolean"
                          ? f.defaultValue
                          : true
                    }
                    className="h-3.5 w-3.5 accent-[hsl(var(--brand-accent))]"
                  />
                  <span>{f.help ?? f.label}</span>
                </label>
              ) : (
                <input
                  id={`${descriptor.service}-${f.name}`}
                  name={f.name}
                  type={f.type === "secret" ? "password" : f.type}
                  aria-describedby={f.help ? `${descriptor.service}-${f.name}-help` : undefined}
                  placeholder={f.placeholder}
                  defaultValue={(() => {
                    if (f.type === "secret") return undefined;
                    // Same precedence as above — pre-fill the saved value when
                    // it exists; fall back to the plugin's static default. Skip
                    // for `secret` fields (we never echo a stored secret back
                    // into a form input).
                    const meta = descriptor.status.meta?.[f.name];
                    if (meta !== null && meta !== undefined) {
                      return String(meta);
                    }
                    return f.defaultValue !== undefined
                      ? String(f.defaultValue)
                      : undefined;
                  })()}
                  required={f.required !== false}
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full rounded bg-[hsl(var(--fc-bg-primary))] ring-1 ring-[hsl(var(--fc-bg-tertiary))] px-2 py-1 text-sm font-mono"
                />
              )}
              {f.help && f.type !== "boolean" && (
                <p id={`${descriptor.service}-${f.name}-help`} className="text-xs leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
                  {f.help} {f.type === "secret" && f.name === credential?.field && credential.link}
                </p>
              )}
            </div>
          ))}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={pending}
              className="fc-btn fc-btn-sm fc-btn-primary disabled:opacity-70"
            >
              {pending
                ? "Saving…"
                : connected && browser ? "Replace connection"
                : connected
                  ? descriptor.auth.fields.some((f) => f.type === "secret")
                    ? "Rotate"
                    : "Save"
                  : "Save credentials"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
