import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import * as schema from "../db/schema";
import type { CrateInput, FlatCrate } from "./crates";

const migrations = { migrationsFolder: "./lib/db/migrations" };
const accounts = ["admin", "one", "two", "three"].map(id => ({
  id, email: `${id}@example.invalid`, passwordHash: "unused", role: id === "admin" ? "admin" as const : "user" as const,
}));

test("upgrading a populated 0013 tenant copies only the service grants for each membership", t => {
  const db = drizzle(":memory:");
  t.after(() => db.$client.close());
  const sql = db.$client;
  const previous = readMigrationFiles(migrations).slice(0, 14);
  sql.exec("CREATE TABLE __drizzle_migrations (id INTEGER PRIMARY KEY, hash TEXT NOT NULL, created_at NUMERIC)");
  for (const migration of previous) {
    for (const statement of migration.sql) sql.exec(statement);
    sql.prepare("INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)").run(migration.hash, migration.folderMillis);
  }
  db.insert(schema.users).values(accounts).run();
  sql.exec(`
    INSERT INTO flat_crates (id, name, seed, revision) VALUES
      ('a', 'Alpha', 'seed-a', 7), ('b', 'Beta', NULL, 2), ('c', 'Files', NULL, 1), ('d', 'Empty', NULL, 1);
    INSERT INTO flat_crate_members VALUES ('a','one'), ('a','two'), ('b','one'), ('c','three');
    INSERT INTO flat_crate_services VALUES
      ('a','google','read'), ('a','jira','write'), ('b','google','write'), ('d','slack','read');
    INSERT INTO flat_crate_managed_services VALUES ('figma');
  `);
  migrate(db, migrations);
  migrate(db, migrations);
  const { flatCrates, flatCrateMembers: members, flatCrateServices: services, flatCrateManagedServices: managed } = schema;
  assert.deepEqual(db.select().from(flatCrates).where(eq(flatCrates.id, "a")).get(), { id: "a", name: "Alpha", seed: "seed-a", revision: 7, allowAddons: false });
  assert.deepEqual(db.select().from(members).all().map(m => m.files), ["write", "write", "write", "write"]);
  assert.deepEqual(db.select().from(services).orderBy(services.crateId, services.userId, services.service).all(), [
    { crateId: "a", userId: "one", service: "google", mode: "read" },
    { crateId: "a", userId: "one", service: "jira", mode: "write" },
    { crateId: "a", userId: "two", service: "google", mode: "read" },
    { crateId: "a", userId: "two", service: "jira", mode: "write" },
    { crateId: "b", userId: "one", service: "google", mode: "write" },
  ]);
  assert.deepEqual(db.select().from(managed).orderBy(managed.service).all().map(r => r.service), ["figma", "google", "jira", "slack"]);
  assert.deepEqual(db.select().from(schema.flatCrateToolReviews).all(), []);
  const review = { crateId: "a", service: "jira", tool: "create_issue" };
  db.insert(schema.flatCrateToolReviews).values(review).run();
  assert.throws(() => db.insert(schema.flatCrateToolReviews).values(review).run(), /UNIQUE/);
  assert.throws(() => db.insert(schema.flatCrateToolReviews).values({ ...review, crateId: "missing" }).run(), /FOREIGN KEY/);
  assert.throws(() => sql.exec("UPDATE flat_crate_members SET files='off'"), /CHECK/);
  assert.throws(() => db.insert(services).values({ crateId: "b", userId: "two", service: "jira", mode: "write" }).run(), /FOREIGN KEY/);
  db.delete(schema.users).where(eq(schema.users.id, "one")).run();
  assert.deepEqual(db.select().from(services).all().map(r => r.userId), ["two", "two"]);
  assert.deepEqual(db.select().from(schema.flatCrateToolReviews).all(), [review]);
  db.delete(flatCrates).where(eq(flatCrates.id, "a")).run();
  assert.deepEqual(db.select().from(schema.flatCrateToolReviews).all(), []);
  assert.deepEqual(sql.pragma("foreign_key_check"), []);
});

test("FlatCrate member grants on a disposable Portal", async t => {
  const scratch = mkdtempSync(join(tmpdir(), "flatcrate-"));
  const origin = "https://portal.example";
  const secret = randomBytes(32).toString("hex");
  Object.assign(process.env, { PORTAL_DB_PATH: join(scratch, "portal.db"), PORTAL_PUBLIC_URL: origin,
    AUTH_URL: origin, AUTH_SECRET: secret, FLATCLAW_MCP_TEST_URL: origin,
    FLATCLAW_COMPANY_MCP: JSON.stringify([{ id: "test", name: "Company", tools: ["lookup"] }]) });
  const { db } = await import("../db/client");
  t.after(() => { db.$client.close(); rmSync(scratch, { recursive: true, force: true }); });
  migrate(db, migrations);
  db.insert(schema.users).values(accounts).run();
  const { allCrates, cratesFor, groupedServices, serviceModeFor, saveCrate, seedCrates } = await import("./crates");

  await t.test("admin route round-trips grants and rejects stale revisions, legacy payloads and malformed rows", async sub => {
    const { encode } = await import("next-auth/jwt");
    const salt = "__Secure-authjs.session-token";
    const cookie = async (id: string) => `${salt}=${await encode({ token: { id, role: "admin" }, secret, salt })}`;
    const headers = new Headers({ host: "portal.example", cookie: await cookie("one") });
    sub.mock.method(createRequire(import.meta.url)("next/headers"), "headers", async () => headers);
    const route = await import("@/app/api/portal/flatcrates/route");
    const send = (method: "POST" | "PUT" | "GET", body?: unknown) => route[method](new Request(`${origin}/api/portal/flatcrates`, {
      method, body: JSON.stringify(body), headers: { origin, "content-type": "application/json" },
    }));
    const input: CrateInput = { name: "Design", members: [
      { userId: "one", files: "read", services: [
        { id: "company-test", mode: "write" }, { id: "figma", mode: "write" }, { id: "jira", mode: "read" },
      ] },
      { userId: "three", files: "read", services: [] },
      { userId: "two", files: "write", services: [{ id: "figma", mode: "read" }] },
    ] };
    assert.equal((await send("POST", input)).status, 403);
    headers.set("cookie", await cookie("admin"));
    const created = await send("POST", input);
    assert.equal(created.status, 201);
    const [crate]: FlatCrate[] = (await created.json()).crates;
    assert.deepEqual(crate, { id: crate.id, revision: 1, toolReviews: [], ...input });
    for (const { userId, files, services } of input.members) {
      assert.deepEqual(cratesFor(userId), [{ id: crate.id, revision: 1, kind: "flatcrate", name: input.name, files, services }]);
    }
    assert.deepEqual(cratesFor("admin"), []);
    assert.equal(serviceModeFor("two", crate.id, "jira"), null);
    const member = input.members[2];
    for (const invalid of [
      { members: ["one", "two"], services: [{ id: "figma", mode: "write" }] }, { services: [] },
      { revision: 0 }, { revision: undefined }, { id: "personal" }, { members: [member, member] },
      { members: [{ ...member, files: undefined }] }, { members: [{ ...member, files: "off" }] },
      { members: [{ ...member, services: undefined }] }, { members: [{ ...member, extra: true }] },
      ...[[...member.services, ...member.services], [{ id: "unknown", mode: "write" }], [{ id: "company-test", mode: "read" }],
        [{ id: "jira", mode: "off" }], [{ id: "jira", mode: "read", extra: true }]].map(services => ({ members: [{ ...member, services }] })),
    ]) assert.equal((await send("PUT", { ...crate, ...invalid })).status, 400);
    assert.equal((await send("PUT", { ...crate, members: [{ ...member, userId: "gone" }] })).status, 409);
    assert.deepEqual((await (await send("GET")).json()).crates, [crate]);
    assert.equal((await send("PUT", { ...crate, members: [member] })).status, 200);
    assert.equal((await send("PUT", crate)).status, 409);
    assert.deepEqual(allCrates(), [{ ...crate, revision: 2, members: [member] }]);
    assert.equal(groupedServices().has("jira"), true);
  });

  // Exercise personal access before the deployment seed groups Google.
  await t.test("scoped capabilities are per user and cannot revive after removal and regrant", async () => {
    const { ensureCapabilityToken, resolveCapabilityToken } = await import("../oauth/capability-tokens");
    const service = "google";
    const personalScope = `${service}.token` as const;
    db.insert(schema.serviceSettings).values({ service, enabled: true }).run();
    const personal = await ensureCapabilityToken("one", personalScope);
    const other = await ensureCapabilityToken("two", personalScope);
    const expected = { userId: "one", scope: personalScope };
    assert.deepEqual(await resolveCapabilityToken(personal), expected);
    const data: CrateInput = { name: "Mail", members: [
      { userId: "one", files: "read", services: [{ id: service, mode: "write" }] },
      { userId: "two", files: "write", services: [] },
    ] };
    const id = saveCrate("admin", data);
    const scope = `flatcrate:${id}:${personalScope}` as const;
    const token = await ensureCapabilityToken("one", scope);
    assert.deepEqual(await resolveCapabilityToken(token), expected);
    assert.equal(await resolveCapabilityToken(await ensureCapabilityToken("two", scope)), null);
    assert.equal(await resolveCapabilityToken(other), null);
    saveCrate("admin", { name: data.name, members: [] }, { id, revision: 1 });
    assert.equal(await resolveCapabilityToken(personal), null);
    saveCrate("admin", data, { id, revision: 2 });
    assert.equal(await resolveCapabilityToken(token), null);
    assert.deepEqual(await resolveCapabilityToken(await ensureCapabilityToken("one", scope)), expected);
  });

  await t.test("deployment seeds preserve legacy grants and do not overwrite later edits", () => {
    const services = [{ id: "google", mode: "write" }, { id: "slack", mode: "read" }];
    const seed = () => seedCrates(JSON.stringify([
      { seed: "team", name: "Seeded", members: ["ONE@example.invalid", "two@example.invalid"], services },
      { seed: "empty", name: "Unstaffed", members: [], services: [{ id: "fireflies", mode: "read" }] },
    ]), new Set(["slack", "google", "fireflies"]), "admin@example.invalid");
    seed();
    const team = allCrates().find(c => c.name === "Seeded")!;
    assert.deepEqual(team.members, ["one", "two"].map(userId => ({ userId, files: "write", services })));
    assert.equal(groupedServices().has("fireflies"), true);
    saveCrate("admin", { name: team.name, members: [] }, team);
    seed();
    assert.deepEqual(allCrates().find(c => c.id === team.id), { ...team, revision: 2, members: [] });
  });
});
