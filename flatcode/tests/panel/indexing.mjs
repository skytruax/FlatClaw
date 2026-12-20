// Run the real scanner, LanceDB store and semantic_search tool. Only the model responses are scripted.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { foreign, open } from "./ui.mjs";

const model = "nomic-embed-text:latest";
let requests = 0, indexed = false, queried = false;
const ollama = createServer(async (req, res) => {
  requests++;
  res.setHeader("Content-Type", "application/json");
  if (req.url === "/api/tags") return res.end(JSON.stringify({ models: [{ name: model }] }));
  assert.equal(req.url, "/api/embed");
  let body = "";
  for await (const part of req) body += part;
  const { input, model: selected } = JSON.parse(body);
  assert.equal(selected.includes(":") ? selected : `${selected}:latest`, model);
  const embeddings = input.map((text) => {
    // Match a question with a code fragment without including its file name in the query.
    const source = text.includes("function total(items)"), query = text.includes("calculate purchase cost");
    indexed ||= source;
    queried ||= query;
    const vector = Array(768).fill(0);
    vector[source || query ? 0 : 1] = 1;
    return vector;
  });
  res.end(JSON.stringify({ model, embeddings }));
});

const ui = await open(), { page } = ui;
const account = /\bkilo\b|flatcode (?:account|gateway|pass|credits|cloud)|sign in to flatcode|remote control|share mode/i;
try {
  ollama.listen(11434, "127.0.0.1");
  await once(ollama, "listening");
  await page.locator('.activitybar [aria-label^="FlatCode"]').first().click({ timeout: 60_000 });
  const first = await ui.frame("#address");
  await first.fill("#address", "http://127.0.0.1:4200");
  await first.fill("#key", "flatcode_ana_0000");
  await first.click("#go");
  await ui.choosePersonal();
  const chat = await ui.frame("textarea.prompt-input", 90_000);
  await ui.until(/scripted/i);
  await ui.command("FlatCode: Settings");
  const settings = await ui.frame('[role=tab][data-key="providers"]', 60_000);
  const tab = (id) => settings.locator(`[role=tab][data-key="${id}"]`).first().click();
  const row = (title) => settings.locator(`[data-search-label="${title}"]:visible`);
  for (const [id, ready] of [["providers", /FlatClaw/], ["models", /Default Model/], ["experimental", /Formatter/], ["indexing", /Ollama \(local\)/]]) {
    await tab(id);
    await settings.getByText(ready).first().waitFor();
    if (id === "providers") {
      await settings.getByText("Disabled Providers", { exact: true }).click();
      await settings.getByText("Providers to hide from the provider list").waitFor();
      await settings.getByText("Show more providers", { exact: true }).click();
      const picker = settings.getByRole("dialog");
      await picker.getByText("Custom provider", { exact: true }).waitFor();
      assert.doesNotMatch(await picker.innerText(), account);
      await page.keyboard.press("Escape");
      await picker.waitFor({ state: "hidden" });
    }
    await ui.shot(`indexing-${id}`);
    assert.doesNotMatch(await settings.locator("body").innerText(), account);
  }
  await ui.until(/IDX Disabled/);
  assert.match(await row("Embedding provider").innerText(), /Ollama \(local\)/);
  assert.match(await row("Vector store").innerText(), /LanceDB/);
  await row("Embedding provider").locator("button").first().click();
  await settings.getByRole("option", { name: "OpenAI", exact: true }).waitFor();
  assert.doesNotMatch(await settings.locator("body").innerText(), account);
  await page.keyboard.press("Escape");
  assert.equal(requests, 0, "no calls before the project's consent");
  console.log("ok    account-free provider settings, local defaults, no requests before consent");

  const toggle = row("Enable indexing").locator('[data-slot="settings-row-input"]');
  await toggle.click();
  const status = row("Status");
  await status.locator(".indexing-status-badge--success, .indexing-status-badge--error")
    .or(status.filter({ hasText: account })).first().waitFor({ timeout: 45_000 });
  const result = await status.innerText();
  assert.doesNotMatch(result, account, "local indexing requested an account; rebuild the engine from source");
  assert.match(result, /IDX Complete/);
  assert.ok(indexed, "the scanner sent the sample function for embedding");
  await ui.shot("indexing-complete");
  await chat.locator("textarea.prompt-input").first().click();
  await page.keyboard.type("search: calculate purchase cost");
  await page.keyboard.press("Enter");
  const allow = chat.getByText("Allow once", { exact: true }).first();
  await ui.until(/Allow once|The tool said:/);
  if (await allow.isVisible()) await allow.click();
  await ui.until(/The tool said: Found 1 result[^]*src\/total\.js:\d+-\d+/);
  assert.ok(queried, "semantic_search embedded the query");
  console.log("ok    semantic_search retrieved the matching source file and line range");
  await toggle.click();
  await ui.until(/IDX Disabled/);
  assert.deepEqual(foreign(), []);
  console.log("ok    project indexing turned off; no outside services contacted");
} catch (error) {
  await ui.shot("indexing-failed");
  throw error;
} finally {
  ollama.close();
  await ui.close();
}
