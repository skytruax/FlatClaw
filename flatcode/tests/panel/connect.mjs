// The way of a new user: install, connect, ask, use a connection, get new rules, lose the key.
import { foreign, open, sleep } from "./ui.mjs";
const KEY = "flatcode_ana_0000", SERVER = "http://127.0.0.1:4200";
const ui = await open(), { page } = ui, results = [];
const check = (what, ok, more = "") => { results.push(ok); console.log(`${ok ? "ok    " : "FAILED"} ${what}${more ? `: ${more}` : ""}`); };
const stub = (change) => fetch(`${SERVER}/stub`, { method: "POST", body: JSON.stringify(change) }).then((r) => r.json());
/** Types a message, presses Allow once when asked, and waits for a text. */
async function say(text, answer, ms = 90_000) {
  const f = await ui.frame("textarea.prompt-input"); await f.locator("textarea.prompt-input").first().click(); await page.keyboard.type(text, { delay: 4 }); await page.keyboard.press("Enter");
  for (const end = Date.now() + ms; ; await sleep(500)) {
    const shown = await ui.text(); if (answer.test(shown)) return shown;
    const allow = f.locator('button:has-text("Allow once")').first(); if (await allow.isVisible()) { await ui.shot("asks-first"); await allow.click(); }
    if (Date.now() > end) { await ui.shot("missing"); throw new Error(`no answer like ${answer} after ${ms / 1000} s`); }
  }
}

try {
  await page.locator('.activitybar [aria-label^="FlatCode"]').first().click({ timeout: 60_000 });
  let f = await ui.frame("#address"); await ui.shot("1-connect");
  check("a new user sees the connect page", /Connect to FlatClaw/.test(await ui.text()));

  await f.fill("#address", SERVER); await f.fill("#key", "flatcode_wrong"); await f.click("#go");
  await ui.until(/key is not valid/); await ui.shot("2-wrong-key"); check("a wrong key is refused with a clear message", true);

  await stub({ member: false }); // People without assigned FlatCrates go straight to My files.
  await f.fill("#key", KEY); await f.click("#go");
  await ui.frame("textarea.prompt-input", 90_000); await ui.until(/scripted|Ergo/i); await sleep(2500); await ui.shot("3-connected"); check("the right key opens the chat, with the server's model", true);

  if (process.env.UPSTREAM) {
    const t = await say("Who are you? Answer in one sentence.", /FlatCode[^]*FlatClaw|FlatClaw[^]*FlatCode/); await sleep(12_000); await ui.shot("4-who"); check("the agent knows its name", !/\bKilo\b/.test(t));
  } else {
    check("a question is answered", /scripted model answers/.test(await say("Hello", /scripted model answers/)));
  }
  await say("List the open orders.", /1221[^]*1222/); await sleep(1500); await ui.shot("5-connection"); check("a connection of the company answers", true);

  if (process.env.UPSTREAM) { await sleep(8000); check("the session gets a title", !/New session - 20/.test(await ui.text())); }
  if (!process.env.UPSTREAM && process.env.NAMES !== "none") { // only in the container: elsewhere the search would find these test files
    // Everything the agent's own shell can reach: its environment, that of every other program, and the files of this user.
    // The pattern does not match itself, so the command that searches is not found.
    const t = await say(`run: echo "places with the key: $( (env; cat /proc/[0-9]*/environ /proc/[0-9]*/cmdline; cat $(find /tmp /work /home -type f -size -20M 2>/dev/null)) 2>/dev/null | tr '\\0' '\\n' | grep -ac 'flatcode_a[n]a_0000')"`, /The tool said: places with the key: \d+/);
    const n = /said: places with the key: (\d+)/.exec(t)[1]; check("the agent's shell does not find the key", n === "0", `${n} places`);
  }

  await stub({ models: [...(await stub({})).models, "added-by-the-administrator"] }); await ui.command("FlatCode: Read the rules from FlatClaw again"); await sleep(25_000);
  f = await ui.frame("textarea.prompt-input"); await f.locator('button:has-text("scripted"), button:has-text("Ergo")').last().click(); await sleep(1500);
  check("a model the administrator adds appears without a restart", /added-by-the-administrator/.test(await ui.text())); await ui.shot("6-new-model"); await page.keyboard.press("Escape");

  await stub({ revoked: true }); await ui.command("FlatCode: Read the rules from FlatClaw again");
  await ui.frame("#address"); await ui.until(/key is not valid/); await ui.shot("7-revoked"); check("a revoked key leads back to the connect page", true);
  await stub({ revoked: false, member: true });
} finally {
  const names = foreign(); if (names) check("no name outside of VS Code's own was asked for", names.length === 0, names.join(", "));
  await ui.close();
}
console.log(`${results.filter(Boolean).length} of ${results.length}`); process.exit(results.every(Boolean) ? 0 : 1);
