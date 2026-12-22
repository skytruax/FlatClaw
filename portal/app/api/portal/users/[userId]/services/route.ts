import { assignedServices, memberService, serviceActor } from "@/lib/credentials/service-access";
import { json } from "@/lib/flatcode/admin";
import "@/lib/openclaw/services"; // registers plugins
import {
  listManagedMcpServices,
  isServiceEnabled,
  getHiddenServices,
} from "@/lib/openclaw/managed-mcp";
import { readOauthAppStatus } from "@/lib/credentials/oauth-app";
import { browserAuth, browserCallback } from "@/lib/credentials/oauth-browser";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Returns every registered service plugin's descriptor + the user's status
 * for it. The admin UI renders one tile per entry.
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ userId: string }> },
) {
  const { userId } = await params;
  const actor = await serviceActor(req, userId);
  if (actor instanceof Response) return actor;
  const assigned = assignedServices(userId);
  // Services hidden from the connections UI (admin Settings page) are omitted
  // here so a demo stays simple — visibility only, no effect on provisioning.
  const hidden = await getHiddenServices();
  const services = listManagedMcpServices().filter((s) =>
    !hidden.has(s.service) && (actor.isAdmin ||
      (memberService(s) && assigned.has(s.service))));
  const out = await Promise.all(
    services.map(async (svc) => {
      const oauth = browserAuth(svc);
      const [status, enabled, oauthApp] = await Promise.all([
        svc.readStatus(userId).catch(() => ({
          connected: false,
          identity: null,
          meta: { unavailable: true },
        })),
        isServiceEnabled(svc.service).catch(() => false),
        oauth
          ? readOauthAppStatus(svc.service).catch(() => null)
          : Promise.resolve(null),
      ]);
      const browser = oauth && {
        kind: "oauth" as const,
        provider: oauth.provider,
        providerLabel: oauth.providerLabel,
        scopes: oauth.scopes,
        appConfigured: !!oauthApp?.clientId && !!oauthApp.redirectUri &&
          oauthApp.redirectUri === browserCallback(req, svc.service).redirectUri,
      };
      return {
        service: svc.service,
        label: svc.label,
        emoji: svc.emoji ?? null,
        description: svc.description,
        setupUrl: svc.bundle?.url,
        auth: svc.auth.kind === "form" ? { kind: "form", fields: svc.auth.fields, browserAuth: browser } : browser,
        status,
        administratorManaged: Boolean(svc.remoteToken),
        ownerOnly: Boolean(memberService(svc) && actor.actorId !== userId),
        requiresAssignment: Boolean(svc.crateOnly && !assigned.has(svc.service)),
        crateOnly: Boolean(svc.crateOnly),
        tenantEnabled: enabled,
      };
    }),
  );
  return json({
    ok: true,
    isAdmin: actor.isAdmin,
    services: out,
  });
}
