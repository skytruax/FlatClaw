import assert from "node:assert/strict";
import { globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { open } from "./ui.mjs";

const ui = await open(), { page } = ui;
// The original Linux package has the Settings switch, but not the new opt-in prompt or team picker.
const legacy = globSync("/work/extensions/flatclaw.flatcode-7.9.3{,-*}").length > 0;
const show = () => palette("FlatCode: Show Project Memory");
const enable = page.getByText("Enable project memory", { exact: true }).last();
const picker = page.locator(".quick-input-widget");
async function palette(title) {
  await page.keyboard.press("F1");
  const input = picker.locator("input:visible").first();
  await input.fill(`>${title}`);
  await picker.locator(".monaco-list-row").filter({ hasText: title }).first().click();
}
const dismiss = async () => {
  await page.keyboard.press("Escape");
  await picker.waitFor({ state: "hidden" });
};
const toggle = async (enabled) => {
  await palette("FlatCode: Toggle Project Memory");
  await page.getByText(`Project memory ${enabled ? "enabled" : "disabled"}.`, { exact: true }).last().waitFor({ timeout: 8_000 });
};
const activate = () => page.locator('.activitybar [aria-label^="FlatCode"]').first().click({ timeout: 60_000 });
const sidebar = () => ui.frame("textarea.prompt-input", 90_000);
// A chat that was restored takes the focus once it has loaded, and that closes a command palette that is open
// just then. The command is asked for again when Settings does not come up.
const settings = async () => {
  const selector = '[role="tab"][data-key="context"]';
  for (let attempt = 1; ; attempt++) {
    await ui.command("FlatCode: Settings");
    const frame = await ui.frame(selector, attempt < 3 ? 8_000 : 30_000).catch((error) => {
      if (attempt < 3 && error.message === `nothing shows ${selector}`) return undefined;
      throw error;
    });
    if (!frame) continue;
    await frame.locator(selector).click();
    return frame.locator('[data-slot="settings-row"][data-search-label="Project memory"]');
  }
};
// The switch is off limits while the page waits for the engine or for an answer.
const flip = async (row) => {
  await row.locator('[data-slot="switch-input"]:not([disabled])').waitFor({ state: "attached", timeout: 60_000 });
  await row.locator('[data-slot="switch-control"]').click();
};
// After a reload the engine starts again. On a busy machine that takes longer than the page does.
const state = async (row, enabled) => {
  await row.locator('[data-slot="settings-row-label-subtitle"]').filter({ hasText: enabled ? /Enabled|doesn't have any memory|memory is on/i : /^Disabled/ }).waitFor({ timeout: 90_000 });
  assert.equal(await row.locator('[data-slot="switch-input"]').isChecked(), enabled);
};
const command = async (text) => {
  const chat = await sidebar(), input = chat.locator("textarea.prompt-input").first();
  await input.click();
  await input.fill(`/memory ${text}`);
  // Enter may select the matching slash completion instead of submitting it.
  await chat.getByRole("button", { name: "Send", exact: true }).click();
  await chat.waitForFunction(() => document.querySelector("textarea.prompt-input")?.value === "", null, { timeout: 8_000 });
};
const status = async (enabled) => {
  await command("status");
  await picker.getByText(enabled ? /^Enabled/ : /^Disabled/).first().waitFor({ timeout: 10_000 });
  await dismiss();
};
async function locations(row) {
  const card = row.locator("..");
  const file = "/work/project/notes.md", folder = "/work/project/notes";
  const text = "# Project notes\n\nThe build tool is Moonstone.\n";
  // The card names a place inside the project from the project's folder.
  const shown = (path) => new RegExp(`^${path.slice("/work/project/".length).replace(".", "\\.")} in this project`);
  writeFileSync(file, text);
  mkdirSync(folder);
  writeFileSync(`${folder}/guide.txt`, "The test runner is Calcite.\n");
  const choose = async (kind, path) => {
    await card.getByRole("button", { name: `Choose ${kind}...` }).click();
    await picker.getByText(path.split("/").at(-1), { exact: true }).click();
    if (kind === "folder") {
      await page.waitForFunction(path => document.querySelector(".quick-input-widget input")?.value === `${path}/`, path);
      await page.keyboard.press("Enter");
    }
    await page.getByRole("button", { name: "Use memory", exact: true }).click({ timeout: 10_000 });
    await card.getByText(shown(path)).waitFor({ timeout: 10_000 });
    await state(row, true);
  };
  const ask = async (expected) => {
    if (process.env.NEW === "1") return;
    const chat = await sidebar(), input = chat.locator("textarea.prompt-input").first();
    await input.fill("Run the location fixture.");
    await input.press("Enter");
    await chat.getByText(`Location fixture: ${expected}.`, { exact: true }).waitFor({ timeout: 20_000 });
  };
  await choose("file", file);
  await command("auto off");
  await ask("Moonstone");
  await command("remember The project renderer uses Beryl.");
  await show();
  await picker.getByText(/Beryl/).first().waitFor();
  await dismiss();
  const saved = readFileSync(file, "utf8");
  assert.ok(saved.startsWith(text));
  assert.match(saved, /Beryl/);
  writeFileSync(file, saved.replace("Moonstone", "Zircon"));
  await ask("Beryl, Zircon");
  await command("off");
  await state(row, false);
  await ask("none");
  await choose("folder", folder);
  await ask("Calcite");
  await command("remember The project linter uses Citrine.");
  await show();
  await picker.getByText(/Citrine/).first().waitFor();
  await picker.getByText(/Calcite/).first().waitFor();
  await dismiss();
  assert.match(readFileSync(`${folder}/MEMORY.md`, "utf8"), /Citrine/);
  await page.reload({ waitUntil: "load" });
  await activate();
  await sidebar();
  const fresh = await settings();
  await fresh.locator("..").getByText(shown(folder)).waitFor();
  await ui.shot("memory-location");
  await fresh.locator("..").getByRole("button", { name: "Use default", exact: true }).click();
  await fresh.locator("..").getByText(shown(folder)).waitFor({ state: "hidden" });
  await show();
  const direct = process.env.NEW === "1";
  await picker.getByText(direct ? /^1 shown/ : /^17 shown/).first().waitFor();
  // VS Code virtualizes long lists. Check the most recent original save.
  await picker.getByText(direct ? /Jasper/ : /Project component 14 builds/).first().waitFor();
  assert.doesNotMatch(await picker.innerText(), /Citrine|Calcite/);
  await dismiss();
  assert.match(readFileSync(`${folder}/MEMORY.md`, "utf8"), /Citrine/);
  console.log("ok    Selected file, edited notes, folder, reload and default storage");
}
try {
  await activate();
  const connect = await ui.frame("#address");
  if (process.env.NEW === "1") await connect.click("#own");
  else {
    await connect.fill("#address", "http://127.0.0.1:4200");
    await connect.fill("#key", "flatcode_ana_0000");
    await connect.click("#go");
    if (!legacy) await ui.choosePersonal();
    await ui.until(/scripted/i);
  }
  await sidebar();
  let row = await settings();
  await state(row, false);
  await flip(row);
  await state(row, true);
  await status(true);
  console.log("ok    Settings enabled project memory; /memory status agrees");
  await command("remember The example project builds with Jasper.");
  await row.getByText(/stored tokens/).waitFor({ timeout: 12_000 });
  await show();
  await picker.getByText(/Jasper/).first().waitFor();
  assert.match(await picker.innerText(), /Enabled/);
  await ui.shot("project-memory");
  await dismiss();
  await page.reload({ waitUntil: "load" });
  await activate();
  await sidebar();
  row = await settings();
  await state(row, true);
  await row.getByText(/stored tokens/).waitFor({ timeout: 12_000 });
  await flip(row);
  await state(row, false);
  await status(false);
  console.log("ok    Saved note and enabled state survive reload; Settings disables memory");
  if (!legacy) {
    await show();
    await enable.click();
    await page.getByText(/Project memory enabled\. Use/).last().waitFor();
  } else await toggle(true);
  await status(true);
  await state(row, true);
  await show();
  await picker.getByText(/Jasper/).first().waitFor();
  await dismiss();
  if (!legacy && process.env.NEW !== "1") {
    // Exercise capture in the source-built engine with a parent outside the 24-message window.
    for (let i = 0; i < 15; i++) await command(`remember Project component ${i} builds with fixture ${i}.`);
    const chat = await sidebar(), input = chat.locator("textarea.prompt-input").first();
    await input.fill("Run the long capture fixture to check which formatter the project uses.");
    await input.press("Enter");
    await ui.until(/Long turn finished/, 90_000);
    await show();
    await picker.getByText(/17 shown/).first().waitFor({ timeout: 10_000 });
    await page.keyboard.type("Topaz");
    await picker.getByText(/project formatter is Topaz/).first().waitFor();
    await dismiss();
    console.log("ok    Captured a fact after 25 tool calls and found it beyond the first 16 notes");
    await chat.getByRole("button", { name: "New Session", exact: true }).click();
    await chat.getByText(/Long turn finished/).waitFor({ state: "hidden" });
    await input.fill("Run the formatter recall fixture.");
    await input.press("Enter");
    await chat.getByText("kilo_memory_recall typed", { exact: true }).waitFor();
    await chat.getByRole("button", { name: "Allow once", exact: true }).click();
    await ui.until(/Formatter recalled in new chat\./);
    console.log("ok    A fresh chat can recall the captured fact without the old transcript");
  }
  await toggle(false);
  await status(false);
  await state(row, false);
  console.log("ok    Palette changes reach Settings and chat without losing notes");
  if (!legacy) await locations(row);
} catch (error) {
  await ui.shot("memory-failure");
  throw error;
} finally {
  await ui.close();
}
