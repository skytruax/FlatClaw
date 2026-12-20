// Exercise the packaged picker and the actual engine queue against two local models.
import assert from "node:assert/strict";
import { open, foreign } from "./ui.mjs";

const server = "http://127.0.0.1:4200";
const ui = await open(), { page } = ui;
try {
  await fetch(`${server}/stub`, { method: "POST", body: JSON.stringify({ models: ["scripted", "second"] }) });
  await page.locator('.activitybar [aria-label^="FlatCode"]').first().click({ timeout: 60_000 });
  const connect = await ui.frame("#address");
  await connect.fill("#address", server);
  await connect.fill("#key", "flatcode_ana_0000");
  await connect.click("#go");
  await ui.choosePersonal();
  const chat = await ui.frame("textarea.prompt-input", 90_000);
  const send = async (text) => {
    const input = chat.locator("textarea.prompt-input").first();
    await input.fill(text);
    await input.press("Enter");
  };
  await ui.until(/scripted/);
  await send("Hello");
  await ui.until(/The scripted model answers/);
  await ui.command("FlatCode: Settings");
  const tab = '[role="tab"][data-key="models"]';
  await (await ui.frame(tab)).locator(tab).click();
  const form = (await ui.frame("[data-flatcode-timer]")).locator("[data-flatcode-timer]");
  const target = form.locator("[name=target]");
  await target.selectOption({ label: "FlatClaw Gateway / second (Primary)" });
  assert.equal(await target.locator("option").count(), 3);
  const set = form.locator("[type=submit]"), cancel = form.locator("[type=button]");
  await set.click();
  await cancel.waitFor();
  assert.match(await form.innerText(), /Scheduled: FlatClaw Gateway \/ second/);
  await ui.shot("timer");
  await cancel.click();
  await cancel.waitFor({ state: "hidden" });
  console.log("ok    Schedule and cancel a countdown");

  await form.locator("[name=mode]").selectOption("at");
  const time = form.locator("[name=time]");
  await time.fill("2020-01-01T12:00:00");
  await set.click();
  assert.match(await form.innerText(), /in the future/);
  const schedule = async () => {
    await time.evaluate((input) => {
      const date = new Date(Date.now() + 4000);
      input.value = new Date(+date - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
    });
    await set.click();
    await cancel.waitFor();
  };
  await schedule();
  await form.getByText("Current model: FlatClaw Gateway / second").waitFor();
  await send("timer check");
  await ui.until(/Timer check answered by second/);
  console.log("ok    Select the new model for the next real message");

  await target.selectOption({ label: "FlatClaw Gateway / scripted (Primary)" });
  await form.locator("[name=handoff]").check();
  await schedule();
  await send("stream: work in progress");
  await ui.until(/Streamed sentence 400/);
  await ui.until(/Continued with scripted/);
  assert.deepEqual(foreign(), []);
  console.log("ok    The original stream finishes and the next provider request uses the scheduled model");
} catch (error) {
  await ui.shot("timer-failure");
  throw error;
} finally { await ui.close(); }
