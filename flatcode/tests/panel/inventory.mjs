// Offline only: a Gateway, two FlatCrates and six local stdio servers in the disposable VS Code profile.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { foreign, open, sleep } from "./ui.mjs";
import { services } from "/prototypes/tool-inventory.mjs";

assert.equal(process.env.UPSTREAM, "");
const server = "http://127.0.0.1:4200";
const stub = async (change = {}) => {
  const res = await fetch(`${server}/stub`, { method: "POST", body: JSON.stringify(change) });
  assert.equal(res.status, 200);
  return res.json();
};
await stub({ inventory: true });

const local = (name) => ({ type: "local", command: ["node", "/prototypes/tool-inventory.mjs", name], enabled: true });
const global = "/home/node/.config/flatcode/kilo.json", project = "/work/project/kilo.json";
mkdirSync("/home/node/.config/flatcode", { recursive: true });
const files = new Map([
  [global, JSON.stringify({ $schema: "https://app.kilo.ai/config.json", model: "local/direct", small_model: "local/direct",
    provider: { local: { name: "Offline provider", npm: "@ai-sdk/openai-compatible", options: { baseURL: `${server}/local`, apiKey: "scripted-local" },
      models: { direct: { name: "Direct fixture", tool_call: true, limit: { context: 524288, output: 4096 } } } } },
    mcp: Object.fromEntries(services.slice(1).map((name) => [name, local(name)])) })],
  [project, JSON.stringify({ $schema: "https://app.kilo.ai/config.json", mcp: { google: local("google") } })],
]);
for (const [file, text] of files) writeFileSync(file, text, { flag: "wx" });
const unchanged = () => { for (const [file, text] of files) assert.ok(readFileSync(file, "utf8") === text, `direct settings changed in ${file}`); };

const ui = await open(), { page } = ui;
const reload = () => page.getByRole("button", { name: /Reload Window/ }).first().click();
async function switchTo(name) {
  await ui.command("FlatCode: Switch FlatClaw Workspace");
  await page.locator(".quick-input-widget .monaco-list-row").filter({ hasText: name }).first().click();
  await reload();
  await page.locator(".statusbar-item").filter({ hasText: `FlatClaw Gateway: ${name}` }).first().waitFor({ timeout: 60000 });
  await ui.frame("textarea.prompt-input");
  await ui.until(/scripted/);
}
async function check(probe, expected) {
  const chat = await ui.frame("textarea.prompt-input"), input = chat.locator("textarea.prompt-input").first();
  const allow = chat.getByText("Allow once", { exact: true }).first();
  await input.fill(`inventory: ${probe}`);
  await input.press("Enter");
  for (const end = Date.now() + 35000; Date.now() < end; await sleep(250)) {
    const text = await ui.text();
    if (text.includes(expected)) return;
    if (await allow.isVisible()) await allow.click();
    const mismatch = text.match(/Unexpected catalog: \d+/);
    if (mismatch) throw new Error(mismatch[0]);
  }
  throw new Error(`Missing scripted result: ${expected}`);
}
async function refresh(change, count) {
  const before = (await stub(change)).lists;
  await ui.command("FlatCode: Read the rules from FlatClaw again");
  for (const end = Date.now() + 50000; (await stub()).lists < before + 6; await sleep(400)) {
    if (Date.now() > end) throw new Error("The engine did not rediscover all six connections");
  }
  await check("count", `Complete catalog: ${count}.`);
}
try {
  await page.locator('.activitybar [aria-label^="FlatCode"]').first().click({ timeout: 60000 });
  const form = await ui.frame("#address");
  await form.fill("#address", server);
  await form.fill("#key", "flatcode_ana_0000");
  await form.click("#go");
  await ui.choosePersonal();
  await ui.until(/scripted/);
  await check("count", "Complete catalog: 0.");
  console.log("ok    Personal has no FlatCrate or local MCP tools");

  await switchTo("Project team");
  await check("count", "Complete catalog: 275.");
  console.log("ok    Project team advertises 275 exact MCP tools");
  for (const id of services) await check(id, `Verified write ${id}.`);
  await check("write", "Waiting for approval");
  console.log("ok    Final-page calls on all six services and a held write");

  await stub({ readOnly: true });
  await check("write", "Denied by current policy");
  assert.equal((await stub()).denials, 1);
  await refresh({}, 274);
  await refresh({ expanded: true }, 324);
  await check("google", "Verified read google.");
  console.log("ok    Stale write denied, same-service workspace and tool revisions refresh to 274 and 324 tools");

  await switchTo("Review team");
  await check("count", "Complete catalog: 2.");
  await check("figma_canvas", "Not offered by this workspace.");
  await check("jira", "Verified review jira.");
  unchanged();
  console.log("ok    A second crate gets only its two reads, no Canvas or prior workspace tools");

  await ui.command("FlatCode: Disconnect from FlatClaw");
  await reload();
  await (await ui.frame("#own", 60000)).click("#own");
  await ui.until(/Direct fixture/);
  await check("count", "Complete catalog: 275.");
  for (const id of services) await check(id, `Verified local ${id}.`);
  unchanged();
  assert.deepEqual(foreign(), []);
  console.log("ok    Direct provider and six same-name stdio MCPs from global and project settings, unchanged files");
} finally { await ui.close(); }
