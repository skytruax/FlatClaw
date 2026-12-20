// What the panel tests need from a running VS Code: find a page inside it, type, press, read, take a picture.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { hostname } from "node:os";
const { chromium } = createRequire(process.env.DRIVER ?? "/opt/driver/")("playwright-core"); // native.mjs sets DRIVER, SHOTS and NAMES
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// A webview page may go away while we look at it. Anything else is an error of the test.
const gone = (e) => { if (!/detached|closed|Timeout|context|navigat/i.test(e.message)) throw e; };

const VSCODE = /(^|\.)(visualstudio\.com|vscode-cdn\.net|vscode-unpkg\.net|microsoft\.com|exp-tas\.com|vscode\.dev|githubcopilot\.com|gvt1\.com|google\.com|googleapis\.com|msedge\.net|digicert\.com)$/;
/** The names that were asked for and do not belong to VS Code. Null outside the container, where nobody writes them down. */
export function foreign() {
  if (process.env.NAMES === "none") return null;
  return [...new Set(readFileSync("/tmp/names.log", "utf8").split("\n").filter(Boolean))].filter((n) => !VSCODE.test(n) && n !== hostname());
}

export async function open(shots = process.env.SHOTS ?? "/shots") {
  const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
  const page = browser.contexts().flatMap((c) => c.pages()).find((p) => /workbench/.test(p.url()));
  if (!page) throw new Error("VS Code shows no window");
  const webviews = () => page.frames().filter((f) => /webview/.test(f.url()));
  const ui = {
    page,
    choosePersonal: () => page.locator(".quick-input-widget .monaco-list-row").filter({ hasText: "Personal" }).first().click(),
    shot: async (name) => { await page.screenshot({ path: `${shots}/${name}.png` }); },
    /** Runs a command from the command palette. */
    command: async (title) => { await page.keyboard.press("F1"); await sleep(500); await page.keyboard.type(title, { delay: 8 }); await sleep(900); await page.keyboard.press("Enter"); await sleep(700); },
    /** The page inside VS Code that shows this element. */
    frame: async (selector, ms = 30_000) => {
      for (const end = Date.now() + ms; ; await sleep(250)) {
        for (const f of webviews()) if (await f.locator(selector).first().isVisible({ timeout: 250 }).catch(gone)) return f;
        if (Date.now() > end) { await ui.shot("missing"); throw new Error(`nothing shows ${selector}`); }
      }
    },
    /** All text in all pages inside VS Code. */
    text: async () => (await Promise.all(webviews().map((f) => f.locator("body").innerText({ timeout: 1_000 }).catch(gone)))).filter(Boolean).join("\n=====\n"),
    until: async (pattern, ms = 60_000) => {
      for (const end = Date.now() + ms; ; await sleep(400)) {
        const t = await ui.text(); if (pattern.test(t)) return t;
        if (Date.now() > end) { await ui.shot("missing"); throw new Error(`no text like ${pattern} after ${ms / 1000} s`); }
      }
    },
    close: () => browser.close(),
  };
  return ui;
}
