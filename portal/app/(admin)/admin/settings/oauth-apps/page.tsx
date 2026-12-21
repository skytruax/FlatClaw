import { headers } from "next/headers";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth/guards";
import { PageHeader } from "@/components/shell/PageHeader";
import "@/lib/openclaw/services";
import { isServiceEnabled, isServiceHidden, listManagedMcpServices } from "@/lib/openclaw/managed-mcp";
import { browserAppStatus, browserAuth } from "@/lib/credentials/oauth-browser";
import { OauthAppForm } from "@/components/services/OauthAppForm";

export const dynamic = "force-dynamic";

export default async function OauthAppsPage() {
  const admin = await requireAdmin();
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
        description="Configure one OAuth app per provider. Members then sign in with their own accounts. Slack, Fireflies and Figma also accept personal credentials."
      />
      <div className="mx-auto max-w-4xl p-6 space-y-4">

      {tiles.length === 0 ? (
        <div className="fc-card p-4 text-sm text-[hsl(var(--fc-fg-muted))]">
          No OAuth-based services registered yet. Form-auth services (cPanel,
          CalDav) don&apos;t need tenant-level OAuth app configuration — their
          credentials are entered per user.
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
                      configured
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
                      <li>In one <a className="underline" href="https://console.cloud.google.com/apis/library" target="_blank" rel="noreferrer">Google Cloud project</a>,
                        enable the Gmail, Calendar, Drive, Docs, Sheets, Slides, Forms, Chat, Tasks and People APIs. Configure the Chat app for user access.</li>
                      <li>In <a className="underline" href="https://console.cloud.google.com/auth/overview" target="_blank" rel="noreferrer">Google Auth Platform</a>,
                        configure branding, audience and the scopes below. Add test users if testing. Restricted scopes may need Workspace admin approval and Google verification.</li>
                      <li>Create an OAuth client of type <strong>Web application</strong>, not Desktop. Add the exact redirect URI below to Authorized redirect URIs, then save its ID and secret here.</li>
                      <li>Make Google visible in <Link className="underline" href="/admin/settings#service-visibility">Settings</Link> ({hidden ? "hidden" : "visible"}) and turn on the
                        {" "}<Link className="underline" href={`/admin/users/${encodeURIComponent(admin.id)}#service-connections`}>Google tenant switch</Link> ({enabled ? "on" : "off"}).
                        Saving this app does not change either setting.</li>
                      <li>Grant each member Google access in <Link className="underline" href="/admin/flatcrates">FlatCrates</Link>. Each signs in separately under
                        {" "}<Link className="underline" href="/me/flatcrates#connections">Personal connections</Link> using Connect with Google.</li>
                    </ol>
                    <p>If Google reports <code>redirect_uri_mismatch</code>, check the client type, URL and trailing slash. External apps in Testing may need sign-in again after seven days.</p>
                  </div>
                )}
                {t.service === "slack" && <p className="mt-1 text-xs">Use a Slack app enabled for MCP and PKCE with user scopes, not bot scopes.</p>}
                {t.service === "figma" && <p className="mt-1 text-xs">This is a Figma REST app. Variables require Enterprise. Pair Canvas separately in FlatCrates.</p>}
                <details className="text-[10.5px] mt-2 text-[hsl(var(--fc-fg-muted))]">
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
          How redirect URIs work
        </h3>
        <p>
          The redirect URI generated by this Portal must match exactly what the
          provider has registered for this OAuth client. The portal&apos;s
          callback path follows the pattern{" "}
          <code className="font-mono">
            {"{portal-base}"}/api/portal/oauth/{"{service}"}/callback
          </code>
          . Use the public HTTPS origin of this Portal (HTTP only for local development).
          Register the same URL and scopes with the provider before members connect.
        </p>
      </div>
      </div>
    </>
  );
}
