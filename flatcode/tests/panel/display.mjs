// FlatCode's own Display additions: color choices and taller automatic reasoning windows survive a VS Code reload.
import { open, sleep } from "./ui.mjs";
const KEY = "flatcode_ana_0000", SERVER = "http://127.0.0.1:4200";
const ui = await open(), { page } = ui, results = [];
page.on("console", (message) => { if (message.text().includes("[FlatCode] Display")) console.log(`BROWSER ${message.type()}: ${message.text()}`); });
page.on("pageerror", (error) => console.log("BROWSER exception:", error.stack));
const check = (what, ok, more = "") => { results.push(ok); console.log(`${ok ? "ok    " : "FAILED"} ${what}${more ? `: ${more}` : ""}`); };
const reason = (frame) => frame.locator('[data-component="reasoning-part"] [data-slot="reasoning-content"]').last();
const automaticReason = (frame) => frame.locator('[data-component="reasoning-part"][data-auto-collapse] [data-slot="reasoning-content"]').last();
const color = async (frame, key, value) => {
  await frame.locator(`[data-default="${key}"]`).uncheck();
  await frame.locator(`[data-color="${key}"]`).evaluate((input, next) => { input.value = next; input.dispatchEvent(new Event("change", { bubbles: true })); }, value);
};
const showDisplay = async () => {
  // After a window reload, the command may briefly outrun activation of the reinstalled extension.
  for (let attempt = 0; ; attempt++) {
    await ui.command("FlatCode: Settings");
    try {
      const frame = await ui.frame('[role="tab"][data-key="display"]', 20_000);
      await frame.locator('[role="tab"][data-key="display"]').click();
      return await ui.frame('[data-flatcode-display]');
    } catch (error) { if (attempt === 2) throw error; }
  }
};

try {
  await fetch(`${SERVER}/stub`, { method: "POST", body: JSON.stringify({ reasoningDisplay: "preview" }) });
  await page.locator('.activitybar [aria-label^="FlatCode"]').first().click({ timeout: 60_000 });
  let frame = await ui.frame("#address"); await frame.fill("#address", SERVER); await frame.fill("#key", "flatcode_wrong"); await frame.click("#go");
  await ui.until(/key is not valid/); await frame.fill("#key", KEY); await frame.click("#go");
  await ui.choosePersonal();
  const chat = await ui.frame("textarea.prompt-input", 90_000); await ui.until(/scripted/); await sleep(2500);
  const say = async (text, answer) => {
    await chat.locator("textarea.prompt-input").first().click(); await page.keyboard.type(text, { delay: 4 }); await page.keyboard.press("Enter");
    for (const end = Date.now() + 90_000; ; await sleep(500)) {
      const shown = await ui.text(); if (answer.test(shown)) return shown;
      if (Date.now() > end) throw new Error(`no answer like ${answer}: ${shown.slice(-1200)}`);
    }
  };
  await say("Hello", /scripted model answers/);
  await say("reason: show a long thought", /finished a long reasoning response/); await sleep(2000);
  check("Kilo's automatic reasoning window starts at 120 px", await automaticReason(chat).evaluate((e) => getComputedStyle(e).maxHeight) === "120px");

  frame = await showDisplay();
  check("Display shows FlatCode color and height controls", await frame.locator("[data-reasoning]").isVisible() && await frame.locator('[data-color="text"]').isVisible());
  check("appearance follows Kilo by default", await frame.locator('[data-default="text"]').isChecked() && await frame.locator('[data-default="secondary"]').isChecked() && await frame.locator("[data-reasoning]").inputValue() === "");

  await color(frame, "text", "#3366ff"); await color(frame, "secondary", "#abcdef"); await frame.locator("[data-reasoning]").selectOption("360"); await sleep(1500);
  const activeChat = await ui.frame("textarea.prompt-input");
  check("the taller setting changes the real chat reasoning window", await reason(activeChat).evaluate((e) => getComputedStyle(e).maxHeight) === "360px");
  await activeChat.locator('[data-component="reasoning-part"] [data-slot="collapsible-trigger"]').last().click(); await sleep(800);
  const proseColor = await activeChat.locator('[data-slot="text-part-body"] > [data-component="markdown"]').last().evaluate((e) => getComputedStyle(e).color);
  const reasoningColor = await activeChat.locator('[data-component="reasoning-part"] [data-component="markdown"]').last().evaluate((e) => getComputedStyle(e).color);
  const geometry = await reason(activeChat).evaluate((e) => ({ client: e.clientHeight, scroll: e.scrollHeight, overflow: getComputedStyle(e).overflowY }));
  check("the chosen chat and reasoning colors apply without changing global theme tokens", proseColor === "rgb(51, 102, 255)" && reasoningColor === "rgb(171, 205, 239)");
  check("tall reasoning scrolls inside its larger window", geometry.client <= 360 && geometry.scroll > geometry.client && geometry.overflow === "auto");
  await ui.shot("display-flatcode-options");

  await page.reload({ waitUntil: "load" }); await sleep(4000);
  await page.locator('.activitybar [aria-label^="FlatCode"]').first().click({ timeout: 60_000 }); await ui.command("FlatCode: Settings");
  frame = await showDisplay();
  const saved = await frame.locator('[data-color="text"]').inputValue() === "#3366ff" && await frame.locator('[data-color="secondary"]').inputValue() === "#abcdef" && await frame.locator("[data-reasoning]").inputValue() === "360";
  const reopenedChat = await ui.frame("textarea.prompt-input", 60_000);
  await reopenedChat.getByText(/The scripted model fin/).first().click({ timeout: 30_000 });
  await reason(reopenedChat).waitFor({ state: "attached", timeout: 60_000 });
  check("colors and reasoning height survive a VS Code reload", saved && await reason(reopenedChat).evaluate((e) => getComputedStyle(e).maxHeight) === "360px");

  await frame.locator("[data-reasoning]").selectOption("none"); await sleep(1000);
  const full = reason(reopenedChat); const fullStyle = await full.evaluate((e) => ({ height: getComputedStyle(e).maxHeight, mask: getComputedStyle(e).maskImage }));
  check("full height removes the size cap and fade", fullStyle.height === "none" && fullStyle.mask === "none");

  await frame.locator('[data-default="text"]').check(); await frame.locator('[data-default="secondary"]').check(); await frame.locator("[data-reasoning]").selectOption(""); await sleep(1000);
  const restoredColor = await reopenedChat.locator('[data-slot="text-part-body"] > [data-component="markdown"]').last().evaluate((e) => getComputedStyle(e).color);
  const override = await reopenedChat.locator("[data-flatcode-reasoning]").textContent();
  check("theme defaults restore Kilo without an override", restoredColor !== "rgb(51, 102, 255)" && override === "");
} catch (e) { console.error(e); results.push(false); await ui.shot("missing"); }
finally { await ui.close(); }
console.log(`${results.filter(Boolean).length} of ${results.length}`); process.exit(results.every(Boolean) ? 0 : 1);
