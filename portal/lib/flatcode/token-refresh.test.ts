// An access token is refreshed about every hour. That is not a change of the
// connection: an open browser chat, a connected device and a pending approval
// must all carry on. A new consent or a disconnect is a change.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, mock, test } from "node:test";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

const origin = "https://portal.invalid";
const secret = randomBytes(32).toString("hex");
const random = () => randomBytes(32).toString("base64url");
const session = new Headers({ host: "portal.invalid" });
const grant = { enabled: true, modelIds: ["short"], defaultModelId: "short", services: ["google"],
  instructions: "", workspaceIds: ["shared"], weeklyTokenLimit: 5000 };
let dir: string;
let store: typeof import("@/lib/db/client");
let route: typeof import("@/app/api/portal/me/gateway/[...path]/route");

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "token-refresh-"));
  Object.assign(process.env, { PORTAL_DB_PATH: join(dir, "portal.db"), PORTAL_SECRETS_KEY: randomBytes(32).toString("hex"),
    PORTAL_PUBLIC_URL: origin, AUTH_URL: origin, AUTH_SECRET: secret, PORTAL_GATEWAY_TOKEN: "unused",
    PORTAL_OPENCLAW_STATE_DIR: join(dir, "state"), FLATCLAW_GATEWAY_MODE: "shared", FLATCLAW_COMPANY_MCP: "" });
  store = await import("@/lib/db/client");
  const { db, schema } = store;
  migrate(db, { migrationsFolder: "./lib/db/migrations" });
  for (const id of ["admin", "one"]) db.insert(schema.users).values({
    id, email: `${id}@example.invalid`, passwordHash: "unused", role: id === "admin" ? "admin" : "user", agentId: id,
  }).run();
  mock.method(createRequire(resolve("package.json"))("next/headers"), "headers", async () => session);
  const { workspacePathFor } = await import("@/lib/gateways/paths");
  await mkdir(workspacePathFor("one"), { recursive: true });
  const access = await import("@/lib/flatcode/access");
  route = await import("@/app/api/portal/me/gateway/[...path]/route");
  const { saveCatalog } = await import("@/lib/flatcode/catalog");
  const settings = await import("@/lib/settings/inference");
  settings.saveInferenceSettings({ url: "https://private.invalid/v1", apiKey: "only-on-server", api: "openai-completions",
    modelId: "upstream", contextWindow: 4096, maxOutputTokens: 512 });
  assert.equal(saveCatalog("admin", { models: [{ id: "short", name: "Short", upstream: "upstream",
    context: 4096, output: 512, places: 1, images: false }], spaces: [{ id: "shared", name: "Shared" }] }), null);
  const { getGatewayClient } = await import("@/lib/openclaw/adapter");
  mock.method(getGatewayClient(), "call", async (method: string) => {
    if (method === "config.get") {
      const blob = { agents: { entries: { one: {} } } };
      settings.applyInferenceSettings(blob, settings.openClawInferenceSettings());
      return { parsed: blob };
    }
    assert.equal(method, "models.list");
    return { models: [{ provider: "openai", id: "upstream", manualSelectionAllowed: true }] };
  });
  db.insert(schema.serviceSettings).values({ service: "google", enabled: true, hidden: false }).run();
  access.saveAccess("one", "admin", grant);
  const { encode } = await import("next-auth/jwt");
  const salt = "__Secure-authjs.session-token";
  session.set("cookie", `${salt}=${await encode({ token: { id: "one", role: "user" }, secret, salt })}`);
});

after(async () => {
  mock.restoreAll();
  store.db.$client.close();
  await rm(dir, { recursive: true, force: true });
});

async function call(path: string, revision?: string) {
  const req = new Request(`${origin}/api/portal/me/gateway/${path}`, { headers: {
    origin, "sec-fetch-site": "same-origin", "x-flatclaw-account": "one", "x-flatclaw-agent": "one",
    "x-flatclaw-workspace": "personal", ...(revision && { "x-flatclaw-revision": revision }),
  } });
  return route.GET(req, { params: Promise.resolve({ path: path.split("/") }) });
}

test("a refreshed access token keeps an open browser chat, a new consent and a disconnect end it", async () => {
  const { getManagedMcpService } = await import("@/lib/openclaw/managed-mcp");
  await import("@/lib/openclaw/services");
  const { setOauthApp } = await import("@/lib/credentials/oauth-app");
  const { consentRevision } = await import("@/lib/credentials/oauth-browser");
  const { deleteServiceOauthToken, readServiceOauthStatus, readServiceOauthToken, setServiceOauthToken } = await import("@/lib/credentials/oauth");
  const { getValidServiceAccessToken } = await import("@/lib/credentials/oauth-token-bridge");
  const google = getManagedMcpService("google")!;
  assert.equal(google.auth.kind, "oauth");
  const scopes = google.auth.kind === "oauth" ? google.auth.scopes : [];
  await setOauthApp("google", { clientId: "123456-web.apps.googleusercontent.com", clientSecret: random(),
    redirectUri: `${origin}/api/portal/oauth/google/callback` });
  const consent = (refreshToken: string) => setServiceOauthToken("one", "google", { accessToken: random(), refreshToken,
    scope: scopes.join(" "), identity: "member@example.org", expiresAt: new Date(Date.now() + 3600_000) });
  const refreshToken = random();
  await consent(refreshToken);

  // The member opens browser chat. The tab pins this revision for every later request.
  const opened = await call("session");
  assert.equal(opened.status, 200);
  const revision = opened.headers.get("x-flatclaw-revision")!;
  const panel = await opened.json();
  assert.ok(panel.config.mcp.google, "Google is offered in this session");
  const before = await google.readStatus("one");
  const stored = await readServiceOauthStatus("one", "google");
  const pendingConsent = consentRevision("one", "google");

  // The hour passes. The next Google call refreshes the token: same account, same consent.
  store.db.$client.prepare("UPDATE service_oauth_tokens SET expires_at = 0").run();
  const fetched = mock.method(globalThis, "fetch", async (url: URL | string) => {
    if (String(url) === "https://openidconnect.googleapis.com/v1/userinfo") {
      return Response.json({ email: "member@example.org", email_verified: true });
    }
    assert.equal(String(url), "https://oauth2.googleapis.com/token");
    return Response.json({ access_token: random(), expires_in: 3599, token_type: "Bearer", scope: scopes.join(" ") });
  });
  await getValidServiceAccessToken("one", "google");
  assert.ok(fetched.mock.callCount() > 0, "the token was refreshed");
  fetched.mock.restore();
  const refreshed = await readServiceOauthStatus("one", "google");
  assert.notEqual(refreshed.updatedAt?.getTime(), stored.updatedAt?.getTime(), "the row did change");
  assert.equal(refreshed.grantedAt?.getTime(), stored.grantedAt?.getTime());
  assert.equal((await readServiceOauthToken("one", "google"))?.refreshToken, refreshToken);
  assert.deepEqual(await google.readStatus("one"), { ...before, meta: { ...before.meta, expiresAt: refreshed.expiresAt?.toISOString() } });
  // A consent page that the member has open is not invalidated either.
  assert.equal(consentRevision("one", "google"), pendingConsent);

  // The tab and the device carry on.
  const next = await call("session", revision);
  assert.equal(next.status, 200);
  assert.equal((await next.json()).toolRevision, panel.toolRevision);

  // A new consent is a change: another account may be behind it.
  await consent(random());
  const regranted = await readServiceOauthStatus("one", "google");
  assert.ok(regranted.grantedAt!.getTime() > stored.grantedAt!.getTime());
  assert.notEqual(consentRevision("one", "google"), pendingConsent);
  assert.equal((await call("session", revision)).status, 409);
  const reopened = await call("session");
  assert.notEqual((await reopened.json()).toolRevision, panel.toolRevision);

  // So is a disconnect.
  const current = reopened.headers.get("x-flatclaw-revision")!;
  await deleteServiceOauthToken("one", "google");
  assert.equal((await call("session", current)).status, 409);
});
