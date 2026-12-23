import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TeamToolReviews from "@/components/flatcrates/TeamToolReviews";
import type { crateSettings } from "./crate-settings";
import type { CrateInput, FlatCrate } from "./crates";

test("FlatCrate tool reviews", async t => {
  const root = mkdtempSync(join(tmpdir(), "flatcrate-review-"));
  const origin = "https://portal.invalid", secret = randomBytes(32).toString("hex");
  Object.assign(process.env, { PORTAL_DB_PATH: join(root, "portal.db"), PORTAL_PUBLIC_URL: origin,
    AUTH_URL: origin, AUTH_SECRET: secret, FLATCLAW_MCP_TEST_URL: origin,
    FLATCLAW_COMPANY_MCP: JSON.stringify([{ id: "test", name: "Company", tools: ["create_issue", "Lookup"] }]) });
  const { db, schema } = await import("../db/client");
  t.after(() => { db.$client.close(); rmSync(root, { recursive: true, force: true }); });
  migrate(db, { migrationsFolder: "./lib/db/migrations" });
  const { users, auditLog, flatCrateToolReviews: reviews } = schema;
  for (const id of ["admin", "writer", "reader"]) db.insert(users).values({
    id, role: id === "admin" ? "admin" : "user", email: `${id}@example.invalid`, passwordHash: "unused",
  }).run();
  const headers = new Headers({ host: "portal.invalid" });
  t.mock.method(createRequire(import.meta.url)("next/headers"), "headers", async () => headers);
  const { encode } = await import("next-auth/jwt");
  async function login(id = "admin", role = "admin") {
    const salt = "__Secure-authjs.session-token";
    headers.set("cookie", `${salt}=${await encode({ token: { id, role }, salt, secret })}`);
  }
  const route = await import("@/app/api/portal/flatcrates/route");
  const { cratesFor, serviceModeFor, saveCrate, CrateForbidden } = await import("./crates");
  const { approvalTools, requiresApproval, resolveReviews } = await import("./write-policy");
  const { bundledServers } = await import("@/lib/openclaw/services/addon-inventory");
  const bundle = bundledServers.find(s => !s.private && s.tools.length && s.writes?.length);
  assert.ok(bundle?.writes?.length);
  const members: CrateInput["members"] = [
    { userId: "reader", files: "read", services: [{ id: "jira", mode: "read" }] },
    { userId: "writer", files: "read", services: [{ id: "company-test", mode: "write" }, { id: bundle.id, mode: "write" }] },
  ];
  const url = `${origin}/api/portal/flatcrates`;
  const send = (method: "POST" | "PUT" | "GET", body?: unknown, extra = {}) => route[method](new Request(url, {
    method, body: JSON.stringify(body), headers: { origin, "content-type": "application/json", ...extra },
  }));
  const input = { name: "Design", members };
  const jira = { service: "jira", tools: ["create_issue"] };
  const selection = [jira, { service: "company-test", tools: ["Lookup"] }, { service: bundle.id, tools: [bundle.tools[0], bundle.writes[0]] }];

  await t.test("requires a live admin, same-origin JSON and a current role through commit", async () => {
    assert.equal((await send("GET")).status, 401);
    for (const [id, role] of [["reader", "user"], ["reader", "admin"], ["admin", "user"]]) {
      await login(id, role);
      assert.equal((await send("GET")).status, 403);
      assert.equal((await send("POST", input)).status, 403);
    }
    await login();
    assert.equal((await send("POST", input, { origin: "https://other.invalid" })).status, 403);
    assert.equal((await send("POST", input, { "sec-fetch-site": "cross-site" })).status, 403);
    assert.equal((await send("POST", input, { "content-type": "text/plain" })).status, 415);
    const body = new ReadableStream({ pull(controller) {
      db.update(users).set({ role: "user" }).where(eq(users.id, "admin")).run();
      controller.enqueue(new TextEncoder().encode(JSON.stringify({ ...input, toolReviews: selection })));
      controller.close();
    } }, { highWaterMark: 0 });
    const req = new Request(url, { method: "POST", headers: { origin, "content-type": "application/json" }, body, duplex: "half" } as RequestInit);
    assert.equal((await route.POST(req)).status, 403);
    db.update(users).set({ role: "admin" }).where(eq(users.id, "admin")).run();
    assert.throws(() => saveCrate("reader", { ...input, toolReviews: selection }), CrateForbidden);
    assert.deepEqual(db.select().from(auditLog).all(), []);
  });

  await login();
  const created = await send("POST", input);
  assert.equal(created.status, 201);
  const { crates: [team], services }: ReturnType<typeof crateSettings> = await created.json();
  const other = saveCrate("admin", { ...input, name: "Other" });
  const { id } = team;
  const edit = { ...team, toolReviews: selection };
  const grants = schema.flatCrateServices;
  const granted = () => db.select().from(grants).orderBy(grants.crateId, grants.userId, grants.service).all();
  const before = granted();
  db.delete(auditLog).run();

  await t.test("starts off and presents assigned public, private, read and write tools separately from members", () => {
    assert.deepEqual(team.toolReviews, []);
    assert.deepEqual(approvalTools(id, "jira"), []);
    assert.equal(requiresApproval(id, "jira", "create_issue"), false);
    const render = (reviews: FlatCrate["toolReviews"]) => renderToStaticMarkup(createElement(TeamToolReviews, {
      members, services, reviews, onChange: () => {},
    }));
    const html = render([]);
    assert.match(html, /Human review is off by default/);
    assert.match(html, /type="search".*Find a service or tool/);
    assert.match(html, /Require review for create_issue and jira_create_issue/);
    assert.match(html, /Require review for Lookup in Company/);
    assert.match(html, /Require review for get_issue and jira_get_issue/);
    assert.doesNotMatch(html, /checked=""|download_attachment|gmail_create_draft/);
    assert.match(render(selection), /Require review for create_issue and jira_create_issue[^>]+checked=""/);
    assert.match(render([{ service: "jira", tools: ["removed_tool"] }]), /Remove unavailable rules/);
    const names = services.find(s => s.id === bundle.id)!.reviewChoices.flat();
    assert.ok(names.includes(bundle.tools[0]) && names.includes(bundle.writes![0]));
  });

  await t.test("rejects unassigned, unregistered, denied, duplicate, wildcard and member-level rules atomically", async () => {
    for (const toolReviews of [undefined, true, [jira, jira], [{ ...jira, userId: "reader" }], [{ service: "unknown", tools: ["Lookup"] }],
      [{ service: "google", tools: ["gmail_create_draft"] }], ...[[], ["Lookup"], ["create_issue", "create_issue"], ["create_*"],
        ["download_attachment"], ["create_issue", "missing"], ["CREATE_ISSUE"], ["create_issue "]].map(tools => [{ service: "jira", tools }])]) {
      assert.equal((await send("PUT", { ...team, toolReviews })).status, 400);
    }
    assert.equal((await send("PUT", { ...edit, members: [{ ...members[0], toolReviews: [jira] }, members[1]] })).status, 400);
    assert.equal((await send("PUT", { ...edit, members: [members[1]] })).status, 400);
    assert.deepEqual(db.select().from(reviews).all(), []);
    assert.deepEqual(db.select().from(auditLog).all(), []);
    assert.deepEqual(granted(), before);
  });

  await t.test("round-trips and audits exact choices for just this team without changing grants", async () => {
    db.$client.exec("CREATE TRIGGER no_regrant BEFORE INSERT ON flat_crate_member_services BEGIN SELECT RAISE(ABORT, 'regrant'); END");
    assert.equal((await send("PUT", edit)).status, 200);
    assert.equal((await send("PUT", team)).status, 409);
    const response = await send("GET");
    assert.equal(response.headers.get("cache-control"), "no-store");
    const [saved]: FlatCrate[] = (await response.json()).crates;
    assert.equal(saved.revision, 2);
    assert.deepEqual(saved.members, team.members);
    for (const row of selection) {
      const expected = row.service === "jira" ? ["create_issue", "jira_create_issue"] : [...row.tools].sort();
      assert.deepEqual(approvalTools(id, row.service), expected);
      assert.deepEqual(saved.toolReviews.find(r => r.service === row.service)?.tools, expected);
      for (const tool of expected) assert.equal(requiresApproval(id, row.service, tool), true);
    }
    for (const scope of [other, "personal", "", undefined, null]) {
      assert.deepEqual(approvalTools(scope, "jira"), []);
      assert.equal(requiresApproval(scope, "jira", "create_issue"), false);
    }
    assert.equal(requiresApproval(id, "jira", "update_issue"), false);
    assert.equal(requiresApproval(id, "company-test", "create_issue"), false);
    assert.equal(requiresApproval(id, "company-test", "lookup"), false);
    assert.equal(serviceModeFor("writer", id, "jira"), null);
    assert.equal(serviceModeFor("reader", id, "jira"), "read");
    assert.equal("toolReviews" in cratesFor("reader")[0], false);
    assert.deepEqual(granted(), before);
    assert.deepEqual(db.select().from(schema.serviceSettings).all(), []);
    const events = db.select().from(auditLog).all();
    assert.equal(events.length, 1);
    assert.equal(events[0].actorUserId, "admin");
    assert.equal(events[0].action, "flatcode.crate.update");
    assert.deepEqual(events[0].metadata, { id, deployment: false, revision: 2, allowAddons: false, members: team.members,
      toolReviews: selection.map(row => ({ ...row, tools: approvalTools(id, row.service) })) });
  });

  await t.test("links either Jira spelling, even if only one was stored, without inferring unrelated aliases", () => {
    for (const tool of ["create_issue", "update_issue", "assign_issue", "transition_issue", "create_issue_link", "add_comment", "add_worklog", "get_issue"]) {
      const pair = [tool, `jira_${tool}`].sort();
      for (const name of pair) assert.deepEqual(resolveReviews("jira", [name]), pair);
    }
    assert.deepEqual(resolveReviews("company-test", ["create_issue"]), ["create_issue"]);
    db.insert(reviews).values({ crateId: other, service: "jira", tool: "jira_assign_issue" }).run();
    assert.equal(requiresApproval(other, "jira", "assign_issue"), true);
    assert.equal(requiresApproval(id, "jira", "assign_issue"), false);
    db.insert(reviews).values({ crateId: other, service: "jira", tool: "obsolete" }).run();
    assert.equal(requiresApproval(other, "jira", "create_issue"), true);
    assert.ok(approvalTools(other, "jira").includes("update_issue"));
    assert.equal(requiresApproval(other, "company-test", "Lookup"), false);
  });

  await t.test("rolls back on audit failure, then clears reviews without touching the other team", async sub => {
    const warnings = sub.mock.method(console, "error", () => {});
    const clear = { ...team, revision: 2 };
    db.$client.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT, 'private-marker'); END");
    const failed = await send("PUT", clear);
    assert.equal(failed.status, 500);
    assert.doesNotMatch(await failed.text() + JSON.stringify(warnings.mock.calls), /private-marker/);
    assert.equal(requiresApproval(id, "jira", "create_issue"), true);
    db.$client.exec("DROP TRIGGER fail_audit");
    assert.equal((await send("PUT", clear)).status, 200);
    assert.deepEqual(approvalTools(id, "jira"), []);
    assert.deepEqual(db.select().from(auditLog).all().at(-1)?.metadata,
      { id, deployment: false, revision: 3, allowAddons: false, members: team.members, toolReviews: [] });
    assert.equal(requiresApproval(other, "jira", "assign_issue"), true);
    assert.deepEqual(granted(), before);
  });

  await t.test("the service API no longer accepts or returns an approval preset", async () => {
    const { GET, PATCH } = await import("@/app/api/portal/services/[service]/route");
    const endpoint = `${origin}/api/portal/services/jira`, params = Promise.resolve({ service: "jira" });
    const state = await (await GET(new Request(endpoint), { params })).json();
    assert.equal("writePolicy" in state || "writeOptions" in state, false);
    const result = await PATCH(new Request(endpoint, { method: "PATCH", headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ writePolicy: "automatic", hidden: true }) }), { params });
    assert.equal(result.status, 400);
    assert.deepEqual(db.select().from(schema.serviceSettings).all(), []);
  });
});
