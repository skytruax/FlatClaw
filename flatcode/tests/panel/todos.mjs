import assert from "node:assert/strict";
import { globSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { open, foreign } from "./ui.mjs";

assert.equal(process.env.UPSTREAM, "");
const direct = process.env.NEW === "1", server = "http://127.0.0.1:4200";
if (direct) {
  writeFileSync("/work/project/kilo.json", JSON.stringify({
    model: "local/scripted", small_model: "local/scripted",
    provider: { local: { name: "Offline provider", npm: "@ai-sdk/openai-compatible",
      options: { baseURL: `${server}/openai`, apiKey: "flatcode_ana_0000" },
      models: { scripted: { name: "scripted", tool_call: true, limit: { context: 524288, output: 4096 } } } } },
  }), { flag: "wx" });
}
const state = async (value = {}) => (await fetch(`${server}/stub`, { method: "POST", body: JSON.stringify(value) })).json();
// Only the disposable profile created by start.sh, never the host database.
function status(id) {
  const profiles = globSync(`/work/user/User/globalStorage/flatclaw.flatcode/${direct ? "" : "profiles/*/"}sessions.db`);
  assert.equal(profiles.length, 1);
  const db = new DatabaseSync(profiles[0], { readOnly: true });
  try {
    return db.prepare("SELECT status FROM todo WHERE session_id = ? ORDER BY position").all(id).map(row => row.status);
  } finally { db.close(); }
}
const ui = await open(), { page } = ui;
try {
  await state({ todoFixture: true });
  await page.locator('.activitybar [aria-label^="FlatCode"]').first().click({ timeout: 60_000 });
  const connect = await ui.frame("#address");
  if (direct) await connect.click("#own");
  else {
    await connect.fill("#address", server);
    await connect.fill("#key", "flatcode_ana_0000");
    await connect.click("#go");
    await ui.choosePersonal();
  }
  const chat = await ui.frame("textarea.prompt-input", 90_000);
  const input = chat.locator("textarea.prompt-input").first();
  async function send(message) {
    await input.fill(message);
    await input.press("Enter");
  }
  await ui.until(/scripted/);
  await send("Hello");
  await ui.until(/The scripted model answers/);
  await ui.command("FlatCode: Settings");
  const tab = '[role="tab"][data-key="models"]';
  await (await ui.frame(tab)).locator(tab).click();
  const selector = "[data-flatcode-timer] [name=watch]";
  const settings = await ui.frame(selector);
  const watch = settings.locator(selector);
  const id = await settings.locator("[data-flatcode-timer] [name=chat]").inputValue();
  assert.equal(await watch.isChecked(), false);
  await watch.check();
  await send("start checklist");
  await ui.until(/Working on fixture/);
  await send("follow up first");
  await ui.until(/Answered the follow-up first/);
  assert.deepEqual(status(id), ["in_progress"]);
  assert.equal((await state()).reminders ?? 0, 0);
  assert.ok(await watch.isChecked(), "watch must survive a follow-up");
  console.log("ok    the second user message takes priority");
  await ui.until(/Checklist verified/, 55_000);
  await settings.locator(`${selector}:not(:checked)`).waitFor({ timeout: 40_000 });
  assert.equal((await state()).reminders, 1);
  assert.deepEqual(status(id), ["completed"]);
  assert.deepEqual(foreign(), []);
  console.log("ok    one background prompt reconciles the real board and the watch retires");
} catch (error) {
  await ui.shot("todos-failure");
  throw error;
} finally { await ui.close(); }
