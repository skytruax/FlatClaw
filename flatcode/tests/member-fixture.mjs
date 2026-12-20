// Browser portion of the disposable managed test. No existing browser profile,
// live service, device key file or real account is used.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";

const { chromium } = createRequire(new URL("../../web/package.json", import.meta.url))("playwright-core");

export async function enroll({ origin, root, officeEmail, officePassword, apiToken }) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome" });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    // Standalone Next.js keeps static assets outside the generated server tree.
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname.startsWith("/_next/static/")) return route.fulfill({ path: join(root, ".next", url.pathname.slice(7)) });
      if (url.pathname.startsWith("/branding/")) return route.fulfill({ path: join(root, "public", url.pathname) });
      return route.continue();
    });
    const button = name => page.getByRole("button", { name, exact: true });
    await page.goto(`${origin}/login`);
    await page.getByLabel("Email", { exact: true }).fill(officeEmail);
    await page.getByLabel("Password", { exact: true }).fill(officePassword);
    await button("Sign in").click();
    await page.waitForURL(`${origin}/me/flatcrates`);
    const connection = page.locator("#connection-jira");
    await connection.waitFor();
    assert.equal(await connection.count(), 1);
    for (const team of ["Bid review", "Operations"]) assert.ok((await connection.innerText()).includes(team));
    assert.equal(await page.locator('input[type="file"]').count(), 0);
    await connection.getByRole("button", { name: "Connect", exact: true }).click();
    await page.locator("#jira-workspaceUrl").fill("https://example.atlassian.net");
    await page.locator("#jira-email").fill(officeEmail);
    await page.locator("#jira-apiToken").fill(apiToken);
    const saved = page.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/services/jira"));
    await button("Save credentials").click();
    const response = await saved;
    assert.ok(response.ok(), `Account connection returned ${response.status()}`);
    assert.ok((await response.json()).provisioned, "Missing OpenClaw registration for Jira");
    await connection.getByText("Credentials saved", { exact: true }).waitFor();
    assert.ok(!(await page.content()).includes(apiToken));
    const keys = page.locator("#device-keys");
    await keys.getByText(/Starting model: Amazon Ergo/).waitFor();
    for (const width of [1280, 375]) {
      await page.setViewportSize({ width, height: 850 });
      assert.ok(await page.evaluate(() => [document.documentElement, document.querySelector("main")].every(el => el.scrollWidth <= innerWidth)), `Portal overflow at ${width}`);
    }
    await button("New key").click();
    await page.getByLabel("Device name").fill("Desktop");
    await button("Create key").click();
    await button("Show key").click();
    const key = await page.locator('dialog textarea[readonly]').inputValue();
    assert.ok(key.startsWith("flatcode_"));
    assert.equal(await page.getByLabel("Portal address").inputValue(), origin);
    await button("Done").click();
    await page.reload();
    await keys.getByText(/Key issued/).waitFor();
    assert.ok(!(await page.content()).includes(key));
    assert.deepEqual(errors, []);
    return { key };
  } finally {
    await browser.close();
  }
}
