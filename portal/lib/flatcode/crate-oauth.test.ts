import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { NextRequest } from "next/server";
import { crateOAuth } from "@/lib/credentials/crate-oauth";
import { figmaTools } from "@/lib/openclaw/services/figma-tools";

const random = () => randomBytes(32).toString("base64url");
const origin = "https://portal.example";

test("OAuth exchanges use pinned endpoints and reject invalid codes and token bundles", async (t) => {
  const slack = crateOAuth("slack"), fireflies = crateOAuth("fireflies"), figma = crateOAuth("figma");
  assert.equal(slack.authorizationUrl, "https://slack.com/oauth/v2_user/authorize");
  assert.ok(slack.scopes.includes("search:read.private") && slack.scopes.includes("todos:write"));
  assert.equal(fireflies.authorizationUrl, "https://api.fireflies.ai/authorize");
  assert.deepEqual(fireflies.scopes, ["profile", "email", "meetings.upload", "askfred.read", "askfred.write"]);
  assert.equal(figmaTools.length, 12);
  assert.deepEqual(new Set(figma.scopes), new Set(figmaTools.map(({ tool }) => tool._meta?.oauthScope)));
  const code = random(), secret = random(), verifier = random(), refresh = random();
  let reply: object = {};
  const calls: { url: string; headers: Headers; body: URLSearchParams }[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    assert.equal(init.method, "POST");
    calls.push({ url: url.href, headers: new Headers(init.headers), body: new URLSearchParams(String(init.body)) });
    return Response.json(reply);
  });
  const grant = (oauth: typeof slack) => oauth.exchangeCode(code, "client", secret, origin, verifier);
  await assert.rejects(slack.exchangeCode(code, "client", secret, origin));
  await assert.rejects(figma.exchangeCode("bad\ncode", "client", secret, origin, verifier));
  assert.equal(calls.length, 0);
  const access = `xoxp-${random()}`;
  const valid = { ok: true, token_type: "Bearer", user_id: "U12345", team: { id: "T12345" },
    access_token: access, scope: slack.scopes.join(",") };
  for (const invalid of [
    { ok: false }, { access_token: `xoxb-${random()}` }, { access_token: "bad\ntoken" },
    { token_type: "bot" }, { expires_in: 0 }, { refresh_token: {} }, { scope: "users:read" }, { user_id: access },
  ]) {
    reply = { ...valid, ...invalid };
    await assert.rejects(grant(slack));
  }
  reply = valid;
  const user = await grant(slack);
  assert.equal(user.identity, "U12345 @ T12345");
  assert.equal(user.expiresAt, null);
  assert.equal(calls.at(-1)?.url, "https://slack.com/api/oauth.v2.user.access");
  assert.equal(calls.at(-1)?.body.get("resource"), "https://mcp.slack.com");
  assert.equal(calls.at(-1)?.body.get("client_secret"), secret);
  reply = { ok: true, token_type: "bearer", access_token: `xoxe.xoxp-${random()}`, refresh_token: random(), expires_in: 3600 };
  await slack.refreshAccessToken!(refresh, "client", secret);
  assert.equal(calls.at(-1)?.body.get("grant_type"), "refresh_token");
  reply = { token_type: "bearer", access_token: random(), refresh_token: refresh, expires_in: 3600, user_id_string: "1234567890123456789" };
  assert.equal((await grant(figma)).identity, "1234567890123456789");
  assert.equal(calls.at(-1)?.url, "https://api.figma.com/v1/oauth/token");
  assert.equal(calls.at(-1)?.body.get("code_verifier"), verifier);
  const basic = `Basic ${Buffer.from(`client:${secret}`).toString("base64")}`;
  assert.equal(calls.at(-1)?.headers.get("authorization"), basic);
  assert.equal(calls.at(-1)?.body.has("client_secret"), false);
  reply = { token_type: "bearer", access_token: random(), expires_in: 3600 };
  assert.equal((await figma.refreshAccessToken!(refresh, "client", secret)).refreshToken, undefined);
  assert.equal(calls.at(-1)?.url, "https://api.figma.com/v1/oauth/refresh");
  assert.equal(calls.at(-1)?.headers.get("authorization"), basic);
  assert.deepEqual(Object.fromEntries(calls.at(-1)!.body), { refresh_token: refresh });
});

test("member OAuth via Portal routes and encrypted vault (offline)", async (t) => {
  process.env.PORTAL_DB_PATH = ":memory:";
  process.env.PORTAL_SECRETS_KEY = randomBytes(32).toString("hex");
  process.env.PORTAL_PUBLIC_URL = process.env.AUTH_URL = origin;
  process.env.AUTH_SECRET = random();
  process.env.FLATCLAW_COMPANY_MCP = "";
  const userId = "owner", service = "fireflies", crateId = `crate-${"1".repeat(32)}`;
  const { db, schema } = await import("@/lib/db/client");
  migrate(db, { migrationsFolder: "./lib/db/migrations" });
  db.insert(schema.users).values({ id: userId, role: "user", email: "user@example.org", passwordHash: "unused" }).run();
  db.insert(schema.users).values({ id: "other", role: "user", email: "other@example.org", passwordHash: "unused" }).run();
  db.insert(schema.serviceSettings).values({ service, enabled: true, hidden: false, updatedAt: new Date() }).run();
  db.insert(schema.flatCrates).values({ id: crateId, name: "Example" }).run();
  db.insert(schema.flatCrateMembers).values([{ crateId, userId }, { crateId, userId: "other" }]).run();
  db.insert(schema.flatCrateServices).values([service, "figma"].map(service => ({ crateId, userId: "other", service, mode: "write" as const }))).run();
  const assign = () => db.insert(schema.flatCrateServices).values([service, "figma_canvas", "google"]
    .map(service => ({ crateId, userId, service, mode: "read" as const }))).run();
  assign();

  // Supply request headers to Auth.js, not a bypass for Portal role or membership checks.
  const salt = "__Secure-authjs.session-token";
  const { encode } = await import("next-auth/jwt");
  const session = await encode({ token: { id: userId, role: "user" }, secret: process.env.AUTH_SECRET, salt });
  const headers = new Headers({ host: "portal.example", cookie: `${salt}=${session}` });
  t.mock.method(createRequire(import.meta.url)("next/headers"), "headers", async () => headers);
  const { GET: start } = await import("@/app/api/portal/users/[userId]/services/[service]/oauth/start/route");
  const { GET: finish } = await import("@/app/api/portal/oauth/[service]/callback/route");
  const { GET: services } = await import("@/app/api/portal/users/[userId]/services/route");
  const { readServiceOauthToken, deleteServiceOauthToken } = await import("@/lib/credentials/oauth");
  const { readServiceCredential, setServiceCredential } = await import("@/lib/credentials/service-vault");
  const { getValidServiceAccessToken } = await import("@/lib/credentials/oauth-token-bridge");
  const app = await import("@/app/api/portal/services/[service]/oauth-app/route");
  const previous = random(), clientSecret = random(), access = random(), refresh = random();
  await setServiceCredential(userId, service, { secret: previous, data: { identity: "owner" } });
  const redirectUri = `${origin}/api/portal/oauth/${service}/callback`;
  const params = Promise.resolve({ service, userId });
  const base = `${origin}/api/portal/users/${userId}/services`;
  const begin = (site = "same-origin") => start(new Request(`${base}/${service}/oauth/start?member=1`, {
    headers: { "sec-fetch-site": site },
  }), { params });
  const requests: URLSearchParams[] = [];
  const grant = { access_token: access, refresh_token: refresh, token_type: "Bearer", expires_in: 45 };
  let onExchange = async (): Promise<object> => grant;
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(String(url), "https://api.fireflies.ai/token");
    const body = new URLSearchParams(String(init.body));
    assert.equal(body.get("client_secret"), clientSecret);
    assert.equal(body.get("resource"), "https://api.fireflies.ai/mcp");
    requests.push(body);
    return Response.json(await onExchange());
  });
  assert.equal((await begin("cross-site")).status, 403);
  assert.equal((await begin()).status, 412);
  await t.test("only a live administrator can configure the exact callback; the secret stays server side", async () => {
    const endpoint = `${origin}/api/portal/services/${service}/oauth-app`;
    const configure = (callback: string) => app.PATCH(new Request(endpoint, {
      method: "PATCH", headers: { origin, "Content-Type": "application/json" },
      body: JSON.stringify({ clientId: "client", clientSecret, redirectUri: callback }),
    }), { params });
    assert.equal((await configure(redirectUri)).status, 403);
    db.insert(schema.users).values({ id: "admin", role: "admin", email: "admin@example.org", passwordHash: "unused" }).run();
    const admin = await encode({ token: { id: "admin", role: "admin" }, secret: process.env.AUTH_SECRET!, salt });
    headers.set("cookie", `${salt}=${admin}`);
    assert.equal((await configure(`${redirectUri}/wrong`)).status, 400);
    assert.equal((await configure(redirectUri)).status, 200);
    const status = await (await app.GET(new Request(endpoint), { params })).json();
    assert.equal(status.configured, true);
    assert.ok(!JSON.stringify(status).includes(clientSecret));
    headers.set("cookie", `${salt}=${session}`);
  });
  const discovery = await (await services(new Request(`${base}?member=1`), { params })).json();
  assert.equal(discovery.services.some((s: { service: string }) => s.service === "figma_canvas"), false);
  assert.equal(discovery.services.some((s: { service: string }) => s.service === "figma"), false);
  const descriptor = discovery.services.find((s: { service: string }) => s.service === service);
  assert.equal(descriptor.auth.kind, "form");
  assert.equal(descriptor.auth.browserAuth.appConfigured, true);
  assert.equal(discovery.services.find((s: { service: string }) => s.service === "google").auth.kind, "oauth");
  assert.ok(!JSON.stringify(discovery).includes(previous) && !JSON.stringify(discovery).includes(clientSecret));

  async function consent() {
    const response = await begin();
    assert.equal(response.status, 302);
    const url = new URL(response.headers.get("location")!);
    const setCookie = response.headers.get("set-cookie")!;
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /Secure/);
    assert.match(setCookie, /SameSite=lax/i);
    const cookie = setCookie.split(";")[0];
    assert.equal(url.searchParams.get("resource"), "https://api.fireflies.ai/mcp");
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    const code = random();
    const callback = (binding = cookie, state = url.searchParams.get("state")!, extra = "") => finish(
      new NextRequest(`${redirectUri}?code=${code}&state=${state}${extra}`, { headers: { cookie: binding } }), { params });
    return { callback, url, cookie, code };
  }
  await t.test("CSRF, denial, invalid tokens and assignment removal do not replace a personal credential", async () => {
    const first = await consent(), second = await consent();
    assert.equal((await first.callback("")).status, 400);
    assert.equal((await first.callback(second.cookie)).status, 400);
    assert.equal((await first.callback(first.cookie, "wrong")).status, 400);
    assert.match((await first.callback(undefined, undefined, "&code=again")).headers.get("location")!, /oauth_error/);
    assert.match((await second.callback(undefined, undefined, "&error=denied")).headers.get("location")!, /oauth_error/);
    assert.equal(requests.length, 0);
    onExchange = async () => ({ ...grant, access_token: "" });
    assert.match((await (await consent()).callback()).headers.get("location")!, /oauth_error/);
    onExchange = async () => {
      db.delete(schema.flatCrateServices).where(eq(schema.flatCrateServices.userId, userId)).run();
      return grant;
    };
    assert.match((await (await consent()).callback()).headers.get("location")!, /oauth_error/);
    assert.equal(requests.length, 2);
    assert.equal(await readServiceOauthToken(userId, service), null);
    assert.equal((await readServiceCredential(userId, service))?.secret, previous);
    assign();
  });
  await t.test("a failed fallback deletion rolls back the entire OAuth switch", async () => {
    onExchange = async () => grant;
    db.$client.exec(`CREATE TRIGGER fail_delete BEFORE DELETE ON service_credentials BEGIN SELECT RAISE(ABORT, 'fixture'); END`);
    try {
      assert.match((await (await consent()).callback()).headers.get("location")!, /oauth_error/);
      assert.equal(await readServiceOauthToken(userId, service), null);
      assert.equal((await readServiceCredential(userId, service))?.secret, previous);
    } finally {
      db.$client.exec("DROP TRIGGER fail_delete");
    }
  });
  await t.test("S256 grant replaces only this user's fallback; refresh rotates once and cannot undo disconnect", async () => {
    await setServiceCredential("other", service, { secret: previous });
    onExchange = async () => grant;
    const { callback, url, code } = await consent();
    const result = await callback();
    assert.equal(result.headers.get("location"), `${origin}/me/flatcrates?oauth_connected=${service}`);
    assert.match(result.headers.get("set-cookie")!, /Max-Age=0/);
    const request = requests.at(-1)!;
    assert.equal(request.get("code"), code);
    assert.equal(request.get("redirect_uri"), redirectUri);
    const verifier = request.get("code_verifier")!;
    assert.equal(createHash("sha256").update(verifier).digest("base64url"), url.searchParams.get("code_challenge"));
    assert.ok(!url.href.includes(verifier) && !url.href.includes(clientSecret));
    assert.equal(await readServiceCredential(userId, service), null);
    assert.equal((await readServiceCredential("other", service))?.secret, previous);
    const stored = JSON.stringify([db.select().from(schema.serviceOauthTokens).all(), db.select().from(schema.auditLog).all()]);
    assert.ok(![access, refresh, code, verifier].some(value => stored.includes(value)));
    const rotated = { ...grant, access_token: random(), refresh_token: random() };
    onExchange = async () => rotated;
    const before = requests.length;
    const get = () => getValidServiceAccessToken(userId, service);
    const values = await Promise.all([get(), get()]);
    assert.equal(requests.length, before + 1);
    assert.equal(requests.at(-1)?.get("refresh_token"), refresh);
    assert.ok(values.every(value => value.accessToken === rotated.access_token && !("refreshToken" in value)));
    assert.equal((await readServiceOauthToken(userId, service))?.refreshToken, rotated.refresh_token);
    onExchange = async () => { await deleteServiceOauthToken(userId, service); return grant; };
    await assert.rejects(get(), /changed during refresh/);
    assert.equal(await readServiceOauthToken(userId, service), null);
  });
});
