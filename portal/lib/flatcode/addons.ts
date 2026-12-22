import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db/client";
import "@/lib/openclaw/services";
import { getManagedMcpService, listManagedMcpServices } from "@/lib/openclaw/managed-mcp";
import { publicAddons } from "@/lib/openclaw/services/addon-inventory";
import { teamServices } from "./addon-access";
import { json } from "./admin";
import { readJson } from "./completion";
import { cratePermits } from "./connections";
import { crateId, isMember } from "./crates";
import { memberRequest } from "./member-access";

const { personalAddons: own, addonDefaults: defaults, teamAddons: team, flatCrates: crates,
  flatCrateServices: grants, flatCrateMembers: members, serviceSettings: settings, portalSettings: markers } = schema;

// Never re-enable an explicitly disabled service or restore a revoked grant.
// The optional one-time conversion is specified only by a private image.
export function installAddons() {
  db.transaction(tx => {
    for (const svc of listManagedMcpServices()) {
      const { service, bundle } = svc;
      if (!publicAddons.has(service) && !bundle?.private) continue;
      const installed = tx.insert(settings).values({ service, enabled: true }).onConflictDoNothing().run();
      // New OAuth/token connections must only work via scoped Gateway calls.
      // Keep explicitly provisioned legacy installations on their old policy.
      if (installed.changes && (service === "google" || service === "jira")) {
        tx.insert(schema.flatCrateManagedServices).values({ service }).onConflictDoNothing().run();
      }
      if (!bundle?.private || !bundle.upgradeTeam) continue;
      const key = `addon.installed.${service}`;
      if (tx.select().from(markers).where(eq(markers.key, key)).get()) continue;
      const c = tx.select().from(crates).where(eq(crates.name, bundle.upgradeTeam)).get();
      if (!c) continue;
      tx.insert(markers).values({ key, value: c.id }).run();
      tx.update(crates).set({ allowAddons: true, revision: sql`${crates.revision} + 1` }).where(eq(crates.id, c.id)).run();
      for (const m of tx.select().from(members).where(eq(members.crateId, c.id)).all()) {
        tx.insert(grants).values({ crateId: c.id, userId: m.userId, service, mode: "read" }).onConflictDoNothing().run();
      }
      tx.insert(schema.flatCrateManagedServices).values({ service }).onConflictDoNothing().run();
      // Preserve account and workspace scope. Writes stay explicit admin grants.
      for (const grant of tx.select().from(grants).where(and(eq(grants.crateId, c.id), eq(grants.mode, "read"))).all()) {
        if (!publicAddons.has(grant.service)) continue;
        tx.insert(team).values({ crateId: c.id, userId: grant.userId, service: grant.service }).onConflictDoNothing().run();
        tx.delete(grants).where(and(eq(grants.crateId, c.id), eq(grants.userId, grant.userId), eq(grants.service, grant.service))).run();
      }
    }
  });
}

export function addonLibrary(userId: string) {
  const flags = new Map(db.select().from(settings).all().map(row => [row.service, row]));
  const everyone = new Set(db.select().from(defaults).all().map(row => row.service));
  const personal = new Set(db.select().from(own).where(eq(own.userId, userId)).all().map(row => row.service));
  const extras = teamServices(userId);
  const assigned = db.select().from(grants).where(eq(grants.userId, userId)).all();
  return listManagedMcpServices().flatMap(svc => {
    const id = svc.service;
    const category = publicAddons.get(id);
    const status = flags.get(id);
    if (!category || svc.bundle?.private || !status?.enabled || status.hidden) return [];
    // Some groups mix reads and changes. A write grant also permits reads,
    // so list each registered tool once under its least privileged mode.
    const reads: string[] = [], actions: string[] = [];
    for (const tool of new Set(svc.toolGroups?.flatMap(group => group.tools))) {
      if (cratePermits(svc, "read", tool)) reads.push(tool);
      else if (cratePermits(svc, "write", tool)) actions.push(tool);
    }
    return [{ id, name: svc.label, description: svc.description, category,
      auth: svc.bundle?.accountless ? "No sign-in" : svc.auth.kind === "oauth" ? "Browser sign-in" : svc.browserAuth ? "Sign-in or token" : "API token",
      help: svc.bundle?.help, setup: svc.bundle?.url, source: svc.bundle?.source,
      reads: reads.sort(), actions: actions.sort(), personal: personal.has(id), everyone: everyone.has(id),
      teams: extras.filter(row => row.service === id).map(row => row.crateId),
      grants: assigned.filter(row => row.service === id).map(({ crateId, mode }) => ({ crateId, mode })),
    }];
  }).sort((a, b) => a.name.localeCompare(b.name));
}

const change = z.strictObject({ service: z.string().max(80), add: z.boolean(),
  workspace: z.union([z.enum(["personal", "everyone"]), z.string().regex(crateId)]) });

export async function changeAddon(req: Request, session?: { id: string; role: string }) {
  const member = memberRequest(req, session?.id, "application/json");
  if (member instanceof Response) return member;
  const parsed = change.safeParse(await readJson(req).catch(() => null));
  if (!parsed.success) return json({ error: "Choose a service and a workspace." }, 400);
  const { service, workspace, add } = parsed.data;
  const { userId } = member;
  return db.transaction(tx => {
    const actor = tx.select().from(schema.users).where(eq(schema.users.id, userId)).get();
    if (!actor || (workspace === "everyone" && (actor.role !== "admin" || session?.role !== "admin"))) {
      return json({ error: "Administrator access required." }, 403);
    }
    const svc = getManagedMcpService(service);
    const flag = tx.select().from(settings).where(eq(settings.service, service)).get();
    if (!publicAddons.has(service) || !svc || svc.bundle?.private || (add && (!flag?.enabled || flag.hidden))) {
      return json({ error: "That integration is not available." }, 403);
    }
    if (workspace === "everyone") {
      if (add) tx.insert(defaults).values({ service }).onConflictDoNothing().run();
      else tx.delete(defaults).where(eq(defaults.service, service)).run();
    } else if (workspace === "personal") {
      if (add) tx.insert(own).values({ userId, service }).onConflictDoNothing().run();
      else tx.delete(own).where(and(eq(own.userId, userId), eq(own.service, service))).run();
    } else {
      const crate = tx.select().from(crates).where(eq(crates.id, workspace)).get();
      if (!crate?.allowAddons || !isMember(userId, workspace)) return json({ error: "Check your team permissions." }, 403);
      if (tx.select().from(grants).where(and(eq(grants.crateId, workspace), eq(grants.userId, userId), eq(grants.service, service))).get()) {
        return json({ error: "This permission is managed by your team." }, 409);
      }
      if (add) tx.insert(team).values({ crateId: workspace, userId, service }).onConflictDoNothing().run();
      else tx.delete(team).where(and(eq(team.crateId, workspace), eq(team.userId, userId), eq(team.service, service))).run();
    }
    if (!add) {
      // A later re-add must not revive an old workspace capability. Keep
      // members' base account tokens and other teams' scopes intact.
      const caps = schema.agentCapabilities;
      const scope = `flatcrate:${workspace === "everyone" ? "personal" : workspace}:${service}.token`;
      tx.delete(caps).where(and(eq(caps.scope, scope), workspace === "everyone" ? undefined : eq(caps.userId, userId))).run();
    }
    tx.insert(schema.auditLog).values({ id: randomUUID(), actorUserId: userId, targetUserId: workspace === "everyone" ? null : userId,
      action: `flatcode.addon.${add ? "add" : "remove"}`, metadata: { service, workspace } }).run();
    return json({ ok: true });
  });
}
