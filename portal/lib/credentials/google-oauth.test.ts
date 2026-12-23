import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { NextRequest } from "next/server";

const random = () => randomBytes(32).toString("base64url");
const origin = "https://portal.example";
const service = "google";
const redirectUri = `${origin}/api/portal/oauth/google/callback`;
const appEndpoint = `${origin}/api/portal/services/google/oauth-app`;
const userEndpoint = (id: string) => `${origin}/api/portal/users/${id}/services`;
const ctx = (userId = "one") => ({ params: Promise.resolve({ service, userId }) });

test("Google Workspace browser authorization and refresh through Portal (offline)", async t => {
  Object.assign(process.env, {
    PORTAL_DB_PATH: ":memory:", PORTAL_SECRETS_KEY: randomBytes(32).toString("hex"),
    PORTAL_PUBLIC_URL: origin, AUTH_URL: origin, AUTH_SECRET: random(), FLATCLAW_COMPANY_MCP: "",
  });
  const { db, schema } = await import("@/lib/db/client");
  migrate(db, { migrationsFolder: "./lib/db/migrations" });
  const { users, flatCrateServices, serviceSettings, serviceOauthTokens, auditLog } = schema;
  const members = ["one", "two"];
  const crateId = `crate-${"3".repeat(32)}`;
  for (const id of [...members, "admin"]) {
    db.insert(users).values({ id, role: id === "admin" ? "admin" : "user", email: `${id}@example.org`, passwordHash: "unused" }).run();
  }
  db.insert(schema.flatCrates).values({ id: crateId, name: "Workspace" }).run();
  db.insert(schema.flatCrateMembers).values(members.map(userId => ({ crateId, userId }))).run();
  const assign = (userId: string) => db.insert(flatCrateServices).values({ crateId, userId, service, mode: "read" }).run();
  members.forEach(assign);
  db.insert(serviceSettings).values({ service, enabled: true, hidden: false }).run();

  // Exercise Auth.js JWTs and live Portal role/grant checks. Stub only the
  // Next request context and outbound HTTP; no real agent or provider account.
  const { encode } = await import("next-auth/jwt");
  const salt = "__Secure-authjs.session-token";
  const headers = new Headers({ host: "portal.example" });
  async function signIn(id: string) {
    const token = await encode({ token: { id, role: id === "admin" ? "admin" : "user" }, salt, secret: process.env.AUTH_SECRET! });
    headers.set("cookie", `${salt}=${token}`);
  }
  t.mock.method(createRequire(import.meta.url)("next/headers"), "headers", async () => headers);
  const app = await import("@/app/api/portal/services/[service]/oauth-app/route");
  const { GET: start } = await import("@/app/api/portal/users/[userId]/services/[service]/oauth/start/route");
  const { GET: finish } = await import("@/app/api/portal/oauth/[service]/callback/route");
  const { GET: list } = await import("@/app/api/portal/users/[userId]/services/route");
  const { DELETE: disconnect } = await import("@/app/api/portal/users/[userId]/services/[service]/route");
  const { browserCallback } = await import("./oauth-browser");
  const { readServiceOauthToken } = await import("./oauth");
  const { readOauthApp } = await import("./oauth-app");
  const { getValidServiceAccessToken } = await import("./oauth-token-bridge");
  const { getManagedMcpService } = await import("@/lib/openclaw/managed-mcp");
  const google = getManagedMcpService(service)!.auth;
  assert.equal(google.kind, "oauth");
  const required = ["openid", ...[
    "userinfo.email", "gmail.modify", "gmail.settings.basic", "calendar", "drive", "spreadsheets", "documents",
    "presentations", "forms.body", "forms.responses.readonly", "tasks", "chat.spaces.readonly", "chat.memberships.readonly",
    "chat.messages", "contacts", "contacts.other.readonly", "directory.readonly",
  ].map(scope => `https://www.googleapis.com/auth/${scope}`)];
  assert.deepEqual(google.scopes, required);
  const clientId = "123456-web.apps.googleusercontent.com";
  const otherClient = "123456-other.apps.googleusercontent.com";
  const clientSecret = random();
  const spoof = { "x-forwarded-host": "wrong.example", "x-forwarded-proto": "http" };
  const status = () => app.GET(new Request(appEndpoint, { headers: spoof }), ctx());
  const configure = (fields: object, from = origin) => app.PATCH(new Request(appEndpoint, {
    method: "PATCH", headers: { origin: from, "content-type": "application/json", ...spoof }, body: JSON.stringify(fields),
  }), ctx());
  const clear = () => app.DELETE(new Request(appEndpoint, { method: "DELETE", headers: { origin } }), ctx());
  const remove = (id: string) => disconnect(new Request(`${userEndpoint(id)}/google?member=1`, { method: "DELETE", headers: { origin } }), ctx(id));
  const begin = (id = "one", site = "same-origin") => start(new Request(`${userEndpoint(id)}/google/oauth/start?member=1`, {
    headers: { "sec-fetch-site": site, ...spoof },
  }), ctx(id));
  const stored = (id = "one") => readServiceOauthToken(id, service);
  const get = () => getValidServiceAccessToken("one", service);
  const requests: URLSearchParams[] = [];
  const grant = { access_token: random(), refresh_token: random(), token_type: "Bearer", expires_in: 45,
    scope: required.join(" ").replace("https://www.googleapis.com/auth/userinfo.email", "email") };
  const approved = { email: "member@example.org", email_verified: true };
  let profile: object = approved;
  let issue = async () => Response.json(grant);
  let bearer = "";
  t.mock.method(globalThis, "fetch", async (url: URL | string, init: RequestInit) => {
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    assert.equal(init.credentials, "omit");
    if (String(url) === "https://openidconnect.googleapis.com/v1/userinfo") {
      bearer = new Headers(init.headers).get("authorization")!;
      return Response.json(profile);
    }
    assert.equal(String(url), "https://oauth2.googleapis.com/token");
    assert.equal(init.method, "POST");
    const body = new URLSearchParams(String(init.body));
    assert.equal(body.get("client_secret"), clientSecret);
    assert.equal(body.get("client_id"), clientId);
    requests.push(body);
    return issue();
  });

  async function consent(id = "one") {
    const response = await begin(id);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    const url = new URL(response.headers.get("location")!);
    const q = url.searchParams;
    assert.equal(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
    assert.equal(q.get("client_id"), clientId);
    assert.equal(q.get("redirect_uri"), redirectUri);
    assert.equal(q.get("response_type"), "code");
    assert.equal(q.get("scope"), required.join(" "));
    assert.equal(q.get("access_type"), "offline");
    assert.deepEqual(q.getAll("prompt"), ["select_account consent"]);
    assert.equal(q.has("login_hint"), false);
    assert.equal(q.has("include_granted_scopes"), false);
    assert.equal(q.get("code_challenge_method"), "S256");
    const cookie = response.headers.get("set-cookie")!;
    for (const flag of ["HttpOnly", "Secure", "SameSite=lax", "Max-Age=600", "Path=/api/portal/oauth/google/callback"]) {
      assert.ok(cookie.toLowerCase().includes(flag.toLowerCase()));
    }
    const binding = cookie.split(";")[0];
    const code = random();
    const callback = (extra = "", value = binding, state = q.get("state")!) => finish(new NextRequest(
      `${redirectUri}?code=${code}&state=${state}${extra}`, { headers: { cookie: value, ...spoof } }), ctx(id));
    return { binding, callback, code, url };
  }
  const result = (response: Response) => response.headers.get("location");
  const failure = (reason: string) => `${origin}/me/flatcrates?oauth_error=google&oauth_reason=${reason}`;

  await t.test("only a live admin can save a matching Web client, secret and Portal callback", async () => {
    await signIn("one");
    assert.equal((await configure({ clientId, clientSecret })).status, 403);
    assert.equal((await status()).status, 403);
    assert.equal((await begin()).status, 412);
    await signIn("admin");
    assert.equal((await begin()).status, 403);
    assert.equal((await configure({ clientId, clientSecret }, "https://other.example")).status, 403);
    db.update(users).set({ role: "user" }).where(eq(users.id, "admin")).run();
    assert.equal((await configure({ clientId, clientSecret })).status, 403);
    db.update(users).set({ role: "admin" }).where(eq(users.id, "admin")).run();
    const initial = await (await status()).json();
    assert.equal(initial.configured, false);
    assert.equal(initial.redirectUri, redirectUri);
    for (const fields of [{ clientId: "api-key" }, { clientType: "installed" }, { clientSecret: "" },
      { redirectUri: `${redirectUri}/` }, { redirectUri: "https://wrong.example/api/portal/oauth/google/callback" }]) {
      assert.equal((await configure({ clientId, clientSecret, ...fields })).status, 400);
    }
    const saved = await (await configure({ clientId, clientSecret, clientType: "web" })).json();
    assert.equal(saved.redirectUri, redirectUri);
    assert.equal(saved.configured, true);
    assert.ok(!JSON.stringify(saved).includes(clientSecret));
    assert.equal((await configure({ clientId: otherClient })).status, 400);
    assert.equal((await configure({ clientId, redirectUri })).status, 200);
    assert.equal((await readOauthApp(service))?.clientSecret, clientSecret);
    process.env.PORTAL_PUBLIC_URL = "https://new.example";
    assert.equal((await (await status()).json()).callbackChanged, true);
    delete process.env.PORTAL_PUBLIC_URL;
    assert.equal(browserCallback(new Request(origin, { headers: { "x-forwarded-host": "evil.example" } }), service).redirectUri, null);
    assert.equal(browserCallback(new Request(origin, { headers: { "x-forwarded-host": "localhost:3000" } }), service).redirectUri, null);
    assert.equal(browserCallback(new Request("http://localhost:3000"), service).redirectUri, "http://localhost:3000/api/portal/oauth/google/callback");
    for (const url of ["http://portal.example", "https://user@portal.example", "invalid"]) {
      process.env.PORTAL_PUBLIC_URL = url;
      assert.equal(browserCallback(new Request(origin), service).redirectUri, null);
    }
    process.env.PORTAL_PUBLIC_URL = origin;
    await signIn("one");
  });

  await t.test("rejects cross-site, hidden, disabled, wrong-user, denied and unbound callbacks", async () => {
    assert.equal((await begin("one", "cross-site")).status, 403);
    assert.equal((await begin("two")).status, 403);
    for (const setting of [{ hidden: true }, { enabled: false }]) {
      const pending = await consent();
      db.update(serviceSettings).set(setting).run();
      assert.equal((await begin()).status, 403);
      assert.equal(result(await pending.callback()), failure("changed"));
      db.update(serviceSettings).set({ hidden: false, enabled: true }).run();
    }
    const first = await consent(), second = await consent();
    assert.equal((await first.callback("", "")).status, 400);
    assert.equal((await first.callback("", second.binding)).status, 400);
    assert.equal((await first.callback("", first.binding, "modified")).status, 400);
    assert.equal((await first.callback("&state=duplicate")).status, 400);
    const later = Date.now() + 601_000;
    const clock = t.mock.method(Date, "now", () => later);
    try {
      assert.equal((await first.callback()).status, 400);
    } finally {
      clock.mock.restore();
    }
    assert.equal(result(await first.callback("&iss=https://untrusted.example")), failure("expired"));
    assert.equal(result(await first.callback(`&error=access_denied&error_description=${random()}`)), failure("denied"));
    await signIn("two");
    assert.equal((await second.callback()).status, 403);
    await signIn("one");
    await assert.rejects(google.exchangeCode(random(), clientId, clientSecret, redirectUri));
    assert.equal(requests.length, 0);
  });

  await t.test("S256 exchange, verified email, encrypted per-member grants and no browser secrets", async () => {
    const first = await consent();
    const response = await first.callback("&iss=https://accounts.google.com");
    // No real Gateway or assigned agent in this fixture.
    assert.equal(result(response), `${origin}/me/flatcrates?oauth_saved=google`);
    assert.match(response.headers.get("set-cookie")!, /Max-Age=0/);
    const post = requests.at(-1)!;
    assert.equal(post.get("redirect_uri"), redirectUri);
    assert.equal(post.get("code"), first.code);
    assert.equal(post.get("grant_type"), "authorization_code");
    const verifier = post.get("code_verifier")!;
    assert.equal(createHash("sha256").update(verifier).digest("base64url"), first.url.searchParams.get("code_challenge"));
    assert.equal(bearer, `Bearer ${grant.access_token}`);
    assert.equal((await first.callback()).status, 400); // stale consent
    assert.equal((await stored())?.scope, required.join(" "));
    assert.equal((await stored())?.identity, approved.email);
    assert.equal(await stored("two"), null);
    const discovery = await (await list(new Request(`${userEndpoint("one")}?member=1`), ctx())).json();
    assert.equal(discovery.services[0].auth.appConfigured, true);
    assert.equal(discovery.services[0].status.meta.reconnectRequired, false);
    const publicData = JSON.stringify([first.url.href, discovery, db.select().from(serviceOauthTokens).all(), db.select().from(auditLog).all()]);
    for (const value of [clientSecret, first.code, verifier, grant.access_token, grant.refresh_token]) assert.ok(!publicData.includes(value));
    await signIn("two");
    const another = { ...grant, access_token: random(), refresh_token: random(), expires_in: 3600 };
    issue = async () => Response.json(another);
    profile = { email: "second@example.org", email_verified: true };
    await (await consent("two")).callback();
    assert.equal((await getValidServiceAccessToken("two", service)).accessToken, another.access_token);
    assert.equal((await stored())?.refreshToken, grant.refresh_token);
    await signIn("admin");
    assert.equal((await configure({ clientId: otherClient, clientSecret: random() })).status, 409);
    assert.equal((await clear()).status, 409);
    await signIn("one");
    profile = approved;
  });

  await t.test("partial, unverified or interrupted consent never overwrites an existing grant", async () => {
    for (const [override, reason] of [
      [{ scope: required.slice(0, -1).join(" ") }, "permissions"], [{ scope: undefined }, "permissions"],
      [{ refresh_token: undefined }, "offline"], [{ token_type: "other" }, "token"],
    ] as const) {
      issue = async () => Response.json({ ...grant, access_token: random(), ...override });
      assert.equal(result(await (await consent()).callback(`&scope=${encodeURIComponent(required.join(" "))}`)), failure(reason));
    }
    profile = { ...approved, email_verified: false };
    issue = async () => Response.json(grant);
    assert.equal(result(await (await consent()).callback()), failure("identity"));
    profile = approved;
    issue = async () => Response.json({ error: "invalid_client", error_description: clientSecret }, { status: 401 });
    assert.equal(result(await (await consent()).callback()), failure("setup"));
    issue = async () => {
      db.delete(flatCrateServices).where(eq(flatCrateServices.userId, "one")).run();
      return Response.json({ ...grant, access_token: random() });
    };
    assert.equal(result(await (await consent()).callback()), failure("changed"));
    assert.equal((await begin()).status, 403);
    assign("one");
    assert.equal((await stored())?.accessToken, grant.access_token);
    assert.equal((await stored())?.refreshToken, grant.refresh_token);
  });

  await t.test("refresh preserves omitted fields, rejects revoked tokens and changed accounts, and keeps an older grant working", async () => {
    const fresh = { access_token: random(), expires_in: 45, token_type: "Bearer" };
    issue = async () => Response.json({ error: "invalid_grant", error_description: grant.refresh_token }, { status: 400 });
    await assert.rejects(get(), { message: "Google authorization failed: expired" });
    profile = { ...approved, email: "second@example.org" };
    issue = async () => Response.json(fresh);
    await assert.rejects(get(), /Account changed/);
    assert.equal((await stored())?.accessToken, grant.access_token);
    profile = approved;
    const before = requests.length;
    const values = await Promise.all([get(), get()]);
    assert.equal(requests.length, before + 1);
    assert.equal(requests.at(-1)?.get("refresh_token"), grant.refresh_token);
    assert.equal(requests.at(-1)?.get("grant_type"), "refresh_token");
    assert.ok(values.every(v => v.accessToken === fresh.access_token && !("refreshToken" in v)));
    assert.equal((await stored())?.scope, required.join(" "));
    assert.equal((await stored())?.refreshToken, grant.refresh_token);
    const rotated = random();
    issue = async () => Response.json({ ...fresh, refresh_token: rotated });
    await get();
    assert.equal((await stored())?.refreshToken, rotated);
    assert.equal((await stored("two"))?.identity, "second@example.org");

    // A member who consented before this version asked for more scopes gets the
    // scopes of that consent back on every refresh. The grant keeps working for
    // what it covers, and the status asks for a reconnect instead of every tool failing.
    const status = async () => (await (await list(new Request(`${userEndpoint("one")}?member=1`), ctx())).json()).services[0].status;
    const older = required.slice(0, 4).join(" ");
    issue = async () => Response.json({ ...fresh, scope: older });
    assert.equal((await get()).accessToken, fresh.access_token);
    assert.equal((await stored())?.scope, older);
    assert.deepEqual([(await status()).connected, (await status()).meta.reconnectRequired], [true, true]);
    issue = async () => Response.json({ ...fresh, scope: required.join(" ") });
    await get();
    assert.equal((await stored())?.scope, required.join(" "));
    assert.equal((await status()).meta.reconnectRequired, false);
  });

  await t.test("disconnect wins over pending refresh and callback, and client rotation invalidates consent", async () => {
    const pending = await consent();
    issue = async () => {
      assert.equal((await remove("one")).status, 200);
      return Response.json(grant);
    };
    await assert.rejects(get(), /changed during refresh/);
    assert.equal((await pending.callback()).status, 400);
    assert.equal(await stored(), null);
    await signIn("two");
    issue = async () => {
      assert.equal((await remove("two")).status, 200);
      return Response.json(grant);
    };
    assert.equal(result(await (await consent("two")).callback()), failure("changed"));
    assert.equal(await stored("two"), null);
    const older = await consent("two");
    await signIn("admin");
    assert.equal((await configure({ clientId: otherClient, clientSecret: random() })).status, 200);
    await signIn("two");
    assert.equal((await older.callback()).status, 400);
    assert.equal(await stored("two"), null);
    await signIn("admin");
    const cleared = await (await clear()).json();
    assert.equal(cleared.saved, false);
    assert.equal(cleared.redirectUri, redirectUri);
  });
});
