import { randomBytes, randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { and, eq, like, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db/client";
import { portalDataDir } from "@/lib/gateways/paths";
import { personalServices, teamServices } from "./addon-access";
import { publicAddons } from "@/lib/openclaw/services/addon-inventory";
import { resolveReviews } from "./write-policy";

const { flatCrates: crates, flatCrateMembers: members, flatCrateServices: services, flatCrateToolReviews: reviews, users } = schema;
export const crateId = /^crate-[a-f0-9]{32}$/;
const mode = z.enum(["read", "write"]);
const serviceId = z.string().regex(/^[a-z][\w-]{0,79}$/);
const serviceGrants = z.array(z.strictObject({ id: serviceId, mode }))
  .max(128).refine(rows => new Set(rows.map(r => r.id)).size === rows.length);
export const toolReviews = z.array(z.strictObject({
  service: serviceId,
  tools: z.array(z.string().regex(/^[a-zA-Z0-9_.-]{1,128}$/)).min(1).max(4096)
    .refine(names => new Set(names).size === names.length),
})).max(1024).refine(rows => new Set(rows.map(r => r.service)).size === rows.length);
export const crateInput = z.strictObject({
  allowAddons: z.boolean().optional(),
  toolReviews: toolReviews.optional(),
  name: z.string().trim().min(1).max(80).regex(/^[^\p{Cc}\p{Cf}/\\]+$/u),
  members: z.array(z.strictObject({ userId: z.string().min(1).max(128), files: mode, services: serviceGrants }))
    .max(1000).refine(rows => new Set(rows.map(r => r.userId)).size === rows.length),
});
export type CrateInput = z.infer<typeof crateInput>;
type CrateGrants = Omit<CrateInput, "toolReviews"> & { id: string; revision: number };
export type FlatCrate = CrateGrants & { toolReviews: z.infer<typeof toolReviews> };

export const memberServiceJoin = and(eq(services.crateId, members.crateId), eq(services.userId, members.userId));

// Read the revision and its grants in a single snapshot. Preserve both empty
// crates in the admin editor and members with files but no service grants.
function readCrates(filter?: SQL): CrateGrants[] {
  const rows = db.select({ id: crates.id, name: crates.name, revision: crates.revision, allowAddons: crates.allowAddons,
    member: { userId: members.userId, files: members.files }, service: { id: services.service, mode: services.mode },
  }).from(crates).leftJoin(members, eq(members.crateId, crates.id)).leftJoin(services, memberServiceJoin)
    .where(filter).orderBy(crates.name, members.userId, services.service).all();
  const result: CrateGrants[] = [];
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
  // Keep reviews out of member workspace payloads. Read them in the same
  // snapshot as the revision, without multiplying the member-grant join.
  return db.transaction(tx => {
    const result: FlatCrate[] = readCrates().map(crate => ({ ...crate, toolReviews: [] }));
    const teams = new Map(result.map(crate => [crate.id, crate.toolReviews]));
    for (const { crateId, service, tool } of tx.select().from(reviews).orderBy(reviews.crateId, reviews.service, reviews.tool).all()) {
      const rows = teams.get(crateId)!;
      const last = rows.at(-1);
      if (last?.service === service) last.tools.push(tool);
      else rows.push({ service, tools: [tool] });
    }
    return result;
  });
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
export class CrateForbidden extends Error {}
export class InvalidToolReview extends Error {}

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
    const valid = new Map(tx.select({ id: users.id, role: users.role }).from(users).all().map(u => [u.id, u.role]));
    // The admin editor always sends a complete selection, including [] to
    // turn off review. Reading its request body may have outlived the session check.
    if (input.toolReviews && valid.get(actor) !== "admin") throw new CrateForbidden();
    if (input.members.some(m => !valid.has(m.userId))) throw new CrateConflict("Check the current account list.");
    const assigned = new Set(input.members.flatMap(m => m.services.map(s => s.id)));
    const selected = input.toolReviews?.map(({ service, tools }) => {
      const names = assigned.has(service) && resolveReviews(service, tools);
      if (!names) throw new InvalidToolReview();
      return { service, tools: names };
    });
    // A policy-only save must not rewrite grants or cascade through members'
    // self-service selections. The revision check still covers the whole team.
    const current = edit && selected ? readCrates(eq(crates.id, id))[0] : undefined;
    const keepGrants = current && !!current.allowAddons === !!input.allowAddons && isDeepStrictEqual(current.members, input.members);
    const selections = edit && !keepGrants && input.allowAddons ? tx.select().from(schema.teamAddons).where(eq(schema.teamAddons.crateId, id)).all() : [];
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
      if (!keepGrants) tx.delete(members).where(eq(members.crateId, id)).run(); // Cascades to member services.
    } else {
      tx.insert(crates).values({ id, name: input.name, allowAddons: !!input.allowAddons, seed: seed?.seed }).run();
      createRoot(id);
    }
    // An empty deployment seed can still reserve a service from personal use.
    const managed = new Set(seed?.services.map(s => s.id));
    for (const { userId, files, services: grants } of keepGrants ? [] : input.members) {
      tx.insert(members).values({ crateId: id, userId, files }).run();
      if (!grants.length) continue;
      for (const grant of grants) managed.add(grant.id);
      tx.insert(services).values(grants.map(s => ({ crateId: id, userId, service: s.id, mode: s.mode }))).run();
    }
    for (const service of managed) tx.insert(schema.flatCrateManagedServices).values({ service }).onConflictDoNothing().run();
    if (selected) {
      if (edit) tx.delete(reviews).where(eq(reviews.crateId, id)).run();
      for (const { service, tools } of selected) {
        tx.insert(reviews).values(tools.map(tool => ({ crateId: id, service, tool }))).run();
      }
    }
    // A new admin grant supersedes the optional selection. Never restore a
    // removed member's selections when they rejoin later.
    for (const row of selections) {
      const member = input.members.find(m => m.userId === row.userId);
      if (member && !member.services.some(s => s.id === row.service)) tx.insert(schema.teamAddons).values(row).run();
    }
    tx.insert(schema.auditLog).values({ id: randomUUID(), actorUserId: actor, action: edit ? "flatcode.crate.update" : "flatcode.crate.create",
      metadata: { id, deployment: !!seed, revision: (edit?.revision ?? 0) + 1, allowAddons: !!input.allowAddons,
        members: input.members, toolReviews: selected } }).run();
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
