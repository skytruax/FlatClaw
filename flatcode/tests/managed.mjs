// Linux, Node 24, WebKitWebDriver. Build portal and flatcoworker first. The test starts the
// standalone server, pinned OpenClaw, two agents and two local provider fixtures.
// FLATCODE_TEST_MCP=1 also checks tool access using a local stand-in for Jira.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { Server } from "../panel/server.js";
import { startRelay } from "../panel/relay.js";
import { openDesktop } from "../../flatcoworker/test/window.mjs";

const root = resolve(import.meta.dirname, "../../portal");
const secret = () => randomBytes(32).toString("hex");
const upstream = secret();
const privateKey = secret();
const privateId = "private/text";
let privateDown = false;
const calls = [];
let receivedAttachment = false;
const privateCalls = [];
const withMcp = process.env.FLATCODE_TEST_MCP === "1";
const model = createServer(async (req, res) => {
  if (req.url !== "/v1/chat/completions" || req.headers.authorization !== `Bearer ${upstream}`) {
    return res.writeHead(400).end();
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks));
  calls.push(body.model);
  if (JSON.stringify(body.messages).includes("item,cost") && JSON.stringify(body.messages).includes("A,3")) receivedAttachment = true;
  const message = { role: "assistant", content: "Sample reply" };
  if (withMcp && !body.stream) {
    const last = body.messages.at(-1);
    if (last.role === "tool") message.content = last.content;
    else if (last.content === "List projects") {
      const entry = body.tools?.find(t => t.function.name.endsWith("_list_projects"));
      if (entry) message.tool_calls = [{ id: "example", type: "function", function: { name: entry.function.name, arguments: "{}" } }];
    }
  }
  const usage = { prompt_tokens: 23, completion_tokens: 3 };
  if (body.stream) {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const event = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);
    event({ choices: [{ index: 0, delta: message, finish_reason: null }] });
    event({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
    event({ choices: [], usage });
    return res.end("data: [DONE]\n\n");
  }
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
    choices: [{ index: 0, message, finish_reason: "stop" }], usage,
  }));
});
const local = createServer(async (req, res) => {
  if (req.url !== "/v1/chat/completions" || req.headers.authorization !== `Bearer ${privateKey}`) {
    return res.writeHead(400).end();
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  privateCalls.push(JSON.parse(Buffer.concat(chunks)).model);
  if (privateDown) return res.writeHead(503).end();
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
    choices: [{ index: 0, message: { role: "assistant", content: "Private reply" }, finish_reason: "stop" }],
    usage: { prompt_tokens: 4, completion_tokens: 3 },
  }));
});

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

const home = await mkdtemp(join(tmpdir(), "flatcode-integration-"));
const portFinder = createServer();
const port = await listen(portFinder);
portFinder.close();
const origin = `http://127.0.0.1:${port}`;
const email = "admin@example.org", password = secret();
const officeEmail = "office@example.org", editorEmail = "editor@example.org", officePassword = secret();
const ergo = "hf:Amazon-FMR/Ergo", kimi = "hf:moonshotai/Kimi-K3.1-Pro";
let gateway;
const gatewayEnv = {};
{
  const socket = createServer();
  const gwPort = await listen(socket);
  socket.close();
  const token = secret();
  gateway = spawn("openclaw", ["gateway", "run", "--bind", "loopback", "--port", `${gwPort}`, "--auth", "token", "--allow-unconfigured"], {
    cwd: home, env: { HOME: home, PATH: process.env.PATH, OPENCLAW_GATEWAY_TOKEN: token, OPENCLAW_NO_RESPAWN: "1", OPENCLAW_SKIP_CHANNELS: "1" },
    stdio: ["ignore", "pipe", "ignore"],
  });
  const timer = setTimeout(() => gateway.kill(), 45000);
  for await (const line of createInterface({ input: gateway.stdout })) if (/\[gateway\] ready/.test(line)) break;
  clearTimeout(timer);
  assert.equal(gateway.signalCode ?? gateway.exitCode, null, "The test gateway did not start");
  gateway.stdout.resume();
  Object.assign(gatewayEnv, {
    FLATCLAW_GATEWAY_MODE: "shared", PORTAL_GATEWAY_URL: `ws://127.0.0.1:${gwPort}`, PORTAL_GATEWAY_TOKEN: token,
    PORTAL_SEED_USERS: JSON.stringify([officeEmail, editorEmail].map(email => ({ email, password: email === officeEmail ? officePassword : secret(), role: "user" }))),
    FLATCLAW_JIRA_MCP_ENTRY: resolve(import.meta.dirname, "projects-fixture.mjs"), FLATCLAW_PORTAL_BASE_URL: origin,
  });
}
const child = spawn(process.execPath, ["--import", pathToFileURL(resolve(import.meta.dirname, "portal-network-fixture.mjs")).href, "server.js"], {
  cwd: join(root, ".next/standalone"), stdio: ["ignore", "pipe", "inherit"],
  env: {
    HOME: home, PATH: process.env.PATH, HOSTNAME: "127.0.0.1", PORT: `${port}`, NODE_ENV: "production",
    AUTH_SECRET: secret(), AUTH_URL: origin, PORTAL_PUBLIC_URL: origin, PORTAL_SECRETS_KEY: secret(),
    PORTAL_DB_PATH: join(home, "portal.db"), PORTAL_MIGRATIONS_DIR: join(root, "lib/db/migrations"),
    PORTAL_ADMIN_EMAIL: email, PORTAL_ADMIN_PASSWORD: password,
    FLATCLAW_COMPANY_MCP: JSON.stringify([{ id: "orders", name: "Orders", tools: ["list_orders"] }]),
    FLATCLAW_MCP_ORDERS_URL: "https://orders.example/mcp",
    PROD_INFERENCE_URL: `http://127.0.0.1:${await listen(model)}/v1`, PROD_INFERENCE_API_KEY: upstream,
    PROD_MODEL_ID: ergo, FLATCLAW_PRIVATE_MODEL_ID: privateId, FLATCLAW_PRIVATE_INFERENCE_API_KEY: privateKey,
    FLATCLAW_PRIVATE_INFERENCE_URL: `http://127.0.0.1:${await listen(local)}/v1`,
    ...gatewayEnv,
  },
});

const cookies = new Map();
async function admin(path, method = "GET", body) {
  const form = body instanceof URLSearchParams;
  const response = await fetch(origin + "/api/" + path, {
    method, redirect: "manual", headers: {
      origin, cookie: Array.from(cookies.values()).join("; "),
      "content-type": form ? "application/x-www-form-urlencoded" : "application/json",
      "X-Auth-Return-Redirect": "1",
    }, body: form ? body : JSON.stringify(body), signal: AbortSignal.timeout(path === "auth/csrf" ? 120000 : 45000),
  });
  assert.ok(response.ok, `${path}: ${response.status}`);
  for (const value of response.headers.getSetCookie()) cookies.set(value.split("=")[0], value.split(";")[0]);
  return response.json();
}

let relay, closeDesktop;
const timeout = setTimeout(() => child.kill(), 210000);
try {
  for await (const line of createInterface({ input: child.stdout })) if (line.includes("Ready in")) break;
  assert.equal(child.exitCode, null, "Standalone server did not start");
  child.stdout.resume();
  const { csrfToken } = await admin("auth/csrf");
  console.log("Standalone Portal startup and agent provisioning complete");
  await admin("auth/callback/credentials", "POST", new URLSearchParams({ csrfToken, email, password }));
  const { user } = await admin("auth/session");
  assert.equal(user.role, "admin");
  const db = new DatabaseSync(join(home, "portal.db"), { readOnly: true });
  const seeded = db.prepare("SELECT id FROM users WHERE email = ? AND role = 'user' AND agent_id IS NOT NULL");
  const office = seeded.get(officeEmail), editor = seeded.get(editorEmail);
  db.close();
  assert.ok(office && editor, "Both users need provisioned agents");
  const url = `portal/users/${office.id}/gateway`;
  const coderUrl = `portal/users/${editor.id}/gateway`;
  const connections = `portal/users/${office.id}/services`;
  const company = `${connections}/company-orders`;
  const token = secret(), rotated = secret();
  const card = async () => (await admin(connections)).services.find(s => s.service === "company-orders");
  assert.equal((await card()).administratorManaged, true);
  // Enroll with the tenant toggle off, so this test never calls an outside service.
  assert.equal((await admin(company, "POST", { token })).tenantEnabled, false);
  assert.equal((await card()).status.connected, true);
  assert.equal((await admin(company, "POST", { token: rotated })).provisioned, null);
  const checkNoToken = (value) => {
    const serialized = JSON.stringify(value);
    assert.ok(![token, rotated, privateKey, upstream].some(key => serialized.includes(key)), "Token left the Portal");
  };
  checkNoToken(await card());
  const saved = await admin("portal/gateway", "PUT", {
    models: [
      { id: "ergo", name: "Amazon Ergo", upstream: ergo, context: 262144, output: 32768, places: 3, images: false },
      { id: "kimi", name: "Kimi K3.1 Pro", upstream: kimi, context: 262144, output: 32768, places: 3, images: true },
      { id: "local", name: "Local", provider: "flatclaw-private", upstream: privateId, context: 4096, output: 1024, places: 1, images: false },
    ],
    spaces: [{ id: "estimating", name: "Estimating" }],
  });
  assert.equal(saved.warning, undefined);
  const choices = await admin(coderUrl);
  assert.equal(choices.modelProblem, null);
  assert.deepEqual(choices.models.map(m => m.id), ["ergo", "kimi", "local"]);
  let team, secondTeam;
  if (withMcp) {
    await admin("portal/services/jira", "PATCH", { hidden: true });
    assert.deepEqual((await admin(url)).setup.find(s => s.id === "jira").steps, ["show", "enable"]);
    await admin("portal/services/jira", "PATCH", { hidden: false });
    await admin("portal/services/jira", "PATCH", { enabled: true });
    assert.deepEqual((await admin(url)).setup.find(s => s.id === "jira").steps, ["connect"]);
    const createTeam = async (name, mode) => {
      const result = await admin("portal/flatcrates", "POST", {
        name, members: [{ userId: office.id, files: "write", services: [{ id: "jira", mode }] }],
      });
      return result.crates.find(c => c.name === name);
    };
    team = await createTeam("Bid review", "read");
    secondTeam = await createTeam("Operations", "write");
  }
  const { access, services } = await admin(url);
  assert.ok(!services.some(s => s.id === "jira"));
  await admin(url, "PUT", { ...access, enabled: true, modelIds: ["ergo"], defaultModelId: "ergo", workspaceIds: ["estimating"], services: [] });
  await admin(coderUrl, "PUT", { ...access, enabled: true, modelIds: ["kimi"], defaultModelId: "kimi" });
  const laptop = await admin(coderUrl, "POST", { label: "Editor" });
  const desktop = withMcp
    ? await (await import("./member-fixture.mjs")).enroll({ origin, root, officeEmail, officePassword, apiToken: secret() })
    : await admin(url, "POST", { label: "Desktop" });
  assert.notEqual(laptop.key, desktop.key);
  const store = new Map();
  const server = new Server({ extension: { packageJSON: { version: "7.9.3" } },
    globalState: { get: k => store.get(k), update: (k, v) => store.set(k, v) },
    secrets: { store: (k, v) => store.set(k, v) } });
  const session = await server.connect(origin, laptop.key);
  checkNoToken(session);
  assert.equal(session.config.model, "flatclaw/kimi");
  assert.equal(session.config.small_model, session.config.model);
  assert.deepEqual(Object.keys(session.config.provider.flatclaw.models), ["kimi"]);
  assert.deepEqual(session.config.mcp, {});
  assert.equal(await server.refresh(), null);
  relay = await startRelay(server, () => {});
  const response = await fetch(relay.url + "/openai/chat/completions", { method: "POST",
    body: JSON.stringify({ model: "kimi", stream: true, messages: [{ role: "user", content: "Test" }] }) });
  assert.equal(response.status, 200);
  const stream = await response.text();
  assert.match(stream, /Sample reply/);
  assert.match(stream, /\[DONE\]/);
  assert.doesNotMatch(stream, /hf:moonshotai/);
  const { js, waitFor, fill, click, content } = await openDesktop({after: fn => { closeDesktop = fn; }});
  await fill("#address", origin);
  await fill("#key", desktop.key);
  await click("#sign-in");
  await waitFor(() => js($ => !$('#welcome').open && !$('#switch').disabled && $('#space').value === 'personal'));
  checkNoToken(await js(() => document.body.textContent));
  assert(await js($ => !$('#key').value));
  const selected = withMcp ? team.id : "estimating";
  const assigned = await js(() => [...document.querySelectorAll('#space option')].map(o => o.value));
  assert.deepEqual(assigned.sort(), ["personal", "estimating", ...(withMcp ? [team.id, secondTeam.id] : [])].sort());
  assert.equal(await content('#count'), '0');
  await click(withMcp ? `.team-shortcuts [value="${selected}"]` : '#projects [value="estimating"]');
  await waitFor(() => js(($, id) => $('#space').value === id && !$('#desk').inert, selected));
  await click("#choose-model");
  await waitFor(() => js($ => !!$('.model-choice[value="ergo"]')));
  assert.deepEqual(await js(() => [...document.querySelectorAll('.model-choice')].map(m => m.value)), ["ergo"]);
  await click('.model-choice[value="ergo"]');
  assert.equal(await content("#count"), withMcp ? "1" : "0");
  await admin(company, "DELETE", {});
  assert.equal((await card()).status.connected, false);
  await js($ => {
    const data = new DataTransfer();
    data.items.add(new File(['item,cost\nA,3\n'], 'test.csv', {type:'text/csv'}));
    $('#picker').files = data.files;
    $('#picker').dispatchEvent(new Event('change'));
  });
  await click("#popup[open] #buttons .primary");
  await waitFor(() => js($ => !$('#desk').inert && !!$('#files button[title="Attach test.csv"]')));
  assert.equal(await content("#attached"), "");
  await click('#files button[title="Attach test.csv"]');
  async function send(text, confirm = false) {
    const count = await js(() => document.querySelectorAll('#thread .prose').length);
    await fill('#prompt', text);
    await click('#send');
    if (confirm) {
      await waitFor(() => js($ => $('#review').open));
      assert.match(await content('#review-title'), /list_projects.*jira/);
      assert.deepEqual(JSON.parse(await content('#preview pre')), {});
      await click('#approve');
    }
    await waitFor(() => js(($, n) => !$('#prompt').disabled && document.querySelectorAll('#thread .prose').length > n, count));
    return js(() => [...document.querySelectorAll('#thread .prose')].at(-1).textContent.trim());
  }
  assert.equal(await send("Summarize"), "Sample reply");
  assert.ok(receivedAttachment, "Selected workspace contents did not reach the local fixture");
  // Probe the server independently of the client's model/tool allowlist.
  const probe = (path, body, workspace) => fetch(`${origin}/api/flatcode/v1/${path}`, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(30000),
    headers: { authorization: `Bearer ${desktop.key}`, "x-flatcode-panel": "7.9.3", "x-flatcode-device": "fixture",
      ...(workspace && { "x-flatclaw-workspace": workspace }),
      accept: "application/json, text/event-stream", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const messages = [{ role: "user", content: "Test" }];
  const denied = await probe("openai/chat/completions", { model: "kimi", messages });
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).error.code, "model_not_allowed");
  assert.equal((await fetch(relay.url + "/openai/chat/completions", { method: "POST",
    body: JSON.stringify({ model: "ergo", messages }) })).status, 403);
  assert.deepEqual(calls, [kimi, ergo]);
  assert.equal((await admin(url)).used, 26);
  assert.equal((await admin(coderUrl)).used, 26);
  console.log("Two user policies, separate model routing, usage and cross-model refusal passed");
  if (withMcp) {
    const rpc = async (method, params = {}, workspace = team.id) => {
      const res = await probe("mcp/jira", { jsonrpc: "2.0", id: 1, method, params }, workspace);
      assert.equal(res.status, 200);
      return (await res.json()).result;
    };
    assert.equal((await fetch(relay.url + "/mcp/jira", { method: "POST",
      headers: { accept: "application/json, text/event-stream", "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) })).status, 403);
    assert.deepEqual((await rpc("tools/list")).tools.map(t => t.name), ["list_projects"]);
    assert.deepEqual((await rpc("tools/list", {}, secondTeam.id)).tools.map(t => t.name), ["list_projects", "create_issue"]);
    assert.equal((await probe("mcp/jira", { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })).status, 403);
    await admin("portal/flatcrates", "PUT", { ...secondTeam, members: [] });
    assert.equal((await probe("mcp/jira", { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, secondTeam.id)).status, 403);
    assert.deepEqual((await rpc("tools/list")).tools.map(t => t.name), ["list_projects"]);
    console.log("One account authorization, independent team permissions, and removal from one team passed");
    assert.equal(await send("List projects", true), "Example project");
    const tools = `portal/users/${office.id}/tool-access`;
    const policy = await admin(tools);
    await admin(tools, "PUT", { denied: [...policy.denied, `jira-${policy.agentId}__list_projects`] });
    assert.deepEqual((await rpc("tools/list")).tools, []);
    assert.equal((await rpc("tools/call", { name: "list_projects" })).isError, true);
    assert.equal(await send("List projects"), "Sample reply");
    console.log("Shared OpenClaw registration, discovery, confirmed tool call and immediate per-user denial passed");
  }
  if (process.env.FLATCODE_TEST_ENGINE) {
    const engine = spawn(process.execPath, [resolve(import.meta.dirname, "../prototypes/connect.mjs"),
      resolve(process.env.FLATCODE_TEST_ENGINE), "run", "Respond briefly"], {
      cwd: home, env: { HOME: home, PATH: process.env.PATH, FLATCODE_SERVER: origin, FLATCODE_KEY: laptop.key },
      stdio: ["ignore", "pipe", "inherit"], timeout: 45000,
    });
    let output = "";
    engine.stdout.on("data", b => { output += b; });
    assert.equal((await once(engine, "exit"))[0], 0);
    assert.match(output, /Sample reply/);
    console.log("Pinned coding engine completed a managed turn");
  }
  const hostedCount = calls.length;
  await admin(coderUrl, "PUT", { ...access, enabled: true, modelIds: ["local"], defaultModelId: "local" });
  const changed = await server.refresh();
  assert.equal(changed.config.model, "flatclaw/local");
  checkNoToken(changed);
  const sendLocal = () => fetch(relay.url + "/openai/chat/completions", {
    method: "POST", body: JSON.stringify({ model: "local", messages, provider: "openai" }),
  });
  assert.equal((await (await sendLocal()).json()).choices[0].message.content, "Private reply");
  privateDown = true;
  assert.equal((await sendLocal()).status, 502);
  assert.deepEqual(privateCalls, [privateId, privateId]);
  assert.equal(calls.length, hostedCount);
  console.log("OpenClaw private route, separate credential and no fallback on outage passed");
  await admin(coderUrl, "DELETE", { id: laptop.key.split("_")[1] });
  await assert.rejects(server.refresh(), { status: 401 });
  await click('#refresh');
  // The old file row can remain visible while the workspace list is being fetched.
  await waitFor(() => js(($, removed) => !$('#desk').inert && !$('#refresh').disabled &&
    (!removed || ![...$('#space').options].some(o => o.value === removed)) && !!$('#files button[title="Attach test.csv"]'), secondTeam?.id ?? null));
  await admin(url, "DELETE", { id: desktop.key.split("_")[1] });
  await click('#refresh');
  await waitFor(() => js($ => $('#welcome').open && !$('#files').textContent && !$('#thread').textContent));
  assert.match(await content('#login-message'), /revoked/);
  console.log("Portal admin, FlatCode relay, FlatCoworker workspace and attachment, direct model routing, usage and revocation passed");
} finally {
  clearTimeout(timeout);
  relay?.close();
  model.close();
  local.close();
  if (!child.signalCode && child.exitCode === null) {
    child.kill();
    await once(child, "exit");
  }
  if (gateway && gateway.exitCode === null && !gateway.signalCode) {
    gateway.kill();
    await once(gateway, "exit");
  }
  try { await closeDesktop?.(); } finally { await rm(home, { recursive: true, force: true }); }
}
