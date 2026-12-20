import assert from "node:assert/strict";
import { globSync } from "node:fs";
import { open } from "./ui.mjs";

const ui = await open(), { page } = ui;
// The original Linux package has the Settings switch, but not the new opt-in prompt or team picker.
const legacy = globSync("/work/extensions/flatclaw.flatcode-7.9.3{,-*}").length > 0;
const show = () => ui.command("FlatCode: Show Project Memory");
const enable = page.getByText("Enable project memory", { exact: true }).last();
const picker = page.locator(".quick-input-widget");
const dismiss = async () => {
  await page.keyboard.press("Escape");
  await picker.waitFor({ state: "hidden" });
};
const toggle = async (enabled) => {
  await ui.command("FlatCode: Toggle Project Memory");
  await page.getByText(`Project memory ${enabled ? "enabled" : "disabled"}.`, { exact: true }).last().waitFor({ timeout: 8_000 });
};
const activate = () => page.locator('.activitybar [aria-label^="FlatCode"]').first().click({ timeout: 60_000 });
const sidebar = () => ui.frame("textarea.prompt-input", 90_000);
const settings = async () => {
  await ui.command("FlatCode: Settings");
  const selector = '[role="tab"][data-key="context"]';
  const frame = await ui.frame(selector);
  await frame.locator(selector).click();
  return frame.locator('[data-slot="settings-row"][data-search-label="Project memory"]');
};
const state = async (row, enabled) => {
  await row.locator('[data-slot="settings-row-label-subtitle"]').filter({ hasText: enabled ? /Enabled|doesn't have any memory|memory is on/i : /^Disabled$/ }).waitFor({ timeout: 12_000 });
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
  await row.locator('[data-slot="switch-control"]').click();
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
  await row.locator('[data-slot="switch-control"]').click();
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
  await toggle(false);
  await status(false);
  await state(row, false);
  console.log("ok    Palette changes reach Settings and chat without losing notes");
} catch (error) {
  await ui.shot("memory-failure");
  throw error;
} finally {
  await ui.close();
}
