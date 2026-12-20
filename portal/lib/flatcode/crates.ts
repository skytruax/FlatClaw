import { randomBytes, randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { and, eq, like } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db/client";
import { portalDataDir } from "@/lib/gateways/paths";

const { flatCrates: crates, flatCrateMembers: members, flatCrateServices: services, users } = schema;
export const crateId = /^crate-[a-f0-9]{32}$/;
const serviceMode = z.strictObject({ id: z.string().regex(/^[a-z][\w-]{0,79}$/), mode: z.enum(["read", "write"]) });
export const crateInput = z.strictObject({
  name: z.string().trim().min(1).max(80).regex(/^[^\p{Cc}\p{Cf}/\\]+$/u),
  members: z.array(z.string().min(1).max(128)).max(1000).refine(ids => new Set(ids).size === ids.length),
  services: z.array(serviceMode).max(128).refine(rows => new Set(rows.map(r => r.id)).size === rows.length),
});
export type CrateInput = z.infer<typeof crateInput>;
export type FlatCrate = CrateInput & { id: string; revision: number };

function serviceList(id: string) {
  return db.select({ id: services.service, mode: services.mode }).from(services).where(eq(services.crateId, id)).all();
}

export function cratesFor(userId: string) {
  return db.select({ id: crates.id, name: crates.name, revision: crates.revision }).from(crates)
    .innerJoin(members, eq(members.crateId, crates.id)).where(eq(members.userId, userId)).orderBy(crates.name).all()
    .map(c => ({ ...c, kind: "flatcrate" as const, services: serviceList(c.id) }));
}

export function allCrates(): FlatCrate[] {
  return db.select({ id: crates.id, name: crates.name, revision: crates.revision }).from(crates).orderBy(crates.name).all()
    .map(c => ({ ...c, services: serviceList(c.id), members: db.select({ id: members.userId }).from(members)
      .where(eq(members.crateId, c.id)).all().map(r => r.id) }));
}

export function isMember(userId: string, id: string) {
  return crateId.test(id) && !!db.select({ id: members.userId }).from(members)
    .where(and(eq(members.userId, userId), eq(members.crateId, id))).get();
}

export function serviceModeFor(userId: string, id: string, service: string) {
  if (!isMember(userId, id)) return null;
  return db.select({ mode: services.mode }).from(services)
    .where(and(eq(services.crateId, id), eq(services.service, service))).get()?.mode ?? null;
}

export function groupedServices() {
  // Removing the final grant means Off, never a return to legacy personal access.
  const owned = schema.flatCrateManagedServices;
  return new Set([...db.select().from(owned).all(), ...db.selectDistinct({ service: services.service }).from(services).all()].map(r => r.service));
}

export class CrateConflict extends Error {}

// Provision before committing metadata. A crash may leave an empty directory,
// but it can never assign an existing file root to another team.
function createRoot(id: string) {
  const flags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
  let dir = openSync(portalDataDir(), flags);
  try {
    for (const part of ["flatcode-workspaces", "crates", id]) {
      const path = join(`/proc/self/fd/${dir}`, part);
      try { mkdirSync(path, { mode: 0o700 }); } catch (e) {
        if (part === id || (e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      }
      const parent = dir;
      dir = openSync(path, flags);
      closeSync(parent);
      if (fstatSync(dir).uid !== process.geteuid!()) throw new Error("Unexpected workspace owner.");
    }
  } finally { closeSync(dir); }
}

export function saveCrate(actor: string, value: CrateInput, edit?: { id: string; revision: number }, seed?: string) {
  const input = crateInput.parse(value);
  return db.transaction(tx => {
    const id = edit?.id ?? `crate-${randomBytes(16).toString("hex")}`;
    const collision = tx.select({ id: crates.id }).from(crates).where(eq(crates.name, input.name)).get();
    if (collision && collision.id !== id) throw new CrateConflict("This FlatCrate name is in use.");
    const valid = new Set(tx.select({ id: users.id }).from(users).all().map(u => u.id));
    if (input.members.some(userId => !valid.has(userId))) throw new CrateConflict("Check the current account list.");
    if (edit) {
      const changed = tx.update(crates).set({ name: input.name, revision: edit.revision + 1 })
        .where(and(eq(crates.id, id), eq(crates.revision, edit.revision))).run().changes;
      if (!changed) throw new CrateConflict("This FlatCrate changed. Reload before editing it again.");
      // A remove/re-add must not revive an old connector or queued write.
      tx.delete(schema.agentCapabilities).where(like(schema.agentCapabilities.scope, `flatcrate:${id}:%`)).run();
      const approvals = schema.flatcodeApprovals;
      tx.update(approvals).set({ status: "expired", decidedAt: new Date(), sealed: null })
        .where(and(eq(approvals.crateId, id), eq(approvals.status, "pending"))).run();
      tx.delete(members).where(eq(members.crateId, id)).run();
      tx.delete(services).where(eq(services.crateId, id)).run();
    } else {
      tx.insert(crates).values({ id, name: input.name, seed }).run();
      createRoot(id);
    }
    for (const userId of input.members) tx.insert(members).values({ crateId: id, userId }).run();
    for (const s of input.services) {
      tx.insert(schema.flatCrateManagedServices).values({ service: s.id }).onConflictDoNothing().run();
      tx.insert(services).values({ crateId: id, service: s.id, mode: s.mode }).run();
    }
    tx.insert(schema.auditLog).values({ id: randomUUID(), actorUserId: actor, action: edit ? "flatcode.crate.update" : "flatcode.crate.create",
      metadata: { id, deployment: !!seed, revision: (edit?.revision ?? 0) + 1, members: input.members, services: input.services } }).run();
    return id;
  });
}

const seedInput = crateInput.extend({ seed: z.string().regex(/^[a-z0-9-]{1,64}$/), members: z.array(z.email()).max(1000) });

// Only seed on first deployment. Reboots must not undo an administrator's revocation.
export function seedCrates(raw: string, registered: Set<string>, adminEmail = process.env.PORTAL_ADMIN_EMAIL) {
  const actor = db.select({ id: users.id }).from(users).where(and(eq(users.role, "admin"), eq(users.email, adminEmail?.trim().toLowerCase() ?? ""))).get();
  if (!actor) throw new CrateConflict("Set the deployment administrator first.");
  for (const c of z.array(seedInput).max(128).parse(JSON.parse(raw))) {
    if (db.select().from(crates).where(eq(crates.seed, c.seed)).get()) continue;
    const ids = c.members.map(email => db.select({ id: users.id }).from(users).where(eq(users.email, email.toLowerCase())).get()?.id);
    if (ids.some(id => !id) || c.services.some(s => !registered.has(s.id))) throw new CrateConflict("Unknown seed account or service.");
    saveCrate(actor.id, { name: c.name, members: ids as string[], services: c.services }, undefined, c.seed);
  }
}
