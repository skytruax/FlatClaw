import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

test("per-user managed services (offline)", async (t) => {
  process.env.PORTAL_DB_PATH = ":memory:";
  process.env.PORTAL_SECRETS_KEY = randomBytes(32).toString("hex");
  process.env.FLATCLAW_COMPANY_MCP = "";
  process.env.PORTAL_PUBLIC_URL = "https://portal.example";
  const { db, schema } = await import("@/lib/db/client");
  migrate(db, { migrationsFolder: "./lib/db/migrations" });
  for (const id of ["owner", "admin"]) db.insert(schema.users).values({
    id, role: id === "owner" ? "user" : "admin", email: `${id}@example.org`, passwordHash: "unused",
  }).run();
  await import("./crate-read.plugin");
  await import("./google.plugin");
  await import("./jira.plugin");
  const { getManagedMcpService, managedMcpEntry, provisionManagedMcpForUser } = await import("../managed-mcp");
  const { crateTransport } = await import("./crate-adapters");
  const { readServiceCredential } = await import("@/lib/credentials/service-vault");
  const { canConnect, liveServiceActor } = await import("@/lib/credentials/service-access");
  const { browserBinding, browserCallback } = await import("@/lib/credentials/oauth-browser");
  const token = () => randomBytes(20).toString("hex");
  const keys = { fireflies: token(), figma: token(), slack: `xoxp-${token()}` };
  let reply: unknown;
  let lastUrl = new URL("https://example.org");
  let headers = new Headers();
  let body = "";
  const request = t.mock.method(globalThis, "fetch", async (url: string | URL, init: RequestInit) => {
    lastUrl = new URL(url);
    headers = new Headers(init.headers);
    body = String(init.body ?? "");
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    return Response.json(reply);
  });

  const channel = "C1234567";
  const cases = [
    { service: "fireflies", origin: "https://api.fireflies.ai", field: "apiKey",
      identity: { data: { user: { user_id: "member" } } }, calls: [
        ["list_transcripts", { keyword: "query { example }" }, { data: { transcripts: [] } }, "/graphql"],
        ["get_transcript", { transcriptId: "example" }, { data: { transcript: { sentences: [] } } }, "/graphql"],
        ["get_summary", { transcriptId: "example" }, { data: { transcript: { summary: {} } } }, "/graphql"],
      ] },
    { service: "figma", origin: "https://api.figma.com", field: "accessToken", identity: { id: "member" }, calls: [
      ["get_file", { fileKey: "file" }, { document: {} }, "/v1/files/file"],
      ["get_nodes", { fileKey: "file", ids: ["1:2"] }, { nodes: {} }, "/v1/files/file/nodes"],
      ["list_comments", { fileKey: "file" }, { comments: [] }, "/v1/files/file/comments"],
    ] },
    { service: "slack", origin: "https://slack.com", field: "userToken",
      identity: { ok: true, user_id: "member", team_id: "team" }, calls: [
        ["list_channels", {}, { ok: true, channels: [] }, "/api/conversations.list"],
        ["read_channel", { channel }, { ok: true, messages: [] }, "/api/conversations.history"],
        ["read_thread", { channel, ts: "123.456" }, { ok: true, messages: [] }, "/api/conversations.replies"],
        ["search_messages", { query: "example" }, { ok: true, messages: { total: 0, matches: [] } }, "/api/search.messages"],
      ] },
  ] as const;

  const crateId = `crate-${"1".repeat(32)}`, other = `crate-${"2".repeat(32)}`;
  db.insert(schema.flatCrates).values([{ id: crateId, name: "Example" }, { id: other, name: "Other" }]).run();
  for (const { service, origin, field, identity, calls } of cases) {
    await t.test(`${service}: only fixed reads, sealed per-user secrets and no agent entry`, async () => {
      const svc = getManagedMcpService(service)!;
      assert.equal(svc.crateOnly, true);
      assert.equal(await provisionManagedMcpForUser(service, "owner"), null);
      await assert.rejects(managedMcpEntry(svc, "owner", "agent", async () => token()), /FlatCrate/);
      db.insert(schema.serviceSettings).values({ service, enabled: true, hidden: false, updatedAt: new Date() }).run();
      db.insert(schema.flatCrateMembers).values([{ crateId, userId: "owner" }, { crateId: other, userId: "owner" }]).run();
      db.insert(schema.flatCrateServices).values([crateId, other].map(crateId => ({ crateId, userId: "owner", service, mode: "read" as const }))).run();
      const secret = keys[service];
      reply = { ok: false, errors: [{ message: secret }] };
      await assert.rejects(svc.setCredential!("owner", { [field]: secret }));
      assert.equal((await svc.readStatus("owner")).connected, false);
      reply = identity;
      await svc.setCredential!("owner", { [field]: secret });
      const status = await svc.readStatus("owner");
      assert.equal(status.connected, true);
      assert.ok(!JSON.stringify(status).includes(secret));
      assert.ok(!JSON.stringify(db.select().from(schema.serviceCredentials).all()).includes(secret));
      assert.equal((await readServiceCredential("owner", service))?.secret, secret);
      assert.equal(await readServiceCredential("other", service), null);
      const client = new Client({ name: "fixture", version: "1" });
      await client.connect(await crateTransport("owner", service, crateId));
      const { tools } = await client.listTools();
      const extraReads = service === "figma" ? ["whoami", "get_figma_data", "download_figma_images", "get_comments", "get_dev_resources", "get_local_variables"] : [];
      assert.deepEqual(tools.map((tool) => tool.name), [...calls.map(([name]) => name), ...extraReads]);
      for (const [name, args, response, path] of calls) {
        reply = response;
        const result = await client.callTool({ name, arguments: args });
        assert.ok(!result.isError, name);
        assert.equal(lastUrl.origin, origin);
        assert.equal(lastUrl.pathname, path);
        assert.ok(!lastUrl.href.includes(secret));
        assert.equal(service === "figma" ? headers.get("X-Figma-Token") : headers.get("Authorization"),
          service === "figma" ? secret : `Bearer ${secret}`);
        if (name === "list_transcripts") assert.ok(!JSON.parse(body).query.includes("example"));
        assert.ok(!JSON.stringify(result).includes(secret));
      }
      const before = request.mock.callCount();
      for (const name of [calls[0][0], "unknown"]) {
        assert.ok((await client.callTool({ name, arguments: { url: "https://example.org" } })).isError);
      }
      assert.equal(request.mock.callCount(), before);
      const [name, args] = calls[0];
      reply = { private: secret };
      const failure = await client.callTool({ name, arguments: args });
      assert.ok(failure.isError && !JSON.stringify(failure).includes(secret));
      reply = identity;
      await svc.setCredential!("owner", { [field]: `${secret}2` });
      assert.ok((await svc.readStatus("owner")).updatedAt! > status.updatedAt!);
      const callsBeforeRevoke = request.mock.callCount();
      const settings = schema.serviceSettings;
      db.update(settings).set({ enabled: false }).where(eq(settings.service, service)).run();
      assert.deepEqual((await client.listTools()).tools, []);
      assert.ok((await client.callTool({ name, arguments: args })).isError);
      db.update(settings).set({ enabled: true }).where(eq(settings.service, service)).run();
      // The other crate still grants this service. It must not revive this client.
      db.delete(schema.flatCrateMembers).where(eq(schema.flatCrateMembers.crateId, crateId)).run();
      assert.deepEqual((await client.listTools()).tools, []);
      assert.ok((await client.callTool({ name, arguments: args })).isError);
      assert.equal(request.mock.callCount(), callsBeforeRevoke);
      db.delete(schema.flatCrateMembers).run();
      await assert.rejects(svc.setCredential!("owner", { [field]: secret }), /not assigned/);
      db.insert(schema.flatCrateMembers).values({ crateId, userId: "owner" }).run();
      db.insert(schema.flatCrateServices).values({ crateId, userId: "owner", service, mode: "read" }).run();
      await svc.deleteCredential("owner");
      assert.ok((await client.callTool({ name, arguments: args })).isError);
      db.delete(schema.flatCrateMembers).run();
      await client.close();
    });
  }

  await t.test("live roles, member mode, JSON and same-origin checks fail closed", () => {
    const origin = "https://portal.example";
    const post = (source = origin, type = "application/json") => new Request(origin, {
      method: "POST", headers: { origin: source, "content-type": type },
    });
    const owner = { id: "owner", role: "user" }, admin = { id: "admin", role: "admin" };
    const code = (v: ReturnType<typeof liveServiceActor>) => v instanceof Response ? v.status : 200;
    assert.equal(code(liveServiceActor(post(), "owner", false)), 401);
    assert.equal(code(liveServiceActor(post(), "owner", true, owner)), 200);
    assert.equal(code(liveServiceActor(post(), "owner", true, admin)), 403);
    assert.equal(code(liveServiceActor(post(), "admin", false, { ...owner, role: "admin" })), 403);
    assert.equal(code(liveServiceActor(post(), "owner", false, { id: "removed", role: "admin" })), 403);
    assert.equal(code(liveServiceActor(post("https://other.example"), "owner", true, owner)), 403);
    assert.equal(code(liveServiceActor(post(origin, "text/plain"), "owner", true, owner)), 415);
  });

  await t.test("only assigned owners can connect; admins cannot supply another user's identity", async () => {
    const svc = getManagedMcpService("figma")!;
    const actor = { actorId: "owner", isAdmin: false };
    assert.equal(await canConnect(actor, "owner", svc), false);
    db.insert(schema.flatCrateMembers).values([{ crateId, userId: "owner" }, { crateId, userId: "admin" }]).run();
    db.insert(schema.flatCrateServices).values({ crateId, userId: "admin", service: "figma", mode: "write" }).run();
    assert.equal(await canConnect(actor, "owner", svc), false);
    db.insert(schema.flatCrateServices).values({ crateId, userId: "owner", service: "figma", mode: "read" }).run();
    assert.equal(await canConnect(actor, "owner", svc), true);
    assert.equal(await canConnect({ actorId: "admin", isAdmin: true }, "owner", svc), false);
    db.delete(schema.flatCrateMembers).run();
    assert.equal(await canConnect(actor, "owner", svc), false);
  });

  await t.test("Jira pins HTTPS workspace and verifies credentials before save", async () => {
    const svc = getManagedMcpService("jira")!;
    const creds = { email: "user@example.org", apiToken: token() };
    const before = request.mock.callCount();
    for (const workspaceUrl of ["http://example.atlassian.net", "https://example.atlassian.net.evil.example", "https://example.atlassian.net@evil.example", "https://localhost", "https://example.atlassian.net/path"]) {
      await assert.rejects(svc.setCredential!("owner", { ...creds, workspaceUrl }));
    }
    assert.equal(request.mock.callCount(), before);
    reply = { accountId: "example", active: true };
    await svc.setCredential!("owner", { ...creds, workspaceUrl: "https://example.atlassian.net/" });
    assert.equal(lastUrl.href, "https://example.atlassian.net/rest/api/3/myself");
    assert.ok(!JSON.stringify(await svc.readStatus("owner")).includes(creds.apiToken));
    assert.equal((await svc.readStatus("other")).connected, false);
  });

  await t.test("Google requires explicit consent and verified identity; no merged unrelated grants", async () => {
    const google = getManagedMcpService("google")!.auth;
    assert.equal(google.kind, "oauth");
    assert.equal(google.authorizationParams?.prompt, "select_account consent");
    assert.notEqual(google.authorizationParams?.include_granted_scopes, "true");
    for (const scope of ["tasks", "presentations", "forms.body", "chat.messages"]) {
      assert.ok(google.scopes.includes(`https://www.googleapis.com/auth/${scope}`));
    }
    assert.ok(!google.scopes.some((scope) => /cloud-platform/.test(scope)));
    const req = new Request("https://portal.example");
    const { redirectUri, cookie } = browserCallback(req, "google");
    assert.ok(cookie.secure && cookie.httpOnly && cookie.sameSite === "lax");
    assert.notEqual(browserBinding("fixture", true), browserBinding("fixture", false));
    const access = token(), refresh = token();
    const exchange = () => google.exchangeCode(token(), "public", token(), redirectUri!, "p".repeat(43));
    reply = { access_token: access, refresh_token: refresh, expires_in: 3600, scope: "openid" };
    await assert.rejects(exchange());
    const mock = t.mock.method(globalThis, "fetch", async (url: URL | string) => {
      if (String(url) === "https://oauth2.googleapis.com/token") return Response.json({
        access_token: access, refresh_token: refresh, expires_in: 3600, scope: google.scopes.join(" "),
      });
      assert.equal(String(url), "https://openidconnect.googleapis.com/v1/userinfo");
      return Response.json({ email: "user@example.org", email_verified: true });
    });
    const bundle = await exchange();
    assert.equal(bundle.identity, "user@example.org");
    const { setServiceOauthToken, readServiceOauthStatus, readServiceOauthToken, deleteServiceOauthToken } = await import("@/lib/credentials/oauth");
    await setServiceOauthToken("owner", "google", bundle);
    const stored = JSON.stringify(db.select().from(schema.serviceOauthTokens).all());
    assert.ok(!stored.includes(access) && !stored.includes(refresh));
    assert.equal((await readServiceOauthStatus("other", "google")).connected, false);
    const old = (await readServiceOauthToken("owner", "google"))!;
    await setServiceOauthToken("owner", "google", { accessToken: token() }, old.revision);
    assert.equal((await readServiceOauthToken("owner", "google"))?.refreshToken, refresh);
    await assert.rejects(setServiceOauthToken("owner", "google", bundle, old.revision));
    await deleteServiceOauthToken("owner", "google");
    await assert.rejects(setServiceOauthToken("owner", "google", bundle, old.revision));
    assert.equal(await readServiceOauthToken("owner", "google"), null);
    mock.mock.restore();
  });
});
