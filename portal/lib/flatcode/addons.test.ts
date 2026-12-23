import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type { ConfigBlob } from "@/lib/openclaw/agent-roster";

test("bundled library, upgrade and grants", async t => {
  const origin = "https://portal.example";
  Object.assign(process.env, { PORTAL_DB_PATH: ":memory:", PORTAL_PUBLIC_URL: origin,
    PORTAL_SECRETS_KEY: randomBytes(32).toString("hex"), FLATCLAW_GOOGLE_MCP_ENTRY: "/app/mcp/public/google-workspace/build/index.js" });
  const { db, schema } = await import("@/lib/db/client");
  t.after(() => db.$client.close());
  migrate(db, { migrationsFolder: "./lib/db/migrations" });
  const { addonLibrary, changeAddon, installAddons } = await import("./addons");
  const { cratePermits } = await import("./connections");
  const { serviceModeFor, saveCrate, cratesFor } = await import("./crates");
  const { bundledServers, publicAddons } = await import("@/lib/openclaw/services/addon-inventory");
  const { getManagedMcpService, upgradeBundledEntries } = await import("@/lib/openclaw/managed-mcp");
  const { ensureCapabilityToken, resolveCapabilityToken } = await import("@/lib/oauth/capability-tokens");
  const { canConnect } = await import("@/lib/credentials/service-access");
  const { users, flatCrates, flatCrateMembers, flatCrateServices, serviceSettings } = schema;
  for (const id of ["member", "admin", "other"]) db.insert(users).values({ id, email: `${id}@example.org`,
    passwordHash: "unused", role: id === "admin" ? "admin" : "user" }).run();
  const send = async (workspace: string, service: string, add = true, id = "member", role = "user", from = origin) =>
    (await changeAddon(new Request(`${origin}/api/portal/me/addons`, { method: "POST",
      headers: { origin: from, "Content-Type": "application/json" }, body: JSON.stringify({ workspace, service, add }) }), { id, role })).status;
  const privateTool = bundledServers.find(s => s.private && s.upgradeTeam);
  const crate = `crate-${"1".repeat(32)}`;
  const other = `crate-${"2".repeat(32)}`;
  const name = privateTool?.upgradeTeam ?? "Example team";
  db.insert(flatCrates).values([{ id: crate, name }, { id: other, name: "Separate" }]).run();
  for (const crateId of [crate, other]) db.insert(flatCrateMembers).values({ crateId, userId: "member" }).run();
  db.insert(flatCrateServices).values([
    { crateId: crate, userId: "member", service: "google", mode: "read" },
    { crateId: crate, userId: "member", service: "slack", mode: "write" },
    { crateId: other, userId: "member", service: "jira", mode: "read" },
  ]).run();
  db.insert(serviceSettings).values([{ service: "airtable", enabled: false }, { service: "asana", enabled: true, hidden: true }]).run();
  installAddons();
  installAddons();
  const library = addonLibrary("member");
  assert.equal(library.length, publicAddons.size - 2);
  assert.ok(library.every(s => getManagedMcpService(s.id)?.toolGroups?.length && !s.personal && !s.everyone));
  for (const id of ["google", "jira", "slack", "fireflies", "figma", "notion", "lucidchart"]) assert.ok(library.some(s => s.id === id));
  for (const id of ["airtable", "asana", "caldav", "cpanel", "figma_canvas", "unknown", privateTool?.id ?? "private"]) {
    assert.ok(!library.some(s => s.id === id));
    assert.equal(await send("personal", id), 403);
  }
  await t.test("Browse lists each public Gateway tool once at its minimum grant", () => {
    db.update(serviceSettings).set({ enabled: true, hidden: false }).where(inArray(serviceSettings.service, ["airtable", "asana"])).run();
    const all = addonLibrary("member");
    assert.equal(all.length, 121);
    assert.equal(all.filter(s => s.actions.length).length, 96);
    for (const id of ["microsoft365", "entra", "teams"]) {
      const item = all.find(s => s.id === id)!;
      assert.ok(item.actions.length > item.reads.length, id);
      if (id === "microsoft365") assert.ok(item.actions.length + item.reads.length > 100);
    }
    assert.ok(all.filter(s => s.auth === "No sign-in").every(s => !s.actions.length));
    assert.deepEqual(all.map(s => s.id).sort(), [...publicAddons.keys()].sort());
    for (const item of all) {
      const svc = getManagedMcpService(item.id)!;
      const names = [...new Set(svc.toolGroups!.flatMap(group => group.tools))].sort();
      assert.ok(item.reads.length, item.id);
      assert.deepEqual(item.reads, names.filter(name => cratePermits(svc, "read", name)), item.id);
      assert.deepEqual([...item.reads, ...item.actions].sort(), names.filter(name => cratePermits(svc, "write", name)), item.id);
    }
    for (const [id, read, action] of [
      ["google", "gmail_search", "gmail_send"], ["jira", "get_issue", "confluence_create_page"],
      ["slack", "slack_search_public", "slack_send_message"], ["fireflies", "fireflies_get_summary", "fireflies_create_soundbite"],
      ["figma", "get_comments", "post_comment"],
      ["microsoft365", "get_cell_range", "write_cell_range"], ["microsoft365", "list_messages", "send_mail"],
      ["entra", "list_users", "update_group_details"], ["teams", "list_joined_teams", "send_channel_message"],
      ["azure_devops", "list_projects", "create_work_item"], ["powerbi", "list_reports", "refresh_dataset"],
      ["statuspage", "list_pages", "draft_postmortem"],
      ["discord", "list_servers", "send_message"], ["spotify", "search", "play"],
      ["pipedrive", "get-deals", "create-deal"], ["ynab", "ynab_list_plans", "ynab_set_month_budget"],
      ["deepl", "translate-text", "create-glossary"], ["x_twitter", "get_profile", "create_post"],
    ]) {
      const item = all.find(s => s.id === id)!;
      assert.ok(item.reads.includes(read) && item.actions.includes(action), id);
      assert.ok(![...item.reads, ...item.actions].some(name => ["drive_upload", "drive_download", "download_attachment"].includes(name)));
    }
  });
  assert.equal(await send("everyone", "linear", true, "member", "admin"), 403);
  assert.equal(await send("everyone", "linear", true, "admin", "user"), 403);
  assert.equal(await send("personal", "linear", true, "member", "user", "https://other.example"), 403);
  assert.equal(await send(other, "linear"), 403);
  assert.equal(await send("personal", "linear"), 200);
  assert.equal(await send("personal", "linear"), 200);
  assert.equal(serviceModeFor("member", "personal", "linear"), "read");
  assert.equal(serviceModeFor("other", "personal", "linear"), null);
  assert.equal(await send("everyone", "linear", true, "admin", "admin"), 200);
  assert.equal(serviceModeFor("other", "personal", "linear"), "read");
  assert.equal(serviceModeFor("member", other, "linear"), null);
  assert.equal(await send("everyone", "linear", false, "admin", "admin"), 200);
  assert.equal(serviceModeFor("member", "personal", "linear"), "read");
  assert.equal(serviceModeFor("other", "personal", "linear"), null);
  await t.test("Browse keeps explicit grants separate from personal, default and optional team selections", async () => {
    db.update(flatCrates).set({ allowAddons: true }).where(eq(flatCrates.id, other)).run();
    assert.equal(await send(other, "slack"), 200);
    assert.equal(await send("personal", "slack"), 200);
    assert.equal(await send("everyone", "slack", true, "admin", "admin"), 200);
    const member = addonLibrary("member");
    const slack = member.find(s => s.id === "slack")!;
    assert.ok(slack.personal && slack.everyone);
    assert.deepEqual(slack.teams, [other]);
    assert.deepEqual(slack.grants, [{ crateId: crate, mode: "write" }]);
    assert.deepEqual(member.find(s => s.id === "jira")?.grants, [{ crateId: other, mode: "read" }]);
    assert.equal(serviceModeFor("member", crate, "slack"), "write");
    assert.equal(serviceModeFor("member", other, "slack"), "read");
    assert.equal(serviceModeFor("member", "personal", "slack"), "read");
    assert.equal(serviceModeFor("other", "personal", "slack"), "read");
    assert.deepEqual(addonLibrary("other").find(s => s.id === "slack")?.grants, []);
  });
  const actor = { actorId: "member", isAdmin: false };
  await t.test("GraphQL user probes require a verified user, not just HTTP 200", async t => {
    for (const [service, data] of Object.entries({ buildkite: { viewer: { user: { id: "123" } } }, hashnode: { me: { id: "123" } } })) {
      assert.equal(await send("personal", service), 200);
      const svc = getManagedMcpService(service)!;
      const save = () => svc.setCredential!("member", { token: "fixture-token" });
      const replies = [{ errors: [{ message: "provider details" }] }, { data: { viewer: null, me: null } }, { data }];
      const probe = t.mock.method(globalThis, "fetch", async () => Response.json(replies.shift()));
      await assert.rejects(save, /Invalid credential/);
      await assert.rejects(save, /Invalid credential/);
      assert.equal((await svc.readStatus("member")).connected, false);
      await save();
      assert.equal((await svc.readStatus("member")).connected, true);
      probe.mock.restore();
      assert.equal(await send("personal", service, false), 200);
    }
  });
  await t.test("the credential probe uses the same fixed headers as the adapter and never exposes them", async t => {
    for (const [service, token, authorization] of [
      ["discord", "bot:mock-token", "Bot mock-token"],
      ["trello", "fixture-key:mock-token", 'OAuth oauth_consumer_key="fixture-key", oauth_token="mock-token"'],
      ["toggl", "mock-token", `Basic ${Buffer.from("mock-token:api_token").toString("base64")}`],
      ["close", "mock-token", `Basic ${Buffer.from("mock-token:").toString("base64")}`],
      ["harvest", "123456:mock-token", "Bearer mock-token"],
      ["copper", "operator@example.invalid:mock-token", null],
    ] as const) {
      const svc = getManagedMcpService(service)!;
      assert.equal(await send("personal", service), 200);
      const probe = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
        assert.equal(url, svc.bundle?.probe?.url);
        assert.equal(init.redirect, "error");
        assert.doesNotMatch(url, /fixture-key|mock-token/);
        assert.equal(new Headers(init.headers).get("Authorization"), authorization);
        if (service === "harvest") assert.equal(new Headers(init.headers).get("Harvest-Account-ID"), "123456");
        if (service === "copper") {
          assert.equal(new Headers(init.headers).get("X-PW-UserEmail"), "operator@example.invalid");
          assert.equal(new Headers(init.headers).get("X-PW-AccessToken"), "mock-token");
        }
        return Response.json({});
      });
      await svc.setCredential!("member", { token });
      assert.equal(probe.mock.callCount(), 1);
      assert.equal(serviceModeFor("member", "personal", service), "read");
      assert.doesNotMatch(JSON.stringify([await svc.readStatus("member"), addonLibrary("member"), db.select().from(schema.auditLog).all()]), /fixture-key|mock-token/);
      probe.mock.restore();
      assert.equal(await send("personal", service, false), 200);
    }
  });
  await t.test("new services stay opt-in and Xero requires a single organization", async t => {
    const xero = getManagedMcpService("xero")!;
    const time = getManagedMcpService("time")!;
    assert.equal(await canConnect(actor, "member", xero), false);
    assert.equal(serviceModeFor("member", "personal", "time"), null);
    assert.equal(await send("personal", "time"), 200);
    assert.equal(serviceModeFor("member", "personal", "time"), "read");
    assert.equal(serviceModeFor("other", "personal", "time"), null);
    assert.equal(serviceModeFor("member", crate, "time"), null);
    assert.equal((await time.readStatus("member")).connected, true);
    assert.equal(await send("personal", "xero"), 200);
    const one = { tenantId: "fixture", tenantType: "ORGANISATION" };
    let connections = [one, one];
    t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
      assert.equal(url, "https://api.xero.com/connections");
      assert.equal(options.redirect, "error");
      assert.equal(new Headers(options.headers).get("Authorization"), "Bearer fixture-token");
      return Response.json(connections);
    });
    const save = () => xero.setCredential!("member", { token: "fixture-token" });
    await assert.rejects(save, /one Xero organization/);
    connections = [];
    await assert.rejects(save, /one Xero organization/);
    assert.equal((await xero.readStatus("member")).connected, false);
    connections = [one];
    await save();
    assert.equal((await xero.readStatus("member")).meta?.verified, true);
    assert.equal((await xero.readStatus("other")).connected, false);
    assert.equal(cratePermits(xero, "write", "create-payment"), false);
    assert.equal(await send("personal", "time", false), 200);
    assert.equal(await send("personal", "xero", false), 200);
  });
  const svc = getManagedMcpService("linear")!;
  assert.ok(await canConnect(actor, "member", svc));
  assert.equal(await canConnect(actor, "other", svc), false);
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(url, "https://api.linear.app/graphql");
    assert.equal(options.redirect, "error");
    assert.equal(new Headers(options.headers).get("Authorization"), "test-value");
    return Response.json({ data: { viewer: { id: "one" } } });
  });
  await svc.setCredential!("member", { token: "test-value" });
  assert.equal((await svc.readStatus("member")).meta?.verified, true);
  assert.ok(!JSON.stringify([await svc.readStatus("member"), db.select().from(schema.auditLog).all(), library]).includes("test-value"));
  assert.equal(await send("personal", "linear", false), 200);
  assert.equal(await canConnect(actor, "member", svc), false);
  assert.equal(await send("personal", "google"), 200);
  await ensureCapabilityToken("member", "google.token");
  const cap = await ensureCapabilityToken("member", "flatcrate:personal:google.token");
  assert.equal((await resolveCapabilityToken(cap))?.scope, "google.token");
  assert.equal(await send("personal", "google", false), 200);
  assert.equal(await resolveCapabilityToken(cap), null);
  assert.equal(await send("personal", "google"), 200);
  assert.equal(await resolveCapabilityToken(cap), null);
  assert.notEqual(await ensureCapabilityToken("member", "flatcrate:personal:google.token"), cap);
  assert.equal(await send("personal", "google", false), 200);
  if (privateTool) {
    assert.equal(serviceModeFor("member", crate, privateTool.id), "read");
    assert.equal(serviceModeFor("other", crate, privateTool.id), null);
    assert.equal(serviceModeFor("member", other, privateTool.id), null);
    assert.equal(serviceModeFor("member", "personal", privateTool.id), null);
    assert.equal(serviceModeFor("member", crate, "slack"), "write");
    assert.equal(await send(crate, "slack", false), 409);
    assert.equal(await send(crate, "google", false), 200);
    assert.equal(await send(crate, "notion", true, "other"), 403);
    assert.equal(await send(crate, "notion"), 200);
    assert.equal(serviceModeFor("member", crate, "notion"), "read");
    saveCrate("admin", { name, allowAddons: true, members: [{ userId: "member", files: "read", services: [] }] }, { id: crate, revision: 2 });
    installAddons();
    assert.equal(serviceModeFor("member", crate, privateTool.id), null);
    assert.deepEqual(cratesFor("member").find(c => c.id === crate)?.services, [{ id: "notion", mode: "read" }]);
    saveCrate("admin", { name, allowAddons: true, members: [] }, { id: crate, revision: 3 });
    assert.equal(serviceModeFor("member", crate, "notion"), null);
    assert.equal(db.select().from(schema.teamAddons).where(eq(schema.teamAddons.crateId, crate)).all().length, 0);
  }
  const old = { command: "node", args: ["/app/mcp/public/google/build/index.js"], enabled: false };
  const blob: ConfigBlob = { mcp: { servers: { "google-sample": { ...old }, custom: { ...old },
    "caldav-sample": { command: "node", args: ["/app/mcp/public/caldav/build/index.js"] } } } };
  assert.equal(upgradeBundledEntries(blob), true);
  assert.equal(upgradeBundledEntries(blob), false);
  assert.deepEqual(blob.mcp?.servers, { "google-sample": { ...old, args: [process.env.FLATCLAW_GOOGLE_MCP_ENTRY] }, custom: old });
});
