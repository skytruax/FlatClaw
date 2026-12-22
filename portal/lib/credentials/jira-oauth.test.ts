import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { NextRequest } from "next/server";

const random = () => randomBytes(32).toString("base64url");
const origin = "https://portal.example";
const redirectUri = `${origin}/api/portal/oauth/jira/callback`;
const workspace = "https://example.atlassian.net";
const api = "https://api.atlassian.com";
const service = "jira", userId = "member";
const ctx = { params: Promise.resolve({ service, userId }) };

test("Atlassian browser authorization, bridge and approvals (offline)", async t => {
  Object.assign(process.env, {
    PORTAL_DB_PATH: ":memory:", PORTAL_SECRETS_KEY: randomBytes(32).toString("hex"),
    PORTAL_PUBLIC_URL: origin, AUTH_URL: origin, AUTH_SECRET: random(), FLATCLAW_COMPANY_MCP: "",
  });
  const { db, schema } = await import("@/lib/db/client");
  migrate(db, { migrationsFolder: "./lib/db/migrations" });
  const { users, serviceSettings, serviceOauthTokens, jiraCredentials, flatCrateServices } = schema;
  for (const id of [userId, "other"]) {
    db.insert(users).values({ id, email: `${id}@example.org`, role: "user", passwordHash: "unused" }).run();
  }
  const crateId = `crate-${"7".repeat(32)}`;
  db.insert(schema.flatCrates).values({ id: crateId, name: "Example" }).run();
  db.insert(schema.flatCrateMembers).values({ userId, crateId }).run();
  db.insert(flatCrateServices).values({ userId, crateId, service, mode: "write" }).run();
  db.insert(serviceSettings).values({ service, enabled: true, hidden: false }).run();

  const { encode } = await import("next-auth/jwt");
  const salt = "__Secure-authjs.session-token";
  const jwt = await encode({ token: { id: userId, role: "user" }, salt, secret: process.env.AUTH_SECRET! });
  t.mock.method(createRequire(import.meta.url)("next/headers"), "headers", async () =>
    new Headers({ host: "portal.example", cookie: `${salt}=${jwt}` }));
  const { GET: start } = await import("@/app/api/portal/users/[userId]/services/[service]/oauth/start/route");
  const { GET: finish } = await import("@/app/api/portal/oauth/[service]/callback/route");
  const { GET: bridge } = await import("@/app/api/internal/jira-token/route");
  const { ensureCapabilityToken } = await import("@/lib/oauth/capability-tokens");
  const { getManagedMcpService } = await import("@/lib/openclaw/managed-mcp");
  const { setOauthApp } = await import("./oauth-app");
  const { readServiceOauthToken, setServiceOauthToken } = await import("./oauth");
  const { jiraBinding, setJiraCredential } = await import("./jira");
  const svc = getManagedMcpService(service)!;
  const auth = svc.browserAuth!;
  const clientId = "public-client", clientSecret = random(), code = random();
  await setOauthApp(service, { clientId, clientSecret, redirectUri });
  const legacy = { workspaceUrl: workspace, email: "member@example.org", apiToken: random() };
  await setJiraCredential(userId, legacy);
  const unscoped = await ensureCapabilityToken(userId, "jira.token");
  const cap = await ensureCapabilityToken(userId, `flatcrate:${crateId}:jira.token`);
  const token = (key = cap, ip = "127.0.0.1") => bridge(new Request(`${origin}/api/internal/jira-token`, {
    headers: { authorization: `Bearer ${key}`, "x-forwarded-for": ip },
  }));
  const saved = () => readServiceOauthToken(userId, service);
  const expire = () => db.update(serviceOauthTokens).set({ expiresAt: new Date(0) }).run();
  const exchange = () => auth.exchangeCode(code, clientId, clientSecret, redirectUri);
  const id = randomUUID();
  const productScopes = auth.scopes.filter(s => s !== "offline_access");
  const site = { url: workspace, id, scopes: productScopes };
  const split = [
    { ...site, scopes: productScopes.filter(s => !s.includes("confluence")) },
    { ...site, url: workspace + "/", scopes: productScopes.filter(s => s.includes("confluence")) },
  ];
  let available: unknown = split;
  const person = { active: true, accountId: "abc:123", accountType: "atlassian" };
  let profile: unknown = person;
  const pair = () => ({ access_token: random(), refresh_token: random(), expires_in: 3600, scope: productScopes.join(" ") });
  let grant = pair();
  let issue = async () => Response.json(grant);
  const posts: Record<string, string>[] = [];
  const dispatched: string[] = [];
  let duringRead: (() => Promise<void>) | undefined;
  t.mock.method(globalThis, "fetch", async (input: URL | string, init: RequestInit) => {
    const url = String(input);
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    assert.equal(init.credentials, "omit");
    assert.ok(init.signal);
    const headers = new Headers(init.headers);
    if (url === "https://auth.atlassian.com/oauth/token") {
      assert.equal(init.method, "POST");
      assert.equal(headers.get("Content-Type"), "application/json");
      posts.push(JSON.parse(String(init.body)));
      return issue();
    }
    assert.equal(headers.get("Authorization"), `Bearer ${grant.access_token}`);
    if (url === `${api}/oauth/token/accessible-resources`) return Response.json(available);
    if (url === `${api}/ex/jira/${id}/rest/api/3/myself`) return Response.json(profile);
    if (url === `${api}/ex/confluence/${id}/wiki/api/v2/pages/1?body-format=storage`) {
      await duringRead?.();
      return Response.json({ id: "1", title: "Page", version: { number: 1 }, body: { storage: { value: "<h2>Test</h2>" } } });
    }
    dispatched.push(`${init.method} ${url}`);
    return new Response(null, { status: 204 });
  });
  const begin = (id = userId) => start(new Request(`${origin}/api/portal/users/${id}/services/jira/oauth/start?member=1`, {
    headers: { "sec-fetch-site": "same-origin" },
  }), { params: Promise.resolve({ service, userId: id }) });
  async function consent() {
    const response = await begin();
    assert.equal(response.status, 302);
    const url = new URL(response.headers.get("location")!);
    const q = url.searchParams;
    assert.equal(url.origin + url.pathname, "https://auth.atlassian.com/authorize");
    assert.equal(q.get("audience"), "api.atlassian.com");
    assert.equal(q.get("response_type"), "code");
    assert.equal(q.get("prompt"), "consent");
    assert.equal(q.get("client_id"), clientId);
    assert.equal(q.get("redirect_uri"), redirectUri);
    assert.equal(q.get("scope"), auth.scopes.join(" "));
    assert.ok(!url.href.includes(clientSecret) && !q.has("code_challenge"));
    const binding = response.headers.get("set-cookie")!.split(";")[0];
    return (cookie = binding) => finish(new NextRequest(`${redirectUri}?code=${code}&state=${q.get("state")}`, { headers: { cookie } }), ctx);
  }

  await t.test("owner and cookie bound, no stale callback over a replacement API token", async () => {
    assert.equal(svc.auth.kind, "form");
    assert.equal((await begin("other")).status, 403);
    assert.equal((await token(unscoped)).status, 401);
    assert.equal((await token(cap, "192.0.2.1")).status, 403);
    assert.equal((await (await token()).json()).api_token, legacy.apiToken);
    const callback = await consent();
    assert.equal((await callback("")).status, 400);
    await setJiraCredential(userId, legacy);
    assert.equal((await callback()).status, 400);
    assert.equal(posts.length, 0);
  });

  await t.test("reject ambiguous, malformed, partial and echoed grants without losing stored credentials", async () => {
    for (available of [[], [site, { ...site, id: randomUUID() }], [site, { ...site, url: "https://other.atlassian.net" }],
      [{ ...site, id: "../wrong" }], [{ ...site, url: `${workspace}.example.org` }], [split[0]], [split[1]]]) {
      await assert.rejects(exchange(), /Atlassian authorization failed/);
    }
    const callback = await consent();
    assert.match((await callback()).headers.get("location")!, /oauth_error=jira/);
    available = split;
    for (profile of [{ ...person, active: false }, { ...person, accountId: grant.refresh_token }, { ...person, accountType: "app" }]) {
      await assert.rejects(exchange(), /Atlassian authorization failed/);
    }
    profile = person;
    for (const reply of [{ ...grant, scope: "read:jira-user" }, { ...grant, refresh_token: undefined },
      { ...grant, token_type: "Basic" }, { ...grant, access_token: clientSecret }]) {
      issue = async () => Response.json(reply);
      await assert.rejects(exchange(), /Atlassian authorization failed/);
    }
    issue = async () => new Response(clientSecret);
    await assert.rejects(exchange(), e => e instanceof Error && !e.message.includes(clientSecret));
    issue = async () => Response.json(grant);
    assert.equal(await saved(), null);
    assert.equal((await svc.readStatus(userId)).meta?.auth, "form");
  });

  const oldBinding = jiraBinding(userId)!;
  await t.test("one site, two product resources, encrypted vault and no secret metadata", async () => {
    for (const s of ["read:jira-work", "write:jira-work", "read:jira-user", "read:sprint:jira-software", "write:servicedesk-request",
      "read:page:confluence", "write:page:confluence", "write:comment:confluence", "offline_access"]) assert.ok(auth.scopes.includes(s));
    assert.ok(!auth.scopes.some(s => s.startsWith("manage:")));
    const callback = await consent();
    assert.match((await callback()).headers.get("location")!, /oauth_saved=jira/);
    assert.deepEqual(posts.at(-1), { grant_type: "authorization_code", client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri });
    assert.equal(db.select().from(jiraCredentials).get(), undefined);
    assert.equal((await saved())?.refreshToken, grant.refresh_token);
    assert.equal((await svc.readStatus("other")).connected, false);
    const status = await svc.readStatus(userId);
    assert.equal(status.identity, `${person.accountId} @ ${workspace}`);
    assert.equal(status.meta?.auth, "oauth");
    const raw = JSON.stringify([status, db.select().from(serviceOauthTokens).get(), db.select().from(schema.auditLog).all()]);
    for (const secret of [clientSecret, code, grant.access_token, grant.refresh_token, legacy.apiToken]) assert.ok(!raw.includes(secret));
    assert.equal((await callback()).status, 400);
  });

  const binding = jiraBinding(userId)!;
  db.update(users).set({ agentId: "agent" }).where(eq(users.id, userId)).run();
  const execute = (tool: string, args: object, key = binding) => svc.executeApproval!({
    requestedByAgentId: "agent", approverUserId: userId, targetUserId: userId, kind: tool,
    composedRequest: { tool, workspace, binding: key, args },
  });
  const section = { page_id: "1", heading_text: "Test", begin: 13, end: 13, body: "<p>One</p>", version: 1 };
  await t.test("coalesce and rotate refresh, release only access token, replay on pinned product hosts", async () => {
    expire();
    const last = grant, before = posts.length;
    grant = pair();
    const responses = await Promise.all([token(), token()]);
    for (const r of responses) {
      assert.match(r.headers.get("cache-control")!, /no-store/);
      assert.deepEqual(await r.json(), { ok: true, auth: "oauth", workspace_url: workspace, binding, cloud_id: id, access_token: grant.access_token });
    }
    assert.equal(posts.length, before + 1);
    assert.deepEqual(posts.at(-1), { grant_type: "refresh_token", client_id: clientId, client_secret: clientSecret, refresh_token: last.refresh_token });
    assert.equal((await saved())?.refreshToken, grant.refresh_token);
    await assert.rejects(execute("delete_attachment", { attachment_id: "7" }, oldBinding));
    await execute("delete_attachment", { attachment_id: "7" });
    await execute("confluence_update_page_section", section);
    assert.deepEqual(dispatched, [`DELETE ${api}/ex/jira/${id}/rest/api/3/attachment/7`, `PUT ${api}/ex/confluence/${id}/wiki/api/v2/pages/1`]);
  });

  await t.test("reject refresh under a different account or site and stale approvals after reconnect", async () => {
    expire();
    const last = grant;
    grant = pair();
    profile = { ...person, accountId: "second" };
    assert.equal((await token()).status, 502);
    profile = person;
    available = [{ ...site, url: "https://other.atlassian.net" }];
    assert.equal((await token()).status, 502);
    assert.equal((await saved())?.accessToken, last.access_token);
    available = [site];
    profile = { ...person, accountId: "second" };
    await setServiceOauthToken(userId, service, await exchange(), undefined, true);
    await assert.rejects(execute("delete_attachment", { attachment_id: "7" }));
    duringRead = () => setJiraCredential(userId, legacy);
    await assert.rejects(execute("confluence_update_page_section", section, jiraBinding(userId)!));
    assert.equal(await saved(), null);
    assert.equal(dispatched.length, 2);
    assert.equal((await (await token()).json()).api_token, legacy.apiToken);
  });

  await t.test("no resurrection after disconnect or capability release after assignment loss during refresh", async () => {
    await setServiceOauthToken(userId, service, await exchange(), undefined, true);
    expire();
    grant = pair();
    issue = async () => { await svc.deleteCredential(userId); return Response.json(grant); };
    assert.equal((await token()).status, 502);
    assert.equal(await saved(), null);
    assert.equal((await token()).status, 404);
    issue = async () => Response.json(grant);
    await setServiceOauthToken(userId, service, await exchange(), undefined, true);
    expire();
    grant = pair();
    issue = async () => { db.delete(flatCrateServices).run(); return Response.json(grant); };
    assert.equal((await token()).status, 401);
    await svc.deleteCredential(userId);
    assert.equal((await svc.readStatus(userId)).connected, false);
  });
});
