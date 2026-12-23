import assert from "node:assert/strict";
import { link, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { workspacePathFor } from "../gateways/paths";
import type { CrateInput } from "./crates";

let scratch: string;
let first: string;
let second: string;
let solo: string;
let other: string;

before(async () => {
  // Set all paths before loading the Portal database or any of the routes.
  scratch = await mkdtemp(join(tmpdir(), "flatcode-workspaces-"));
  process.env.PORTAL_DB_PATH = join(scratch, "portal.db");
  process.env.PORTAL_OPENCLAW_STATE_DIR = join(scratch, "state");
  process.env.FLATCLAW_GATEWAYS_DIR = join(scratch, "gateways");
  process.env.FLATCLAW_GATEWAY_MODE = "shared";
  const { db, schema } = await import("../db/client");
  migrate(db, { migrationsFolder: "./lib/db/migrations" });
  const { createKey, accessFor, saveAccess } = await import("./access");
  const { saveCatalog } = await import("./catalog");
  const users = ["first", "second", "solo", "other"];
  db.insert(schema.users).values(users.map((id, index) => ({
    id, email: `${id}@example.invalid`, passwordHash: "unused", agentId: index < 2 ? id : null,
  }))).run();
  assert.equal(saveCatalog("first", { models: [], spaces: [
    { id: "team", name: "Projects" }, { id: "unassigned", name: "Another team" },
  ] }), null);
  [first, second, solo, other] = users.map((id, index) => {
    const workspaceIds = index < 2 ? ["team", "not-in-catalog"] : [];
    saveAccess(id, "first", { ...accessFor(id), enabled: true, modelIds: ["fast"], defaultModelId: "fast", workspaceIds });
    return createKey(id, "first", "Fixture", null);
  });
  await mkdir(workspacePathFor("first"), { recursive: true });
  await mkdir(workspacePathFor("second"));
});

after(async () => {
  if (scratch) await rm(scratch, { force: true, recursive: true });
});

async function request(key: string, id?: string, path = "", options: {
  body?: BodyInit; download?: boolean; headers?: Record<string, string>; extra?: string;
} = {}) {
  const query = new URLSearchParams({ path });
  if (options.download) query.set("download", "1");
  const url = `https://example.invalid/api/flatcode/v1/workspaces${id ? `/${id}` : ""}?${query}${options.extra ?? ""}`;
  const init = {
    method: options.body === undefined ? "GET" : "POST", body: options.body, duplex: "half",
    headers: {
      authorization: `Bearer ${key}`, "x-flatcode-panel": "7.9.3", "x-flatcode-device": "fixture", ...options.headers,
    },
  };
  const req = new Request(url, init);
  if (!id) return (await import("@/app/api/flatcode/v1/workspaces/route")).GET(req);
  const { GET, POST } = await import("@/app/api/flatcode/v1/workspaces/[id]/route");
  return (req.method === "POST" ? POST : GET)(req, { params: Promise.resolve({ id }) });
}

test("device keys and current catalog assignments guard the index and direct requests", async () => {
  const { createKey, revokeKey } = await import("./access");
  const revoked = createKey("first", "first", "Removed", null);
  revokeKey("first", "first", revoked.split("_")[1]);
  assert.equal((await request(revoked)).status, 401);
  assert.equal((await request(revoked, "personal", "report", { body: "data" })).status, 401);
  const index = await request(first);
  assert.match(index.headers.get("cache-control")!, /no-store/);
  assert.deepEqual(await index.json(), { workspaces: [
    { id: "personal", name: "My files" }, { id: "team", name: "Projects" },
  ] });
  for (const id of ["unassigned", "not-in-catalog", "../team"]) {
    assert.equal((await request(first, id)).status, 403);
    assert.equal((await request(first, id, "report", { body: "data" })).status, 403);
    assert.equal((await request(first, id, "report", { download: true })).status, 403);
  }
});

test("FlatCrate membership scopes discovery and files independently of legacy folders", async () => {
  const { saveCrate, CrateConflict, groupedServices } = await import("./crates");
  const data: CrateInput = { name: "Estimating", members: [
    { userId: "first", files: "write", services: [{ id: "google", mode: "read" }] },
    { userId: "second", files: "read", services: [{ id: "google", mode: "write" }] },
  ] };
  const id = saveCrate("first", data);
  const headers = { "x-flatclaw-flatcrates": "1" };
  const index = async (key: string) => (await (await request(key, undefined, "", { headers })).json()).workspaces;
  assert.deepEqual((await index(first)).at(-1), { id, name: data.name, kind: "flatcrate", files: "write" });
  assert.deepEqual((await index(second)).at(-1), { id, name: data.name, kind: "flatcrate", files: "read" });
  assert.ok(!(await (await request(first)).text()).includes(id));
  assert.equal((await request(first, id, "bid.txt", { body: "bid" })).status, 201);
  assert.equal(await (await request(second, id, "bid.txt", { download: true })).text(), "bid");
  // A team folder holds documents. Ordinary names that merely contain a word such
  // as key, token or skills are accepted there. Secret stores and key files are not.
  const ordinary = ["Key_Findings.pdf", "token-budget.xlsx", "password-policy.pdf", "skills-matrix.xlsx", "customer_db.csv", "user.md"];
  for (const name of ordinary) assert.equal((await request(first, id, name, { body: "x" })).status, 201, name);
  const listed = (await (await request(second, id)).json()).files.map((file: { name: string }) => file.name);
  for (const name of ordinary) assert.ok(listed.includes(name), name);
  assert.equal(await (await request(second, id, "Key_Findings.pdf", { download: true })).text(), "x");
  for (const name of ["credentials.json", "prod.env", "server.key", "id_rsa", "notes/secrets.yaml", "data.sqlite"]) {
    const refusal = await request(first, id, name, { body: "x" });
    assert.equal(refusal.status, 400, name);
    assert.match((await refusal.json()).error.message, /reserved\. Rename it/);
  }
  // The member's own agent workspace keeps the stricter rule.
  assert.equal((await request(first, "personal", "token-budget.xlsx", { body: "x" })).status, 400);
  let pulled = false;
  const body = new ReadableStream({ pull(controller) { pulled = true; controller.close(); } }, { highWaterMark: 0 });
  assert.equal((await request(second, id, "blocked.txt", { body, extra: "&userId=first" })).status, 403);
  assert.equal(pulled, false);
  assert.equal((await request(other, id)).status, 403);
  assert.equal((await request(first, "personal", "", { headers: { "x-flatclaw-workspace": id } })).status, 403);
  const late = new ReadableStream({ pull(controller) {
    saveCrate("first", { name: "Revised", members: [{ userId: "first", files: "read", services: [] }] }, { id, revision: 1 });
    controller.enqueue(new Uint8Array([1]));
    controller.close();
  } }, { highWaterMark: 0 });
  assert.equal((await request(first, id, "late/file.txt", { body: late, headers: { "x-flatclaw-workspace": id } })).status, 403);
  assert.equal((await request(first, id, "late")).status, 404);
  assert.deepEqual((await readdir(scratch)).filter(x => x.startsWith(".flatcode-upload-")), []);
  assert.throws(() => saveCrate("first", data, { id, revision: 1 }), CrateConflict);
  assert.equal((await request(second, id)).status, 403);
  assert.equal(await (await request(first, id, "bid.txt", { download: true })).text(), "bid");
  assert.equal(groupedServices().has("google"), true);
});

test("existing personal files are visible, not gateway instructions, memories or credentials", async () => {
  const root = workspacePathFor("first");
  await mkdir(join(root, "Reports"));
  await writeFile(join(root, "Reports", "Cost.csv"), "a,b");
  await writeFile(join(root, "Welcome.txt"), "hello");
  const hidden = ["AGENTS.md", "soul.MD", "USER.md", "IDENTITY.md", "TOOLS.md", "HEARTBEAT.md", "BOOTSTRAP.md",
    "MEMORY.md", "openclaw-workspace-state.json", "openclaw.json.bak", ".env", "credentials.json", "private.pem",
    "auth-profiles.json", "Reports/token.txt", "Reports/AGENTS.md"];
  for (const path of hidden) await writeFile(join(root, path), "private");
  for (const folder of [".openclaw", "skills", "memory", "node_modules"]) {
    await mkdir(join(root, folder));
    await writeFile(join(root, folder, "file.txt"), "private");
    hidden.push(`${folder}/file.txt`);
  }
  assert.deepEqual(await (await request(first, "personal")).json(), { files: [
    { name: "Reports", path: "Reports", directory: true, size: 0 },
    { name: "Welcome.txt", path: "Welcome.txt", directory: false, size: 5 },
  ] });
  assert.deepEqual(await (await request(first, "personal", "Reports")).json(), { files: [
    { name: "Cost.csv", path: "Reports/Cost.csv", directory: false, size: 3 },
  ] });
  assert.equal(await (await request(first, "personal", "Reports/Cost.csv", { download: true })).text(), "a,b");
  assert.equal((await request(second, "personal", "Welcome.txt", { download: true, extra: "&userId=first" })).status, 404);
  for (const path of hidden) {
    assert.equal((await request(first, "personal", path, { download: true })).status, 400, path);
    assert.equal((await request(first, "personal", path, { body: "new" })).status, 400, path);
  }
});

test("shared files persist, duplicate drops never overwrite and membership changes take effect immediately", async () => {
  const { accessFor, saveAccess } = await import("./access");
  assert.deepEqual(await (await request(first, "team")).json(), { files: [] });
  const path = "Q1/Estimate.csv";
  const results = await Promise.all([first, second].map((key, index) => request(key, "team", path, { body: String(index) })));
  assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
  const winner = String(results.findIndex(r => r.status === 201));
  assert.equal(await readFile(join(scratch, "flatcode-workspaces", "shared", "team", path), "utf8"), winner);
  assert.equal(await (await request(second, "team", path, { download: true })).text(), winner);
  saveAccess("second", "first", { ...accessFor("second"), workspaceIds: [] });
  assert.deepEqual(await (await request(second)).json(), { workspaces: [{ id: "personal", name: "My files" }] });
  assert.equal((await request(second, "team", path, { download: true })).status, 403);
  assert.equal((await request(second, "team", "other", { body: "new" })).status, 403);
});

test("users without agents have separate personal storage, including empty files", async () => {
  assert.equal((await request(solo, "personal", "new.txt", { body: "" })).status, 201);
  assert.deepEqual(await (await request(other, "personal")).json(), { files: [] });
  const download = await request(solo, "personal", "new.txt", { download: true });
  assert.equal(download.status, 200);
  assert.equal(download.headers.get("content-length"), "0");
  assert.equal(await download.text(), "");
});

test("losing a shared assignment during upload prevents publication", async () => {
  const { accessFor, saveAccess } = await import("./access");
  const prior = accessFor("other");
  saveAccess("other", "first", { ...prior, workspaceIds: ["team"] });
  const body = new ReadableStream({
    pull(controller) {
      saveAccess("other", "first", prior);
      controller.enqueue(new Uint8Array([1, 2]));
      controller.close();
    },
  }, { highWaterMark: 0 });
  const result = await request(other, "team", "late/file.txt", { body });
  assert.equal(result.status, 403);
  assert.equal((await result.json()).error.code, "workspace_not_allowed");
  assert.equal((await request(first, "team", "late")).status, 404);
  assert.deepEqual((await readdir(scratch)).filter(x => x.startsWith(".flatcode-upload-")), []);
});

test("per-user gateway drops have private modes, preserve binary data and download as attachments", async t => {
  process.env.FLATCLAW_GATEWAY_MODE = "per-user";
  t.after(() => { process.env.FLATCLAW_GATEWAY_MODE = "shared"; });
  const root = workspacePathFor("first");
  await mkdir(root, { recursive: true });
  const name = "R\u00e9sum\u00e9 (1).pdf";
  const path = `New files/${name}`;
  const body = new Uint8Array([0, 254, 1, 255]);
  const saved = await request(first, "personal", path, { body });
  assert.equal(saved.status, 201);
  assert.deepEqual(await saved.json(), { file: { name, path, directory: false, size: 4 } });
  const info = await stat(join(root, path));
  assert.equal(info.uid, (await stat(root)).uid);
  assert.equal(info.mode & 0o777, 0o600);
  assert.equal((await stat(join(root, "New files"))).mode & 0o777, 0o700);
  const result = await request(first, "personal", path, { download: true });
  assert.equal(result.headers.get("x-content-type-options"), "nosniff");
  assert.match(result.headers.get("content-disposition")!, /^attachment; .*filename\*=UTF-8''R%C3%A9sum%C3%A9%20%281%29.pdf$/);
  assert.match(result.headers.get("cache-control")!, /no-store/);
  assert.deepEqual(new Uint8Array(await result.arrayBuffer()), body);
});

test("paths must be unambiguous, relative and bounded", async () => {
  for (const path of ["", "../a", "/one", "a//b", "a/./b", "a/../b", "a/", "C:\\a", "a\\b", "a:b", "a\0b", "a\r\nb",
    "%2e%2e/a", "nul.txt", "a/".repeat(16) + "file", "x".repeat(256), ("a".repeat(210) + "/").repeat(5) + "f"]) {
    assert.equal((await request(first, "personal", path, { body: "new" })).status, 400, path);
    assert.equal((await request(first, "personal", path, { download: true })).status, 400, path);
  }
  assert.equal((await request(first, "personal", "a", { extra: "&path=b" })).status, 400);
});

test("symlinks and hard links are neither listed nor served, including linked folders and roots", async () => {
  const root = workspacePathFor("second");
  const target = join(scratch, "outside.txt");
  await writeFile(target, "private");
  await symlink(target, join(root, "alias"));
  await link(target, join(root, "copy"));
  await symlink(scratch, join(root, "folder"));
  assert.deepEqual(await (await request(second, "personal")).json(), { files: [] });
  for (const path of ["alias", "copy", "folder/outside.txt"]) {
    assert.equal((await request(second, "personal", path, { download: true })).status, 404);
    assert.ok([404, 409].includes((await request(second, "personal", path, { body: "new" })).status));
  }
  assert.equal((await request(second, "personal", "folder")).status, 404);
  assert.equal(await readFile(target, "utf8"), "private");
  await rm(root, { recursive: true });
  await symlink(scratch, root);
  assert.equal((await request(second, "personal")).status, 404);
  assert.equal((await request(second, "personal", "outside.txt", { download: true })).status, 404);
});

test("declared and streamed sizes are bounded, interrupted uploads leave no partial files", async () => {
  const oversized = await request(first, "personal", "large.bin", { body: "x", headers: { "content-length": "52428801" } });
  assert.equal(oversized.status, 413);
  const chunk = new Uint8Array(1024 * 1024);
  let remaining = 51;
  const stream = new ReadableStream({ pull(controller) {
    if (remaining-- > 0) controller.enqueue(chunk);
    else controller.close();
  } });
  assert.equal((await request(first, "personal", "large.bin", { body: stream })).status, 413);
  assert.equal((await request(first, "personal", "form.bin", { body: new FormData() })).status, 415);
  const short = await request(first, "personal", "short.bin", { body: "x", headers: { "content-length": "5" } });
  assert.equal(short.status, 400);
  const broken = new ReadableStream({ pull(controller) { controller.error(new Error("fixture detail")); } });
  const failure = await request(first, "personal", "broken.bin", { body: broken });
  assert.equal(failure.ok, false);
  assert.doesNotMatch(await failure.text(), /fixture detail/);
  const root = workspacePathFor("first");
  assert.deepEqual((await readdir(root)).filter(x => x.endsWith(".bin")), []);
  assert.deepEqual((await readdir(dirname(root))).filter(x => x.startsWith(".flatcode-upload-")), []);
  await writeFile(join(root, "large.bin"), "");
  await truncate(join(root, "large.bin"), 500 * 1024 * 1024 + 1);
  assert.equal((await request(first, "personal", "large.bin", { download: true })).status, 413);
});
