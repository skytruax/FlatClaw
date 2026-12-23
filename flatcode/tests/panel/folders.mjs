// Two folders in one window, as a saved workspace opens them. The chat works in the first one, /work/project.
// Settings is a page of its own, and Kilo gives it a project only while a file tab is focused: none without one,
// and the other folder with a file of that folder. FlatCode's memory controls use the project of the chat.
import assert from "node:assert/strict";
import { existsSync, globSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { open } from "./ui.mjs";

const ui = await open(), { page } = ui;
const project = "/work/project", kept = `${project}/.flatcode/memory`;
const picker = page.locator(".quick-input-widget");
const dialog = page.locator(".monaco-dialog-box");
// A chat that was restored takes the focus once it has loaded, and that closes a command palette that is open
// just then. The command is asked for again when the palette went away.
async function palette(title) {
  for (let attempt = 1; ; attempt++) {
    await page.keyboard.press("F1");
    try {
      await picker.locator("input:visible").first().fill(`>${title}`, { timeout: 5_000 });
      await picker.locator(".monaco-list-row").filter({ hasText: title }).first().click({ timeout: 5_000 });
      return;
    } catch (error) {
      if (attempt === 3 || error.name !== "TimeoutError") throw error;
      await page.keyboard.press("Escape");
    }
  }
}
const dismiss = async () => {
  await page.keyboard.press("Escape");
  await picker.waitFor({ state: "hidden" });
};
const focus = async (name) => {
  await palette("View: Close All Editors");
  if (!name) return;
  await page.keyboard.press("Control+P");
  await picker.locator("input:visible").first().fill(name);
  await picker.locator(".monaco-list-row").filter({ hasText: name }).first().click();
  await page.locator(".tabs-container .tab.active").filter({ hasText: name }).waitFor();
};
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
const state = async (row, enabled) => {
  const subtitle = row.locator('[data-slot="settings-row-label-subtitle"]');
  await subtitle.filter({ hasText: enabled ? /Enabled|doesn't have any memory/ : /^Disabled/ }).waitFor({ timeout: 90_000 });
  assert.match(await subtitle.innerText(), new RegExp(` · ${project}( ·|$)`), "the card names the project of the chat");
  assert.equal(await row.locator('[data-slot="switch-input"]').isChecked(), enabled);
  assert.equal(await row.locator("..").getByText(/No active project/).count(), 0);
};
// The last lines of the extension's log that tell of a lost or new connection to the engine.
const connection = () => globSync("/work/user/logs/*/window*/exthost/**/*.log").flatMap((file) => readFileSync(file, "utf8").split("\n"))
  .filter((line) => /Heartbeat timeout|Health check failed|reconnect\(\)|SSE: |Connection state|initializeConnection/i.test(line)).slice(-8).map((line) => line.slice(0, 160));
// Clicks the switch and waits for the card to follow. When it does not, the click is repeated, as a person
// would, and what the page showed meanwhile is printed, so that a click without effect does not go unseen.
const flip = async (row, enabled) => {
  const card = row.locator(".."), subtitle = row.locator('[data-slot="settings-row-label-subtitle"]');
  for (let attempt = 1; attempt <= 3; attempt++) {
    // The switch is off limits while the page waits for the engine or for an answer.
    await row.locator('[data-slot="switch-input"]:not([disabled])').waitFor({ state: "attached", timeout: 60_000 });
    await row.locator('[data-slot="switch-control"]').click();
    const seen = new Set();
    for (const end = Date.now() + 10_000; Date.now() < end; await new Promise((done) => setTimeout(done, 250))) {
      for (const text of await card.page().locator('[data-component="toast"], [role="status"], [role="alert"]').allInnerTexts()) if (text.trim()) seen.add(text.trim());
      for (const text of await card.locator("> div:not([data-slot])").allInnerTexts()) if (text.trim()) seen.add(text.trim());
      if ((enabled ? /Enabled|doesn't have any memory/ : /^Disabled/).test(await subtitle.innerText())) return state(row, enabled);
    }
    console.log(`note  click ${attempt} on the switch had no effect after 10 s. The page showed: ${JSON.stringify([...seen])}; the card said: ${JSON.stringify(await subtitle.innerText())}; connection log: ${JSON.stringify(connection())}`);
  }
  await state(row, enabled);
};
// The connection can still drop between the click and the extension's answer. VS Code then says so, and a
// person clicks again.
const press = async (button, shown) => {
  for (let attempt = 1; ; attempt++) {
    await button.click();
    const came = await shown.waitFor({ timeout: 15_000 }).then(() => true, (error) => {
      if (attempt < 3 && error.name === "TimeoutError") return false;
      throw error;
    });
    if (came) return;
    console.log(`note  click ${attempt} on a memory button had no effect after 15 s; connection log: ${JSON.stringify(connection())}`);
  }
};
const command = async (text) => {
  const chat = await sidebar(), input = chat.locator("textarea.prompt-input").first();
  await input.click();
  await input.fill(`/memory ${text}`);
  // Enter may select the matching slash completion instead of submitting it.
  await chat.getByRole("button", { name: "Send", exact: true }).click();
  await chat.waitForFunction(() => document.querySelector("textarea.prompt-input")?.value === "", null, { timeout: 8_000 });
};
// What the chat itself uses, and where it keeps it.
const status = async (enabled, storage) => {
  await command("status");
  await picker.getByText(enabled ? /^Enabled/ : /^Disabled/).first().waitFor({ timeout: 10_000 });
  assert.match(await picker.innerText(), storage);
  await dismiss();
};
try {
  await page.locator('.activitybar [aria-label^="FlatCode"]').first().click({ timeout: 60_000 });
  const connect = await ui.frame("#address");
  if (process.env.NEW === "1") await connect.click("#own");
  else {
    await connect.fill("#address", "http://127.0.0.1:4200");
    await connect.fill("#key", "flatcode_ana_0000");
    await connect.click("#go");
    await ui.choosePersonal();
    await ui.until(/scripted/i);
  }
  await sidebar();

  await focus();
  let row = await settings();
  await state(row, false);
  await flip(row, true);
  await status(true, /memory\/project-/);
  console.log("ok    Without a file tab, Settings shows and switches the memory of the chat's project");

  await focus("other.md");
  row = await settings();
  await state(row, true);
  await flip(row, false);
  await status(false, /memory\/project-/);
  await command("on");
  await state(row, true);
  console.log("ok    With a file of the other folder focused it is still that project, and /memory on in the chat reaches the page");

  await command("remember The example project builds with Jasper.");
  await row.getByText(/ · 1 note loads into each chat/).waitFor({ timeout: 12_000 });
  const card = row.locator("..");
  await press(card.getByRole("button", { name: "Keep in this project", exact: true }), dialog.getByText("Use .flatcode/memory in this project for project memory?"));
  assert.match(await dialog.innerText(), /Git does not ignore this location/);
  await ui.shot("memory-keep-in-project");
  await page.getByRole("button", { name: "Use memory and copy 1 note", exact: true }).click();
  await card.getByText(/^\.flatcode\/memory in this project/).waitFor({ timeout: 15_000 });
  await state(row, true);
  assert.match(readFileSync(`${kept}/MEMORY.md`, "utf8"), /^<!-- flatcode:project\.md -->[^]*Jasper/);
  assert.equal(existsSync("/work/second/.flatcode"), false);
  await status(true, /\/work\/project\/\.flatcode\/memory/);
  assert.equal(await card.getByRole("button", { name: "Keep in this project", exact: true }).count(), 0);
  console.log("ok    Keep in this project puts the notes in the first folder and brings the saved note along");

  // A note of the person's own, and one that the engine takes for a secret.
  writeFileSync(`${kept}/guide.md`, "---\nname: guide\ndescription: How the tests run\n---\n\nThe test runner is Calcite.\n");
  writeFileSync(`${kept}/keys.md`, "Sign-in\ntoken: abcdef123456\n");
  await command("rebuild");
  await card.getByText(/Not read: keys\.md has what looks like a secret in line 2/).waitFor({ timeout: 15_000 });
  await row.getByText(/ · 3 notes load into each chat/).waitFor({ timeout: 12_000 });
  await palette("FlatCode: Show Project Memory");
  for (const text of [/Jasper/, /How the tests run/, /The test runner is Calcite/]) await picker.getByText(text).first().waitFor();
  assert.doesNotMatch(await picker.innerText(), /abcdef123456|Sign-in/);
  await dismiss();
  await ui.shot("memory-folders");
  console.log("ok    A note file beside MEMORY.md is read, and one that looks like a secret is left out and named");

  await page.reload({ waitUntil: "load" });
  await page.locator('.activitybar [aria-label^="FlatCode"]').first().click({ timeout: 60_000 });
  await sidebar();
  await focus("other.md");
  row = await settings();
  await state(row, true);
  await row.locator("..").getByText(/^\.flatcode\/memory in this project/).waitFor({ timeout: 15_000 });
  await press(row.locator("..").getByRole("button", { name: "Use default", exact: true }), row.locator("..").getByText(/This project has a memory folder, \.flatcode\/memory in this project/));
  await status(true, /memory\/project-/);
  assert.deepEqual(readdirSync(kept).sort(), ["MEMORY.md", "guide.md", "keys.md"]);
  console.log("ok    The choice survives a reload, and the default leaves the folder in place and offers it again");
} catch (error) {
  await ui.shot("folders-failure");
  // What VS Code told the person meanwhile says more than the step that waited in vain.
  await page.keyboard.press("Escape");
  await palette("Notifications: Show Notifications");
  await page.locator(".notifications-center").waitFor({ timeout: 5_000 });
  console.log("notifications:", JSON.stringify(await page.locator(".notifications-center .notification-list-item-message").allInnerTexts()));
  // A machine under load loses the connection to the engine for a while. The page then shows "Not loaded" and
  // ignores its switch until it is connected again. The extension's own log tells the two apart.
  console.log("connection log:", JSON.stringify(connection()));
  throw error;
} finally {
  await ui.close();
}
