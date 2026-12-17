// FlatCode without FlatClaw: a person adds a provider of their own in the settings and works with it.
// The stand-in server plays the provider, at an address like any other OpenAI-compatible one.
import { foreign, open, sleep } from "./ui.mjs";
const ui = await open(), { page } = ui, results = [];
const check = (what, ok, more = "") => { results.push(ok); console.log(`${ok ? "ok    " : "FAILED"} ${what}${more ? `: ${more}` : ""}`); };
try {
  await page.locator('.activitybar [aria-label^="FlatCode"]').first().click({ timeout: 60_000 });
  const first = await ui.frame("#address"); await first.click("#own"); await ui.frame("textarea.prompt-input", 90_000); check("FlatCode opens without a server", true);

  await ui.command("FlatCode: Settings"); const f = await ui.frame('[role=tab][data-key="providers"]', 60_000);
  await f.locator('[role=tab][data-key="providers"]').first().click(); await ui.until(/Anthropic/, 60_000); await sleep(800);
  await f.locator('button:has-text("Connect")').last().click(); await sleep(1200);
  const box = f.locator("[role=dialog]"), put = (label, value) => box.getByLabel(label, { exact: true }).first().fill(value);
  await put("Provider ID", "mine"); await put("Display name", "My provider"); await put("Base URL", "http://127.0.0.1:4200/api/flatcode/v1/openai"); await put("API key", "flatcode_ana_0000"); await ui.shot("own-1-dialog");
  await box.locator('button:has-text("Fetch models")').click(); await sleep(3000); await ui.shot("own-2-models");
  const add = box.locator('button:has-text("model(s)")').first(); if (await add.isVisible()) { const all = box.locator('button:has-text("Select all")').first(); if (await all.isVisible()) await all.click(); await sleep(300); await add.click(); await sleep(800); }
  await box.locator('button:has-text("Submit"), button:has-text("Save"), button:has-text("Connect")').last().click();
  for (const end = Date.now() + 40_000; Date.now() < end && (await box.isVisible()); ) await sleep(500); await sleep(800); await ui.shot("own-3-connected");
  check("the provider is connected", /My provider/.test(await f.locator("body").innerText()) && !(await box.isVisible()));

  const chat = await ui.frame("textarea.prompt-input");
  if (!/scripted/.test(await chat.locator("body").innerText())) { await chat.locator('button:has-text("No providers"), button:has-text("Select model"), button:has-text("model")').last().click(); await sleep(1200); await page.keyboard.type("scripted"); await sleep(800); await page.keyboard.press("Enter"); await sleep(1200); }
  await ui.shot("own-4-chat");
  const say = async (text) => { await chat.locator("textarea.prompt-input").first().click(); await page.keyboard.type(text, { delay: 4 }); await page.keyboard.press("Enter"); };
  await say("Hello"); await ui.until(/scripted model answers/); check("a question is answered", true);

  // Not "echo": Kilo lets a few commands that only show something run without a question.
  await say(`run: node -e "console.log('this-ran-' + (40 + 2))"`); let asked = false;
  for (const end = Date.now() + 60_000; Date.now() < end; await sleep(500)) { const allow = chat.locator('button:has-text("Allow once")').first(); if (await allow.isVisible()) { asked = true; await ui.shot("own-5-asks"); await allow.click(); } if (/The tool said: this-ran-42/.test(await ui.text())) break; }
  check("a command runs, after asking", asked && /this-ran-42/.test(await ui.text())); await ui.shot("own-6-ran");
} catch (e) { console.error(e); results.push(false); await ui.shot("missing"); }
finally {
  const names = foreign(); if (names) check("no name outside of VS Code's own was asked for", names.length === 0, names.join(", "));
  await ui.close();
}
console.log(`${results.filter(Boolean).length} of ${results.length}`); process.exit(results.every(Boolean) ? 0 : 1);
