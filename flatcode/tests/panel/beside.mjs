// FlatCode and Kilo Code in the same VS Code: both must start, and neither may change the other.
import { execSync } from "node:child_process";
import { open, sleep } from "./ui.mjs";
const KEY = "flatcode_ana_0000", SERVER = "http://127.0.0.1:4200", sh = (c) => execSync(c, { encoding: "utf8", shell: "/bin/bash" }).trim();
const ui = await open(), { page } = ui, results = [];
const check = (what, ok, more = "") => { results.push(ok); console.log(`${ok ? "ok    " : "FAILED"} ${what}${more ? `: ${more}` : ""}`); };
const engines = () => sh("pgrep -x kilo || true").split("\n").filter(Boolean).map((pid) => ({ pid, env: sh(`tr '\\0' '\\n' < /proc/${pid}/environ`), bin: sh(`readlink /proc/${pid}/exe`) }));
try {
  await page.locator('.activitybar [aria-label^="FlatCode"]').first().click({ timeout: 60_000 });
  const f = await ui.frame("#address"); await f.fill("#address", SERVER); await f.fill("#key", KEY); await f.click("#go");
  await ui.choosePersonal();
  await ui.frame("textarea.prompt-input", 90_000); await ui.until(/scripted/); await sleep(4000); await ui.shot("beside-1-flatcode"); check("FlatCode is connected to FlatClaw", true);
  await page.locator('.activitybar [aria-label^="Kilo Code"]').first().click(); await ui.until(/Kilo/, 90_000); await sleep(15_000); await ui.shot("beside-2-kilo");
  const text = await ui.text(); check("Kilo Code opens beside it, under its own name", /Kilo/.test(text) && !/FlatClaw/.test(text.split("=====").find((t) => /Kilo/.test(t)) ?? ""));
  const all = engines(), ours = all.filter((e) => /flatclaw\.flatcode/.test(e.bin)), theirs = all.filter((e) => /kilocode\.kilo-code/.test(e.bin));
  check("each runs its own engine", ours.length > 0 && theirs.length > 0, `${ours.length} of FlatCode, ${theirs.length} of Kilo`);
  check("Kilo's engine gets none of FlatCode's settings", theirs.every((e) => !/KILO_CONFIG_DIR|KILO_DB=|127\.0\.0\.1:9$/m.test(e.env)));
  check("the sessions are kept apart", /globalStorage\/flatclaw\.flatcode\/profiles\/[a-f0-9]{64}\/sessions\.db/.test(ours[0]?.env ?? ""), sh("ls ~/.local/share/kilo | tr '\\n' ' '"));
  const clash = sh("grep -rhiE 'already (exists|registered)|Cannot register|Activating extension .*(flatcode|kilo-code).* failed' /work/user/logs | grep -v 'panel command registration skipped' | sort | uniq -c | head -8 || true"); check("VS Code reports no clash", !clash, clash);
  await page.locator('.activitybar [aria-label^="FlatCode"]').first().click(); const c = await ui.frame("textarea.prompt-input"); await c.locator("textarea.prompt-input").first().click(); await page.keyboard.type("List the open orders.", { delay: 4 }); await page.keyboard.press("Enter");
  await ui.until(/1221[^]*1222/); await sleep(1500); await ui.shot("beside-3-flatcode-works"); check("FlatCode still works after Kilo has started", true);
} catch (e) { console.error(e); results.push(false); await ui.shot("missing"); }
finally { await ui.close(); }
console.log(`${results.filter(Boolean).length} of ${results.length}`); process.exit(results.every(Boolean) ? 0 : 1);
