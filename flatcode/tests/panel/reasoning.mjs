// Real VS Code and engine, offline scripted Gateway. Only synthetic model choices travel to the stand-in.
import assert from "node:assert/strict";
import { open, foreign } from "./ui.mjs";

const server = "http://127.0.0.1:4200";
const ui = await open(), { page } = ui;
const command = "FlatCode: Set FlatClaw Reasoning";
const rows = page.locator(".quick-input-widget .monaco-list-row");
const stub = async (reasoning) => {
  const res = await fetch(`${server}/stub`, { method: "POST", body: JSON.stringify({ models: ["scripted", "fixed", "plain"], reasoning }) });
  assert.equal(res.status, 200);
};
try {
  const fixed = { levels: ["low"], default: "low", locked: true };
  await stub({ scripted: { levels: ["none", "medium", "xhigh"], default: "medium", locked: false }, fixed });
  await page.locator('.activitybar [aria-label^="FlatCode"]').first().click({ timeout: 60000 });
  const connect = await ui.frame("#address");
  await connect.fill("#address", server);
  await connect.fill("#key", "flatcode_ana_0000");
  await connect.click("#go");
  await ui.choosePersonal();
  const chat = await ui.frame("textarea.prompt-input", 90000);
  const check = async (answer) => {
    const input = chat.locator("textarea.prompt-input").first();
    await input.fill("effort check");
    await input.press("Enter");
    await ui.until(answer);
  };
  await ui.until(/scripted/);
  await ui.command(command);
  await rows.filter({ hasText: "Locked: low" }).first().waitFor();
  assert.equal(await rows.count(), 2);
  await rows.filter({ hasText: "scripted" }).first().click();
  await rows.filter({ hasText: "xhigh" }).first().waitFor();
  assert.equal(await rows.count(), 4);
  await rows.filter({ hasText: "xhigh" }).first().click();
  await check(/Requested: xhigh\. Applied: xhigh/);
  console.log("ok    Only eligible models and levels appear. An explicit choice reaches the Gateway.");

  await ui.command(command);
  await rows.filter({ hasText: "xhigh" }).first().click();
  await rows.filter({ hasText: "Gateway default (medium)" }).first().click();
  await check(/Requested: omitted\. Applied: medium/);
  console.log("ok    Reset omits the field and lets the Gateway choose.");

  await stub({ scripted: fixed });
  await ui.command("FlatCode: Read the rules from FlatClaw again");
  await ui.command(command);
  await page.getByText(/administrator locked reasoning at low/).first().waitFor();
  await check(/Requested: omitted\. Applied: low/);
  assert.deepEqual(foreign(), []);
  console.log("ok    A refreshed lock is read-only and the Gateway applies it.");
} catch (error) {
  await ui.shot("reasoning-failure");
  throw error;
} finally { await ui.close(); }
