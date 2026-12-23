// OFFLINE=1 PACKAGED=1 SCENARIO=marketplace ./tests/panel/run.sh <linux-x64.vsix>
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { json } from "node:stream/consumers";
import { catalog } from "../../../mcp/public/business/catalog.mjs";
import upstream from "../../../mcp/public/upstream/catalog.json" with { type: "json" };
import { rpc } from "/prototypes/tool-inventory.mjs";
import { foreign, open, sleep } from "./ui.mjs";

assert.equal(process.env.UPSTREAM, "");
// Sample one read per first-party adapter. Use the actual bundled names, including hyphens and underscores.
const reads = {
  google: ["gmail_search"], jira: ["get_issue"], slack: ["slack_search_public"],
  figma: ["get_comments"], fireflies: ["fireflies_get_summary"],
  ...Object.fromEntries([...catalog, ...upstream].map(s => [s.id, s.tools])),
};
const writes = upstream.find(s => s.id === "gitlab").writes;
const team = { ...reads, gitlab: [...reads.gitlab, ...writes] };
for (const id of ["spotify", "teams", "entra", "microsoft365", "azure_devops", "powerbi", "statuspage"]) {
  team[id] = [...reads[id], ...catalog.find(s => s.id === id).writes];
}
const personal = { gitlab: reads.gitlab };
const services = Object.keys(team);
assert.equal(services.length, 121);
assert.ok(team.azure_devops.includes("create_work_item") && !reads.azure_devops.includes("create_work_item"));
assert.ok(team.microsoft365.length > 100);
assert.ok(team.teams.includes("send_channel_message") && team.entra.includes("update_group_details"));
assert.equal(personal.gitlab.length, 131);
assert.equal(writes.length, 133);
assert.equal(new Set(team.gitlab).size, 264);

const key = "flatcode_ana_0000", base = "http://127.0.0.1:4200/api/flatcode/v1";
const headers = { authorization: `Bearer ${key}`, "x-flatclaw-flatcrates": "1" };
const { workspaces } = await (await fetch(`${base}/workspaces`, { headers })).json();
const crate = workspaces.find(w => w.kind === "flatcrate");
const session = await (await fetch(`${base}/session`, { headers })).json();
const versions = new Set(), calls = [], discovered = new Set();
let grant = team, probe;

// Keep the stand-in's model and workspace settings. Only the Gateway knows the current grant.
const gateway = createServer(async (req, res) => {
  assert.ok(req.url.startsWith("/api/flatcode/v1/"));
  const route = req.url.replace(/^\/api\/flatcode\/v1\//, "");
  assert.ok(req.headers.authorization === headers.authorization && req.headers["x-flatcode-device"]);
  assert.match(req.headers["x-flatcode-panel"], /^\d+\.\d+\.\d+$/);
  versions.add(req.headers["x-flatcode-panel"]);
  const workspaceId = req.headers["x-flatclaw-workspace"] ?? "personal";
  assert.ok(["personal", crate.id].includes(workspaceId));
  const current = workspaceId === "personal" ? personal : grant;
  const reply = value => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
  if (route === "workspaces") return reply({ workspaces });
  if (route === "session") {
    const mcp = Object.fromEntries(Object.keys(current).map(id => [id, {
      type: "remote", enabled: true, oauth: false, url: "${FLATCODE}/mcp/" + id,
    }]));
    return reply({ ...session, workspaceId, workspaceRevision: current === team ? 1 : 2,
      server: { ...session.server, approvalsUrl: `${origin}/me/approvals` }, config: { ...session.config, mcp } });
  }
  if (route.startsWith("mcp/")) {
    if (req.method !== "POST") return res.writeHead(405).end();
    const id = route.slice(4), msg = await json(req);
    assert.ok(Object.hasOwn(current, id), `Unexpected connection: ${id}`);
    if (msg.id === undefined) return res.writeHead(202).end();
    const result = rpc(id, current[id], msg, workspaceId === "personal" ? "personal" : "team");
    if (msg.method === "tools/list" && !result.nextCursor) discovered.add(id);
    if (msg.method === "tools/call") {
      calls.push(`${id}_${msg.params.name}`);
      if (!reads[id].includes(msg.params.name) && !result.isError) {
        const ref = id === "spotify" ? "FC-0123456789ABCDEF0124" : "FC-0123456789ABCDEF0123";
        result.content[0].text = `Not done yet. This action needs approval (${ref}). Tell the user to review it at ${origin}/me/approvals, and do not try again.`;
      }
    }
    return reply({ jsonrpc: "2.0", id: msg.id, result });
  }
  assert.equal(route, "openai/chat/completions");
  const { messages, tools } = await json(req);
  let delta = { content: "Fixture title" };
  if (tools?.length) {
    const { expected, id, name } = probe;
    assert.equal(workspaceId, expected === personal ? "personal" : crate.id);
    const offered = tools.map(t => t.function.name).filter(n => n.startsWith("mine_") || services.some(s => n.startsWith(s + "_")));
    assert.deepEqual(offered.sort(), Object.entries(expected).flatMap(([s, names]) => names.map(n => `${s}_${n}`)).sort());
    const last = messages.at(-1);
    if (last.role === "tool") {
      delta = { content: `Model received: ${last.content}` };
    } else {
      delta = { tool_calls: [{ index: 0, id: `call_${calls.length}`, type: "function",
        function: { name: `${id}_${name}`, arguments: JSON.stringify({ sample: id }) } }] };
    }
  }
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const part of [{ role: "assistant", ...delta }, {}]) {
    const choice = { index: 0, delta: part, finish_reason: part.role ? null : delta.tool_calls ? "tool_calls" : "stop" };
    res.write(`data: ${JSON.stringify({ id: "s1", model: "scripted", object: "chat.completion.chunk", choices: [choice] })}\n\n`);
  }
  res.end("data: [DONE]\n\n");
});
await new Promise(resolve => gateway.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${gateway.address().port}`;
const ui = await open(), { page } = ui;
async function check(expected, id, name, answer) {
  probe = { expected, id, name };
  const before = calls.length;
  const chat = await ui.frame("textarea.prompt-input"), input = chat.locator("textarea.prompt-input").first();
  const allow = chat.getByText("Allow once", { exact: true }).first();
  await input.fill(`Check ${id} ${name}`);
  await input.press("Enter");
  for (const end = Date.now() + 35000; !(await ui.text()).includes(`Model received: ${answer}`); await sleep(250)) {
    if (await allow.isVisible()) await allow.click();
    if (Date.now() > end) throw new Error(`Missing result for ${id} ${name}`);
  }
  assert.deepEqual(calls.slice(before), [`${id}_${name}`]);
}
try {
  await page.locator('.activitybar [aria-label^="FlatCode"]').first().click({ timeout: 60000 });
  const form = await ui.frame("#address");
  await form.fill("#address", origin);
  await form.fill("#key", key);
  await form.click("#go");
  await ui.choosePersonal();
  await ui.until(/scripted/);
  await check(personal, "gitlab", "help", "Verified personal gitlab.");
  console.log("ok    Personal offers 131 GitLab reads only, including the last page");
  await ui.command("FlatCode: Switch FlatClaw Workspace");
  await page.locator(".quick-input-widget .monaco-list-row").filter({ hasText: crate.name }).first().click();
  await page.getByRole("button", { name: /Reload Window/ }).first().click();
  const status = page.locator(".statusbar-item").filter({ hasText: `FlatClaw Gateway: ${crate.name}` }).first();
  await status.waitFor({ timeout: 60000 });
  await ui.until(/scripted/);
  await check(team, "notion", "API-post-search", "Verified team notion.");
  await check(team, "spotify", "create_playlist", "Not done yet. This action needs approval (FC-0123456789ABCDEF0124).");
  await check(team, "gitlab", "add_spent_time", "Not done yet. This action needs approval (FC-0123456789ABCDEF0123).");
  await status.click();
  await page.locator(".quick-input-widget .monaco-list-row").filter({ hasText: "Open my approvals" }).first().waitFor();
  await page.keyboard.press("Escape");
  console.log(`ok    All ${services.length} connections, 264 GitLab tools and two pending writes`);
  // An already advertised action must fail at dispatch even before the panel refreshes its cache.
  grant = reads;
  await check(team, "gitlab", "create_issue", "Denied by current policy");
  discovered.clear();
  await ui.command("FlatCode: Read the rules from FlatClaw again");
  for (const end = Date.now() + 50000; discovered.size < services.length; await sleep(300)) {
    if (Date.now() > end) throw new Error(`Rediscovered only ${discovered.size} services`);
  }
  await check(reads, "gitlab", "help", "Verified team gitlab.");
  assert.equal(versions.size, 1);
  assert.deepEqual(foreign(), []);
  console.log(`ok    FlatCode ${[...versions][0]}: stale write denied; revision refresh removes all actions`);
} finally {
  gateway.close();
  gateway.closeAllConnections();
  await ui.close();
}
