import { headers } from "next/headers";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth/guards";
import { PageHeader } from "@/components/shell/PageHeader";
import "@/lib/openclaw/services";
import { isServiceEnabled, isServiceHidden, listManagedMcpServices } from "@/lib/openclaw/managed-mcp";
import { browserAppStatus, browserAuth } from "@/lib/credentials/oauth-browser";
import { OauthAppForm } from "@/components/services/OauthAppForm";
import { ProviderLink } from "@/components/services/ProviderLink";

export const dynamic = "force-dynamic";

export default async function OauthAppsPage() {
  await requireAdmin();
  // Let the callback helper use the same origin rules as the API, including
  // loopback development. No usable fallback if the origin is missing.
  const request = new Request("http://portal.invalid", { headers: await headers() });
  const [enabled, hidden] = await Promise.all([isServiceEnabled("google"), isServiceHidden("google")]);

  const services = listManagedMcpServices().flatMap((svc) => {
    const oauth = browserAuth(svc);
    return oauth ? [{ svc, oauth }] : [];
  });
  const tiles = await Promise.all(
    services.map(async ({ svc, oauth }) => {
      const status = await browserAppStatus(request, svc.service);
      return {
        service: svc.service,
        label: svc.label,
        emoji: svc.emoji ?? null,
        description: svc.description,
        providerLabel: oauth.providerLabel,
        scopes: oauth.scopes,
        status,
      };
    }),
  );

  return (
    <>
      <PageHeader
        eyebrow="Admin"
        title="OAuth applications"
        description="Register each callback with the provider, then save the app here. An app enables browser sign-in. Members still need access to the integration and must authorize their own accounts."
      />
      <div className="mx-auto max-w-4xl space-y-4 wrap-anywhere p-4 sm:p-6">

      {tiles.length === 0 ? (
        <div className="fc-card p-4 text-sm text-[hsl(var(--fc-fg-muted))]">
          No OAuth-based services are registered. Services that use only personal
          credentials do not need an OAuth app here.
        </div>
      ) : (
        tiles.map((t) => (
          <div
            key={t.service}
            id={`oauth-${t.service}`}
            className="fc-card scroll-mt-4 p-4"
          >
            <div className="flex items-start gap-3">
              <div className="w-8 h-8 rounded-full bg-[hsl(var(--fc-bg-tertiary))] flex items-center justify-center text-base shrink-0">
                {t.emoji ?? "🔐"}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-sm font-medium">{t.label}</h2>
                  <span className="text-[10px] font-mono text-[hsl(var(--fc-fg-muted))]">
                    {t.service}
                  </span>
                  {t.status.configured ? (
                    <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded text-[hsl(var(--brand-accent))] bg-[hsl(var(--brand-accent))/0.12]">
                      configured in Portal
                    </span>
                  ) : (
                    <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded text-amber-600 bg-amber-50">
                      {t.status.saved ? "check configuration" : "not configured"}
                    </span>
                  )}
                </div>
                <p className="text-xs text-[hsl(var(--fc-fg-muted))] mt-0.5">
                  {t.description}
                </p>
                {t.service === "google" && (
                  <div className="mt-3 space-y-2 text-xs leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
                    <h3 className="font-semibold">Set up Google sign-in</h3>
                    <ol className="list-decimal space-y-1 pl-4">
                      <li>In one <ProviderLink to="googleApis">Google Cloud project</ProviderLink>,
                        enable the Gmail, Calendar, Drive, Docs, Sheets, Slides, Forms, Chat, Tasks and People APIs. Configure the Chat app for user access.</li>
                      <li>In <ProviderLink to="googleAuth">Google Auth Platform</ProviderLink>,
                        configure branding, audience and the scopes below. Add test users if testing. Restricted scopes may need Workspace admin approval and Google verification.</li>
                      <li>In <ProviderLink to="googleClients">Google Cloud → Clients</ProviderLink>, open the <strong>Web application</strong> matching the client ID below or create one if needed.
                        Under <strong>Authorized redirect URIs</strong> (not JavaScript origins), add the exact URI below and save in Google Cloud, even if Portal already shows configured.</li>
                      <li>In <Link className="underline" href="/admin/settings#service-google">Settings → Google Workspace</Link>, turn on both Visible ({hidden ? "off" : "on"}) and Enabled ({enabled ? "on" : "off"}). Saving this app does not change either setting.</li>
                      <li>Grant each member Google access in <Link className="underline" href="/admin/flatcrates">FlatCrates</Link>. Each signs in separately under
                        {" "}<Link className="underline" href="/me/flatcrates#connections">Personal connections</Link> using Connect with Google.</li>
                    </ol>
                    <p>If Google reports <code>redirect_uri_mismatch</code>, check the client type, URL and trailing slash. External apps in Testing may need sign-in again after seven days.</p>
                  </div>
                )}
                {t.service === "jira" && <p className="mt-2 text-xs leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
                  In the <ProviderLink to="atlassianApps">Atlassian developer console</ProviderLink>, configure an OAuth 2.0 (3LO) app for Jira and Confluence Cloud.
                  Add the callback below, select the listed scopes, and enable sharing for your members. Use resource-level consent and select one site containing both products.
                </p>}
                {t.service === "slack" && <p className="mt-2 text-xs leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
                  In <ProviderLink to="slackApps">Slack apps</ProviderLink>, use an internal or Marketplace app enabled for MCP and PKCE.
                  Under <strong>OAuth &amp; Permissions → Redirect URLs</strong>, add the exact URI below and save. Add the listed scopes as user scopes, not bot scopes.
                </p>}
                {t.service === "figma" && <p className="mt-2 text-xs leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
                  Open the REST OAuth app in <ProviderLink to="figmaApps">Figma My Apps</ProviderLink>. Under <strong>OAuth credentials → Add a redirect URL</strong>,
                  save the exact URI below. Select the listed OAuth scopes. Variables require Enterprise.
                </p>}
                {t.service === "fireflies" && <p className="mt-2 text-xs leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
                  See <ProviderLink to="firefliesMcp">Fireflies MCP setup</ProviderLink>. Ask your integration administrator to register the exact URI below and the listed scopes for a client that supports <code>client_secret_post</code>.
                  Use the client ID and secret returned by Fireflies. Track the secret expiration and rotate it before expiry. An existing personal API key remains usable until the member replaces it.
                </p>}
                <details className="text-xs mt-2 text-[hsl(var(--fc-fg-muted))]">
                  <summary className="cursor-pointer hover:text-[hsl(var(--fc-fg-secondary))]">
                    Required scopes ({t.scopes.length})
                  </summary>
                  <ul className="mt-1 ml-3 font-mono text-[10px] space-y-0.5 text-[hsl(var(--fc-fg-secondary))]">
                    {t.scopes.map((s) => (
                      <li key={s} className="break-all">
                        {s}
                      </li>
                    ))}
                  </ul>
                </details>
              </div>
            </div>
            <div className="mt-3 pt-3 border-t border-[hsl(var(--fc-bg-tertiary))]">
              <OauthAppForm
                service={t.service}
                providerLabel={t.providerLabel}
                clientIdInitial={t.status.clientId ?? ""}
                redirectUri={t.status.redirectUri}
                saved={t.status.saved}
                callbackChanged={t.status.callbackChanged}
                invalidClient={t.status.invalidClient}
              />
            </div>
          </div>
        ))
      )}

      <div className="fc-card p-4 text-xs text-[hsl(var(--fc-fg-muted))]">
        <h3 className="text-sm font-medium text-[hsl(var(--fc-fg-secondary))] mb-1">
          After registering the redirect URI
        </h3>
        <p>
          Saving an app here does not change the provider settings or enable the service. Check Visible and Enabled in{" "}
          <Link className="underline" href="/admin/settings">Settings</Link>, grant access in <Link className="underline" href="/admin/flatcrates">FlatCrates</Link>,
          then test sign-in under <Link className="underline" href="/me/flatcrates#connections">Personal connections</Link>.
        </p>
      </div>
      </div>
    </>
  );
}
