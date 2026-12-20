import { auth } from "@/lib/auth/config";
import { PageHeader } from "@/components/shell/PageHeader";
import { redirect } from "next/navigation";
import "@/lib/openclaw/services";
import { listManagedMcpServices } from "@/lib/openclaw/managed-mcp";
import { readOauthAppStatus } from "@/lib/credentials/oauth-app";
import { browserAuth } from "@/lib/credentials/oauth-browser";
import { OauthAppForm } from "@/components/services/OauthAppForm";

export const dynamic = "force-dynamic";

export default async function OauthAppsPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (session.user.role !== "admin") redirect("/me/chat");

  const services = listManagedMcpServices().flatMap((svc) => {
    const oauth = browserAuth(svc);
    return oauth ? [{ svc, oauth }] : [];
  });
  const tiles = await Promise.all(
    services.map(async ({ svc, oauth }) => {
      const status = await readOauthAppStatus(svc.service);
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
            className="fc-card p-4"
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
                      not configured
                    </span>
                  )}
                </div>
                <p className="text-xs text-[hsl(var(--fc-fg-muted))] mt-0.5">
                  {t.description}
                </p>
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
                redirectUriInitial={t.status.redirectUri ?? ""}
                configured={t.status.configured}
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
          The redirect URI you configure here must match exactly what the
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
