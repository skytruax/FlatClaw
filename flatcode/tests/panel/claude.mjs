// Offline reproduction: a completed checklist, a long CLI response, then a follow-up.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { foreign, open } from "./ui.mjs";

assert.equal(process.env.SCENARIO, "claude", "Run with the isolated panel test harness");
const bin = join(homedir(), ".local/bin");
await mkdir(bin, { recursive: true });
await writeFile(join(bin, "claude"), `#!${process.execPath}
const emit = value => console.log(JSON.stringify(value));
if (process.argv.includes("status")) {
  emit({loggedIn:true,authMethod:"claude.ai",apiProvider:"firstParty",subscriptionType:"max"});
  return;
}
const prompt = require("node:fs").readFileSync(0, "utf8");
const model = process.argv[process.argv.indexOf("--model") + 1];
const finish = (text, calls = []) => emit({type:"result", subtype:"success", is_error:false,
  modelUsage:{["claude-"+model]:{}}, structured_output:{text, calls}, usage:{input_tokens:7,output_tokens:2}});
if (prompt.endsWith("Check again")) {
  if (!prompt.includes("Both suites passed") || prompt.includes("Final reply received")) process.exit(2);
  finish("Follow-up delivered");
} else if (prompt.endsWith("Test Stop")) {
  emit({type:"stream_event",event:{type:"content_block_delta",delta:{type:"input_json_delta",partial_json:"private draft"}}});
  setTimeout(() => process.exit(3), 30000);
} else if (prompt.includes('"steps":[]')) {
  finish("Checks passed.", [{name:"todowrite", input:{todos:[{content:"Check both suites",status:"completed",priority:"high"}]}}]);
} else {
  for (let i = 0; i < 145; i++) emit({type:"stream_event",event:{type:"content_block_delta",
    delta:{type:"thinking_delta",thinking:"private draft"}}});
  setTimeout(() => finish("Both suites passed. " + "Sample result. ".repeat(159)), 3500);
}
`, { mode: 0o700, flag: "wx" });
await writeFile("/work/project/kilo.json", JSON.stringify({
  model: "claude-code/fable", plugin: ["file:///claude-code"], reasoning_display: "expanded",
  permission: { todowrite: "allow" },
}), { flag: "wx" });

const ui = await open();
try {
  await ui.page.locator('.activitybar [aria-label^="FlatCode"]').first().click({ timeout: 60000 });
  await (await ui.frame("#address")).click("#own");
  const chat = await ui.frame("textarea.prompt-input", 90000);
  const input = chat.locator("textarea.prompt-input").first();
  const stop = chat.locator('button[aria-label^="Stop"]').first();
  async function send(text) {
    await input.fill(text);
    await input.press("Enter");
  }
  await ui.until(/Claude Fable/, 20000);
  await send("Check both suites");
  await ui.until(/Checklist marked complete \(1\/1\)/, 20000);
  await stop.waitFor({ timeout: 5000 });
  const live = await chat.locator("body").innerText();
  assert.match(live, /Checks passed\./);
  assert.doesNotMatch(live, /private draft|Both suites passed/);
  await send("Check again");
  await ui.until(/Follow-up delivered/, 15000);
  await stop.waitFor({ state: "hidden", timeout: 5000 });
  const finished = await chat.locator("body").innerText();
  assert.match(finished, /Final reply received\.[\s\S]*Both suites passed[\s\S]*Follow-up delivered/);
  assert.doesNotMatch(finished, /private draft|is generating|Waiting for Claude Code/);
  await send("Test Stop");
  await ui.until(/Structured response started/, 15000);
  await stop.click({ timeout: 5000 });
  await stop.waitFor({ state: "hidden", timeout: 5000 });
  assert.doesNotMatch(await chat.locator("body").innerText(), /private draft/);
  assert.deepEqual(foreign(), []);
  console.log("ok    Claude tool step, live activity, final answer, queued follow-up, idle and Stop");
} catch (error) {
  await ui.shot("claude-failure");
  throw error;
} finally { await ui.close(); }
