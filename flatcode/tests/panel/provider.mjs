// FlatClaw as one of the providers: a person starts with a provider of their own, then chooses FlatClaw in the settings.
// From then on the connections and rules come from the server, and the person's own connection waits until they disconnect.
import { readdirSync, readFileSync } from "node:fs";
import { open, sleep } from "./ui.mjs";
const KEY = "flatcode_ana_0000", SERVER = "http://127.0.0.1:4200";
const ui = await open(), { page } = ui, results = [];
const check = (what, ok, more = "") => { results.push(ok); console.log(`${ok ? "ok    " : "FAILED"} ${what}${more ? `: ${more}` : ""}`); };
const connections = async (f) => { await tab(f, "agentBehaviour"); const mcp = f.locator('[role=tab][data-key="mcpServers"], button:has-text("MCP")').first(); if (await mcp.isVisible()) { await mcp.click(); await sleep(3000); } return f.locator("body").innerText(); };
const tab = async (f, value) => { await f.locator(`[role=tab][data-key="${value}"]`).first().click(); await sleep(1500); return f.locator("body").innerText(); };

try {
  await page.locator('.activitybar [aria-label^="FlatCode"]').first().click({ timeout: 60_000 });
  const first = await ui.frame("#address"); await first.click("#own");
  const chat = await ui.frame("textarea.prompt-input", 90_000); await sleep(8000); await ui.shot("a-own-provider");
  check("FlatCode opens without a server", true);
  const warn = await chat.locator("[aria-label*='arning'], [title*='arning'], .prompt-input-warning, [data-icon*='warning']").evaluateAll((e) => e.map((x) => `${x.tagName} ${x.className} ${x.getAttribute("aria-label") ?? x.getAttribute("title") ?? ""}`)); console.log("warnings in the input:", warn);

  await ui.command("FlatCode: Settings"); let f = await ui.frame('[role=tab][data-key="providers"]', 60_000);
  await tab(f, "providers"); await ui.until(/Anthropic/, 60_000); await sleep(500); let text = await f.locator("body").innerText(); await ui.shot("b-providers");
  check("FlatClaw is in the list of providers", /FlatClaw/.test(text)); check("Kilo Gateway is not", !/(Kilo|FlatCode) Gateway|Anaconda/.test(text));

  text = await connections(f); await ui.shot("b2-own-connections"); check("the person's own connection is listed, and nothing of a Kilo Code on this computer", /\bmine\b/.test(text) && !/of-(old-)?kilo/.test(text), (text.match(/of-(old-)?kilo/g) ?? []).join(", "));
  await tab(f, "providers"); await ui.until(/Anthropic/, 60_000);

  // FlatClaw is the first in the list, so its button is the first that says Connect.
  await f.locator('button:has-text("Connect")').first().click(); await sleep(1500); await ui.shot("c-dialog");
  const box = f.locator("[role=dialog]"), fields = box.locator("input"); console.log("dialog:", (await box.innerText()).replace(/\s*\n\s*/g, " | "));
  const n = await fields.count(); for (let i = 0; i < n; i++) { const kind = await fields.nth(i).getAttribute("type"); await fields.nth(i).fill(kind === "password" ? "flatcode_wrong" : SERVER); }
  await box.locator("button").last().click(); await sleep(3000); await ui.shot("d-wrong-key"); check("a wrong key gives the server's message in the dialog", /not valid/.test(await f.locator("body").innerText()));
  for (let i = 0; i < n; i++) if ((await fields.nth(i).getAttribute("type")) === "password") await fields.nth(i).fill(KEY);
  await box.locator("button").last().click();
  await ui.choosePersonal();
  const reload = async () => {
    await page.getByRole("button", { name: /Reload Window/ }).first().click();
    await f.locator("body").waitFor({ state: "detached" }).catch((e) => { if (!/detached/.test(e.message)) throw e; });
    await ui.frame("textarea.prompt-input", 90000);
    await ui.command("FlatCode: Settings");
    f = await ui.frame('[role=tab][data-key="providers"]', 60000);
    await tab(f, "providers");
  };
  await reload(); await ui.until(/FlatClaw Gateway/); await ui.shot("e-connected");
  text = await f.locator("body").innerText(); check("FlatClaw is connected", /FlatClaw Gateway/.test(text) && !(await f.locator("[role=dialog]").isVisible()));

  text = await connections(f); await ui.shot("f-connections"); console.log("connections page:", text.replace(/\s*\n\s*/g, " | ").slice(0, 900));
  check("the company's connection is listed", /\bdemo\b/.test(text));

  // The rules the engine reads: the company's connection on, the person's own one off. After disconnecting, the other way round.
  const rules = () => JSON.parse(readFileSync(`/tmp/${readdirSync("/tmp").find((d) => d.startsWith("flatcode-"))}/kilo.json`, "utf8"));
  check("the person's own connection is off while FlatClaw manages", !/\bmine\b/.test(text) && !rules().mcp?.mine?.enabled && rules().mcp?.demo?.enabled === true);
  console.log("\nWhat still says Kilo, by page:");
  for (const t of await f.locator("[role=tab][data-key]").evaluateAll((e) => [...new Set(e.map((x) => x.getAttribute("data-key")))])) { const s = await tab(f, t).catch((e) => `could not open: ${e.message.slice(0, 80)}`); const left = [...new Set(s.match(/[^\n]*\bKilo[^\n]*/g) ?? [])]; console.log(`  ${t}: ${left.join(" ; ") || "nothing"}`); await ui.shot(`tab-${t}`); }
  await tab(f, "providers"); await f.locator('button:has-text("Delete"), button[aria-label="Delete"], button[title="Delete"]').first().click(); await sleep(1500); await ui.shot("g-disconnect");
  const sure = f.locator('[role=dialog] button, [role=alertdialog] button').last(); if (await sure.isVisible()) await sure.click(); await reload(); await ui.until(/Anthropic/, 60_000); await sleep(1500); await ui.shot("h-disconnected");
  check("after disconnecting, the person's own settings count again", !rules().mcp && !rules().provider);
} catch (e) { console.error(e); results.push(false); await ui.shot("missing"); }
finally { await ui.close(); }
console.log(`${results.filter(Boolean).length} of ${results.length}`); process.exit(results.every(Boolean) ? 0 : 1);
