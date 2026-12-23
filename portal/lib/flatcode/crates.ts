import { randomBytes, randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { and, eq, like, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db/client";
import { portalDataDir } from "@/lib/gateways/paths";
import { personalServices, teamServices } from "./addon-access";
import { publicAddons } from "@/lib/openclaw/services/addon-inventory";

const { flatCrates: crates, flatCrateMembers: members, flatCrateServices: services, users } = schema;
export const crateId = /^crate-[a-f0-9]{32}$/;
const mode = z.enum(["read", "write"]);
const serviceGrants = z.array(z.strictObject({ id: z.string().regex(/^[a-z][\w-]{0,79}$/), mode }))
  .max(128).refine(rows => new Set(rows.map(r => r.id)).size === rows.length);
export const crateInput = z.strictObject({
  allowAddons: z.boolean().optional(),
  name: z.string().trim().min(1).max(80).regex(/^[^\p{Cc}\p{Cf}/\\]+$/u),
  members: z.array(z.strictObject({ userId: z.string().min(1).max(128), files: mode, services: serviceGrants }))
    .max(1000).refine(rows => new Set(rows.map(r => r.userId)).size === rows.length),
});
export type CrateInput = z.infer<typeof crateInput>;
export type FlatCrate = CrateInput & { id: string; revision: number };

export const memberServiceJoin = and(eq(services.crateId, members.crateId), eq(services.userId, members.userId));

// Read the revision and its grants in a single snapshot. Preserve both empty
// crates in the admin editor and members with files but no service grants.
function readCrates(filter?: SQL): FlatCrate[] {
  const rows = db.select({ id: crates.id, name: crates.name, revision: crates.revision, allowAddons: crates.allowAddons,
    member: { userId: members.userId, files: members.files }, service: { id: services.service, mode: services.mode },
  }).from(crates).leftJoin(members, eq(members.crateId, crates.id)).leftJoin(services, memberServiceJoin)
    .where(filter).orderBy(crates.name, members.userId, services.service).all();
  const result: FlatCrate[] = [];
  for (const { id, name, revision, allowAddons, member, service } of rows) {
    let crate = result.at(-1);
    if (!crate || crate.id !== id) {
      crate = { id, name, revision, ...(allowAddons && { allowAddons }), members: [] };
      result.push(crate);
    }
    if (!member) continue;
    let grant = crate.members.at(-1);
    if (!grant || grant.userId !== member.userId) {
      grant = { ...member, services: [] };
      crate.members.push(grant);
    }
    if (service) grant.services.push(service);
  }
  return result;
}

export function cratesFor(userId: string) {
  const selected = teamServices(userId);
  return readCrates(eq(members.userId, userId)).map(({ members: [member], ...crate }) => {
    const extras = selected.filter(s => s.crateId === crate.id && !member.services.some(v => v.id === s.service));
    return { ...crate, kind: "flatcrate" as const, files: member.files,
      services: [...member.services, ...extras.map(s => ({ id: s.service, mode: "read" as const }))] };
  });
}

export function allCrates(): FlatCrate[] {
  return readCrates();
}

export function fileModeFor(userId: string, id: string) {
  if (!crateId.test(id)) return null;
  return db.select({ files: members.files }).from(members)
    .where(and(eq(members.userId, userId), eq(members.crateId, id))).get()?.files ?? null;
}

export function isMember(userId: string, id: string) {
  return fileModeFor(userId, id) !== null;
}

export function serviceModeFor(userId: string, id: string, service: string) {
  if (id === "personal") return personalServices(userId).has(service) ? "read" : null;
  if (!crateId.test(id)) return null;
  const grant = db.select({ mode: services.mode }).from(services).innerJoin(members, memberServiceJoin)
    .where(and(eq(services.userId, userId), eq(services.crateId, id), eq(services.service, service))).get();
  return grant?.mode ?? (publicAddons.has(service) && teamServices(userId, id).some(s => s.service === service) ? "read" : null);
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

export function saveCrate(actor: string, value: CrateInput, edit?: { id: string; revision: number }, seed?: { seed: string; services: { id: string }[] }) {
  const input = crateInput.parse(value);
  return db.transaction(tx => {
    const id = edit?.id ?? `crate-${randomBytes(16).toString("hex")}`;
    const collision = tx.select({ id: crates.id }).from(crates).where(eq(crates.name, input.name)).get();
    if (collision && collision.id !== id) throw new CrateConflict("This FlatCrate name is in use.");
    const valid = new Set(tx.select({ id: users.id }).from(users).all().map(u => u.id));
    if (input.members.some(m => !valid.has(m.userId))) throw new CrateConflict("Check the current account list.");
    const selections = edit && input.allowAddons ? tx.select().from(schema.teamAddons).where(eq(schema.teamAddons.crateId, id)).all() : [];
    if (edit) {
      const changed = tx.update(crates).set({ name: input.name, allowAddons: !!input.allowAddons, revision: edit.revision + 1 })
        .where(and(eq(crates.id, id), eq(crates.revision, edit.revision))).run().changes;
      if (!changed) throw new CrateConflict("This FlatCrate changed. Reload before editing it again.");
      // A remove/re-add must not revive an old connector or queued write.
      tx.delete(schema.agentCapabilities).where(like(schema.agentCapabilities.scope, `flatcrate:${id}:%`)).run();
      const approvals = schema.flatcodeApprovals;
      // The request stays readable as expired for its requester, who was told to
      // look for it under Approvals. An expired row can never run, and the queue
      // clears its contents 30 days after this date like any other outcome.
      tx.update(approvals).set({ status: "expired", decidedAt: new Date() })
        .where(and(eq(approvals.crateId, id), eq(approvals.status, "pending"))).run();
      tx.delete(members).where(eq(members.crateId, id)).run(); // Cascades to member services.
    } else {
      tx.insert(crates).values({ id, name: input.name, allowAddons: !!input.allowAddons, seed: seed?.seed }).run();
      createRoot(id);
    }
    // An empty deployment seed can still reserve a service from personal use.
    const managed = new Set(seed?.services.map(s => s.id));
    for (const { userId, files, services: grants } of input.members) {
      tx.insert(members).values({ crateId: id, userId, files }).run();
      if (!grants.length) continue;
      for (const grant of grants) managed.add(grant.id);
      tx.insert(services).values(grants.map(s => ({ crateId: id, userId, service: s.id, mode: s.mode }))).run();
    }
    for (const service of managed) tx.insert(schema.flatCrateManagedServices).values({ service }).onConflictDoNothing().run();
    // A new admin grant supersedes the optional selection. Never restore a
    // removed member's selections when they rejoin later.
    for (const row of selections) {
      const member = input.members.find(m => m.userId === row.userId);
      if (member && !member.services.some(s => s.id === row.service)) tx.insert(schema.teamAddons).values(row).run();
    }
    tx.insert(schema.auditLog).values({ id: randomUUID(), actorUserId: actor, action: edit ? "flatcode.crate.update" : "flatcode.crate.create",
      metadata: { id, deployment: !!seed, revision: (edit?.revision ?? 0) + 1, allowAddons: !!input.allowAddons, members: input.members } }).run();
    return id;
  });
}

// The deployment format predates per-member grants. Never accept it in the editor.
const seedInput = z.strictObject({
  seed: z.string().regex(/^[a-z0-9-]{1,64}$/), name: crateInput.shape.name,
  members: z.array(z.email()).max(1000), services: serviceGrants,
});

// Only seed on first deployment. Reboots must not undo an administrator's revocation.
export function seedCrates(raw: string, registered: Set<string>, adminEmail = process.env.PORTAL_ADMIN_EMAIL) {
  const actor = db.select({ id: users.id }).from(users).where(and(eq(users.role, "admin"), eq(users.email, adminEmail?.trim().toLowerCase() ?? ""))).get();
  if (!actor) throw new CrateConflict("Set the deployment administrator first.");
  for (const c of z.array(seedInput).max(128).parse(JSON.parse(raw))) {
    if (db.select().from(crates).where(eq(crates.seed, c.seed)).get()) continue;
    if (c.services.some(s => !registered.has(s.id))) throw new CrateConflict("Unknown seed service.");
    const members = c.members.map(email => {
      const userId = db.select({ id: users.id }).from(users).where(eq(users.email, email.toLowerCase())).get()?.id;
      if (!userId) throw new CrateConflict("Unknown seed account.");
      return { userId, files: "write" as const, services: c.services };
    });
    saveCrate(actor.id, { name: c.name, members }, undefined, c);
  }
}
