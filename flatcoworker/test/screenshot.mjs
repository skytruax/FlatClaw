import { chromium } from 'playwright-core';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { bundle } from '../build.mjs';

// Fixture has its own entrypoint, never copied into out/app or the installer.
await bundle('out/fixture', 'test/fixture.js');
const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-background-networking'] });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 780 }, deviceScaleFactor: 2, offline: true });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(pathToFileURL(resolve('out/fixture/index.html')).href);
  await page.evaluate(() => document.fonts.ready);
  assert.deepEqual(errors, []);
  assert.equal(await page.locator('table').count(), 1);
  assert(await page.locator('#messages').evaluate(n => n.scrollHeight <= n.clientHeight), 'Chat clipped');
  const image = await page.screenshot();
  await sharp(image).resize(1200).png().toFile('out/fixture/preview.png');
  await sharp(image).webp({ quality: 94 }).toFile('../web/public/flatcode/coworker.webp');
} finally {
  await browser.close();
}
