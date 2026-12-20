import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { eq } from "drizzle-orm";

const origin = "https://portal.invalid";
let scratch: string;
let id: string;
let store: typeof import("../db/client");
let memberFiles: typeof import("./member-files").memberFiles;

before(async () => {
  scratch = await mkdtemp(join(tmpdir(), "member-files-"));
  process.env.PORTAL_DB_PATH = join(scratch, "test.db");
  process.env.PORTAL_PUBLIC_URL = origin;
  store = await import("../db/client");
  const { db, schema } = store;
  migrate(db, { migrationsFolder: "./lib/db/migrations" });
  for (const id of ["one", "two", "admin"]) db.insert(schema.users).values({
    id, email: `${id}@example.invalid`, passwordHash: "unused", role: id === "admin" ? "admin" : "user",
    agentId: id === "one" ? "agent-one" : null,
  }).run();
  const { saveCrate } = await import("./crates");
  id = saveCrate("admin", { name: "Team", members: ["one", "two"], services: [] });
  ({ memberFiles } = await import("./member-files"));
});

after(async () => {
  store?.db.$client.close();
  if (scratch) await rm(scratch, { recursive: true, force: true });
});

async function request(userId: string, workspace: string, query = "", body?: BodyInit, headers = {}) {
  const init = { method: body === undefined ? "GET" : "POST", body, duplex: "half",
    headers: { origin, "content-type": "application/octet-stream", ...headers } };
  const req = new Request(`${origin}/api/portal/me/flatcrates/${workspace}/files?userId=one&agentId=agent-one&${query}`, init);
  const result = await memberFiles(req, userId || undefined, workspace);
  assert.match(result.headers.get("cache-control")!, /no-store/);
  return result;
}

test("requires current membership, not a user, agent, admin role or claimed identity", async () => {
  assert.equal((await request("", id)).status, 401);
  assert.equal((await request("deleted", id)).status, 401);
  for (const target of ["personal", "one", "agent-one", "legacy", `crate-${"a".repeat(32)}`]) {
    assert.equal((await request("one", target)).status, 403);
  }
  assert.equal((await request("admin", id)).status, 403);
  assert.equal((await request("admin", id, "path=test.txt", "file")).status, 403);
  assert.equal((await request("one", id, "path=test.txt", "file", { origin: "https://other.invalid" })).status, 403);
  assert.equal((await request("one", id, "path=test.txt", "file", { "content-type": "text/plain" })).status, 415);
  assert.equal((await request("one", id, "path=../other", "file")).status, 400);
});

test("shares only crate files using the Portal session; uploads are audited without names or contents", async () => {
  const path = "path=report.txt";
  assert.equal((await request("one", id, path, "sample")).status, 201);
  assert.equal((await request("two", id, path, "replacement")).status, 409);
  assert.deepEqual(await (await request("two", id)).json(), { files: [
    { name: "report.txt", path: "report.txt", directory: false, size: 6 },
  ] });
  const download = await request("two", id, `${path}&download=1`);
  assert.match(download.headers.get("content-disposition")!, /^attachment;/);
  assert.equal(await download.text(), "sample");
  const { db, schema } = store;
  const logs = db.select().from(schema.auditLog).where(eq(schema.auditLog.actorUserId, "one")).all();
  assert.equal(logs.length, 1);
  assert.equal(logs[0].action, "flatcode.workspace.upload");
  assert.deepEqual(logs[0].metadata, { id });
});

test("revocation during upload denies publication and subsequent requests", async () => {
  const { saveCrate } = await import("./crates");
  const crate = saveCrate("admin", { name: "Temporary", members: ["one", "two"], services: [] });
  const body = new ReadableStream({
    pull(controller) {
      saveCrate("admin", { name: "Temporary", members: ["two"], services: [] }, { id: crate, revision: 1 });
      controller.enqueue(new Uint8Array([42]));
      controller.close();
    },
  }, { highWaterMark: 0 });
  assert.equal((await request("one", crate, "path=late.txt", body)).status, 403);
  assert.equal((await request("one", crate)).status, 403);
  assert.deepEqual(await (await request("two", crate)).json(), { files: [] });
});
