// Measure prompt paint latency on FlatCode and unmodified Kilo under identical renderer CPU pressure.
// Synthetic keys are never submitted or recorded. Only event timings and aggregate statistics leave the webview.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { open, sleep } from "./ui.mjs";
const ui = await open(), { page } = ui;
const input = async (extension) => {
  for (const end = Date.now() + 60_000; ; await sleep(400)) {
    for (const frame of page.context().browser().contexts().flatMap((context) => context.pages()).flatMap((candidate) => candidate.frames())) {
      let owned = false;
      for (let owner = frame; owner; owner = owner.parentFrame()) if (decodeURIComponent(owner.url()).toLowerCase().includes(`extensionid=${extension.toLowerCase()}`)) owned = true;
      if (!owned) continue;
      if (await frame.locator("textarea.prompt-input").first().isVisible().catch(() => false)) return { frame, locator: frame.locator("textarea.prompt-input").first() };
    }
    if (Date.now() > end) throw new Error(`No visible prompt for ${extension}`);
  }
};
const instrument = (locator) => locator.evaluate((textarea) => {
  const state = { frames: [], queue: [], events: [], inputs: [], longtasks: [], heightReads: 0, scrollReads: 0, supportsFieldSizing: CSS.supports("field-sizing", "content") };
  // Solid handles input at document level, after keydown. Measure through the bubbling window event.
  let start;
  textarea.addEventListener("input", () => { start = performance.now(); }, true);
  window.addEventListener("input", (event) => {
    if (event.target !== textarea) return;
    if (event.inputType === "insertText" && event.data === "x") state.inputs.push(performance.now() - start);
    start = undefined;
  });
  for (const property of ["scrollHeight", "scrollTop"]) {
    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, property);
    Object.defineProperty(textarea, property, { ...descriptor, get() {
      if (property === "scrollHeight") state.heightReads++;
      else if (start !== undefined) state.scrollReads++;
      return descriptor.get.call(this);
    } });
  }
  globalThis.__flatcodeRestoreMetrics = () => { delete textarea.scrollHeight; delete textarea.scrollTop; };
  textarea.addEventListener("keydown", (event) => {
    if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
    const start = event.timeStamp;
    state.queue.push(performance.now() - start);
    requestAnimationFrame(() => state.frames.push(performance.now() - start));
  }, { capture: true });
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) if (entry.target === textarea && entry.name === "keydown") state.events.push({ duration: entry.duration, processing: entry.processingEnd - entry.processingStart });
  }).observe({ type: "event", durationThreshold: 0 });
  new PerformanceObserver((list) => { for (const entry of list.getEntries()) state.longtasks.push(entry.duration); }).observe({ type: "longtask" });
  globalThis.__flatcodeLatency = state;
});
const history = async (extension) => {
  const { locator } = await input(extension);
  for (let index = 0; index < 4; index++) {
    const before = (await (await fetch("http://127.0.0.1:4200/stub", { method: "POST", body: "{}" })).json()).reasonAnswers ?? 0;
    await locator.fill(`reason: long transcript fixture ${index + 1}`); await locator.press("Enter");
    for (const end = Date.now() + 90_000; ; await sleep(250)) {
      const complete = (await (await fetch("http://127.0.0.1:4200/stub", { method: "POST", body: "{}" })).json()).reasonAnswers ?? 0;
      if (complete > before) break;
      if (Date.now() > end) throw new Error("Timed out preparing a synthetic transcript");
    }
    await sleep(750);
  }
};
const measure = async (name, extension) => {
  const { frame, locator } = await input(extension); await locator.evaluate(() => globalThis.__flatcodeLatency = null);
  const cdp = await page.context().newCDPSession(frame.page()); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await instrument(locator);
  // Native text must remain visible without a second copy, including a final blank line.
  await locator.fill("Synthetic multiline sizing input used only by this test.\n".repeat(120)); await sleep(200);
  const native = (textarea) => textarea.previousElementSibling.matches(":empty") && getComputedStyle(textarea).color !== "rgba(0, 0, 0, 0)";
  if (name === "FlatCode" && !await locator.evaluate(native)) throw new Error("Plain multiline input is not painted natively");
  for (let index = 0; index < 32; index++) { await locator.press("x"); await sleep(25); }
  await sleep(200);
  const geometry = JSON.parse(await locator.evaluate((textarea) => {
    const overlay = document.querySelector(".prompt-input-highlight-overlay");
    globalThis.__flatcodeGeometry = { longHeight: textarea.getBoundingClientRect().height, mirrored: !overlay.matches(":empty"), sizing: textarea.style.fieldSizing };
    return JSON.stringify(globalThis.__flatcodeGeometry);
  }));
  if (geometry.longHeight < 199 || geometry.longHeight > 201 || (name === "FlatCode" && geometry.mirrored)) throw new Error(`Prompt height or native rendering regressed: ${JSON.stringify(geometry)}`);
  await locator.fill(""); await sleep(100);
  geometry.emptyHeight = await locator.evaluate((textarea) => { const height = textarea.getBoundingClientRect().height; globalThis.__flatcodeGeometry.emptyHeight = height; return height; });
  if (geometry.emptyHeight > 70) throw new Error(`The empty prompt did not shrink after clearing: ${JSON.stringify(geometry)}`);
  const longPrompt = "stream: paced fixture\n" + "The same synthetic multiline input is used for every measurement.\n".repeat(120);
  await locator.fill(longPrompt); await locator.press("Enter");
  await frame.getByText(/Streamed sentence 1\./).first().waitFor({ state: "attached", timeout: 90_000 });
  // Exercise a growing reply, not just the first few words. Avoid a Playwright
  // locator round trip per key: it would wait for a busy renderer before typing.
  await locator.focus();
  await locator.evaluate(() => {
    const counters = globalThis.__flatcodeLatency.stream = { updates: 0, mutations: 0 };
    window.addEventListener("message", ({ data }) => {
      if (data?.type === "partUpdated" || data?.type === "partsUpdated") counters.updates++;
    });
    const reply = [...document.querySelectorAll('[data-component="markdown"]')].find(node => node.textContent.includes("Streamed sentence 1."));
    if (!reply) throw new Error("No streaming markdown");
    new MutationObserver(() => counters.mutations++).observe(reply, { subtree: true, childList: true, characterData: true });
  });
  for (let index = 0; index < 120; index++) { await page.keyboard.press("x"); await sleep(40); }
  if (!await locator.evaluate(textarea => textarea.value === "x".repeat(120))) throw new Error("Draft changed while streaming");
  if (!await locator.evaluate(() => globalThis.__flatcodeLatency.stream.mutations > 1)) throw new Error("Streaming stopped while typing");
  await sleep(300);
  const report = JSON.parse(await locator.evaluate(() => JSON.stringify({ ...globalThis.__flatcodeLatency, geometry: globalThis.__flatcodeGeometry, promptHeight: document.querySelector("textarea.prompt-input").getBoundingClientRect().height })));
  await locator.evaluate(() => globalThis.__flatcodeRestoreMetrics());
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 }); await cdp.detach();
  const stats = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    const at = (index) => Math.round((sorted.at(index) ?? 0) * 10) / 10;
    return { count: values.length, median: at(Math.floor(sorted.length * 0.5)), p95: at(Math.floor(sorted.length * 0.95)), max: at(-1) };
  };
  console.log(`${name}: long draft input ms ${JSON.stringify(stats(report.inputs.slice(0, 32)))}, streaming input ms ${JSON.stringify(stats(report.inputs.slice(32)))}, synchronous scrollTop reads ${report.scrollReads}`);
  console.log(`${name}: frames ${JSON.stringify(stats(report.frames))}, event duration ${JSON.stringify(stats(report.events.map((entry) => entry.duration)))}, handlers ${JSON.stringify(stats(report.events.map((entry) => entry.processing)))}, long tasks ${JSON.stringify(stats(report.longtasks))}, textarea scrollHeight reads ${report.heightReads}, field sizing ${report.supportsFieldSizing}, prompt height ${Math.round(report.promptHeight)}`);
  console.log(`${name} streaming: key queue ms ${JSON.stringify(stats(report.queue.slice(32)))}, first 60 frames ${JSON.stringify(stats(report.frames.slice(32,92)))}, last 60 frames ${JSON.stringify(stats(report.frames.slice(92)))}, ${JSON.stringify(report.stream)}`);
  if (report.frames.length !== 152 || report.inputs.length !== 152) throw new Error("The synthetic keystroke sequence was not fully measured");
  await frame.getByText(/Streamed sentence 400\./).first().waitFor({ state: "attached", timeout: 30000 });
  const intact = await frame.locator('[data-component="markdown"]').evaluateAll(nodes => {
    const numbers = [...nodes.flatMap(node => [...node.textContent.matchAll(/Streamed sentence (\d+)\./g)])];
    return numbers.length === 400 && numbers.every((match, i) => Number(match[1]) === i + 1);
  });
  if (!intact) throw new Error("Lost, reordered or duplicated stream content");
  if (report.promptHeight > 201) throw new Error("The prompt exceeded its 200px cap");
  if (name === "FlatCode" && report.scrollReads !== 0) throw new Error("Plain input forced scroll layout");
  if (name === "FlatCode" && report.supportsFieldSizing && (report.heightReads !== 0 || report.geometry.sizing !== "content")) throw new Error(`Native prompt sizing was bypassed during typing: ${JSON.stringify({ reads: report.heightReads, geometry: report.geometry })}`);
  // Switch into rich rendering in a scrolled draft, then delete the mention.
  await locator.fill("Multiline fixture.\n".repeat(30));
  await locator.press("Control+End");
  await page.keyboard.insertText("@terminal ");
  await frame.locator(".prompt-input-file-mention").first().waitFor({ timeout: 5000 });
  const aligned = await locator.evaluate((textarea) => {
    const mirror = textarea.previousElementSibling;
    return getComputedStyle(textarea).color === "rgba(0, 0, 0, 0)" && mirror.textContent === textarea.value &&
      textarea.scrollTop > 0 && Math.abs(textarea.scrollTop - mirror.scrollTop) <= 1;
  });
  if (!aligned) throw new Error("Mention text or scroll alignment regressed");
  await locator.fill("plain text again");
  if (name === "FlatCode" && !await locator.evaluate(native)) throw new Error("Removing a mention did not restore native text");
  return report;
};
try {
  // Local, synthetic provider only: stock Kilo can create the same transcript without any external account.
  const config = join(process.env.HOME, ".config", "kilo"); mkdirSync(config, { recursive: true });
  writeFileSync(join(config, "kilo.json"), JSON.stringify({
    enabled_providers: ["scripted"], model: "scripted/scripted", small_model: "scripted/scripted",
    provider: { scripted: { name: "Scripted", npm: "@ai-sdk/openai-compatible", options: { baseURL: "http://127.0.0.1:4200/openai", apiKey: "flatcode_ana_0000" }, models: { scripted: { name: "scripted", reasoning: true, tool_call: true } } } },
  }, null, 2));

  await page.locator('.activitybar [aria-label^="FlatCode"]').first().click({ timeout: 60_000 });
  const connect = await ui.frame("#address"); await connect.fill("#address", "http://127.0.0.1:4200"); await connect.fill("#key", "flatcode_ana_0000"); await connect.click("#go");
  await ui.choosePersonal();
  await input("FlatClaw.flatcode"); await ui.until(/scripted/); await sleep(3000);
  await history("FlatClaw.flatcode"); await measure("FlatCode", "FlatClaw.flatcode");
  await page.locator('.activitybar [aria-label^="Kilo Code"]').first().click(); await sleep(6000);
  await history("kilocode.kilo-code"); await measure("Stock Kilo", "kilocode.kilo-code");
} catch (error) { console.error(error); await ui.shot("missing"); await ui.close(); process.exit(1); }
await ui.close();
