import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { _electron as electron } from 'playwright-core';
import { start } from './server.mjs';

test('isolated Electron window: connect, shared drop, selection, MCP, revocation', async t => {
  const state = await start(t);
  const home = await mkdtemp(join(tmpdir(), 'coworker-desktop-'));
  const env = { HOME: home, XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home, XDG_DATA_HOME: home,
    APPDATA: home, LOCALAPPDATA: home, DBUS_SESSION_BUS_ADDRESS: 'disabled:' };
  for (const field of ['PATH', 'DISPLAY', 'XAUTHORITY', 'SystemRoot', 'TMPDIR', 'TEMP', 'TMP']) {
    if (process.env[field]) env[field] = process.env[field];
  }
  const packaged = process.env.COWORKER_EXE;
  const app = await electron.launch({
    env, executablePath: packaged, chromiumSandbox: true,
    args: [`--user-data-dir=${home}`, '--password-store=basic', '--disable-background-networking', ...(packaged ? [] : [resolve('.')])],
  });
  t.after(async () => { await app.close(); await rm(home, { force: true, recursive: true }); });
  const page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.waitForSelector('#sign-in:enabled');
  assert.equal(page.url(), 'coworker://app/index.html');
  assert(await page.evaluate(() => !window.require && !window.process && !window.coworker.request));
  const prefs = await app.evaluate(({ BrowserWindow }) => {
    const { sandbox, contextIsolation, nodeIntegration } = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();
    return { sandbox, contextIsolation, nodeIntegration };
  });
  assert.deepEqual(prefs, { sandbox: true, contextIsolation: true, nodeIntegration: false });
  await page.click('#example');
  assert.equal(await page.textContent('#title'), 'Oak Hall bid comparison');
  assert.match(await page.textContent('.prose'), /\$8,400 lower/);
  assert.equal(await page.locator('.prose table tbody tr').count(), 3);
  assert.equal(await page.isVisible('#composer'), false);
  assert.equal(await page.isVisible('#drop'), false);
  await page.locator('#files').getByText('Bid A.csv').click();
  assert.match(await page.textContent('#details'), /\$186,200/);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Draft a follow-up' }).click();
  assert.match(await page.textContent('.prose'), /Oak Hall quote clarification/);
  await page.getByRole('button', { name: 'Review changes' }).click();
  assert.match(await page.textContent('.prose'), /\$600 less/);
  await page.click('#leave-example');
  assert.equal(await page.textContent('#thread'), '');
  assert.deepEqual(state.requests, []);
  await page.fill('#address', state.address);
  await page.fill('#key', state.key);
  await page.click('#sign-in');
  await page.locator('#files').getByText('Bid A.csv', { exact: true }).waitFor();
  assert.equal(await page.inputValue('#key'), '');
  assert.equal(await page.textContent('#space-name'), 'Estimating');
  assert.equal(await page.textContent('#model-name'), 'Company model');
  assert.equal(await page.textContent('#count'), '1');
  await page.locator('#starters').getByText('Compare bids').click();
  assert.match(await page.inputValue('#prompt'), /line by line/);
  await page.locator('#starters').getByText('Review changes').click();
  await page.getByText('Cancel', { exact: true }).click();
  assert.match(await page.inputValue('#prompt'), /line by line/);
  await page.locator('#starters').getByText('Draft a follow-up').click();
  await page.getByText('Replace draft', { exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#prompt').value.includes('without sending'));
  assert.equal(await page.textContent('#attached'), '');
  assert.deepEqual(state.completions, []);
  await page.evaluate(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['unselected-bid-content-358'], 'New bid.csv'));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer }));
  });
  await page.getByText(/Everyone in this shared workspace/).waitFor();
  assert(!state.files.has('New bid.csv'));
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  await page.locator('#files').getByText('New bid.csv').waitFor();
  assert.equal(state.files.get('New bid.csv'), 'unselected-bid-content-358');
  assert.deepEqual(state.downloads, []);
  await page.locator('#files').getByText('Bid A.csv').click();
  await page.locator('#attached').getByText('Bid A.csv').waitFor();
  // Only the test process replaces the native dialog. No auto-confirm flag in the app.
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async (_, options) => ({ response: options.detail.includes('lookup') && options.defaultId === 0 ? 1 : 0 });
  });
  await page.fill('#prompt', 'Check the quote');
  await page.press('#prompt', 'Enter');
  await page.locator('.prose strong').waitFor();
  assert.equal(await page.locator('.prose strong').textContent(), '42');
  assert.equal(await page.locator('.prose img, .prose a').count(), 0);
  assert.deepEqual(state.downloads, ['Bid A.csv']);
  assert.deepEqual(state.calls, [{ name: 'lookup', arguments: { quote: 42 } }]);
  assert.equal(state.completions.length, 2);
  assert.deepEqual(state.completions[0].tools[0].function.parameters.properties.quote, { type: 'integer' });
  assert.deepEqual(state.completions[1].messages.at(-1), { role: 'tool', tool_call_id: 'request', content: 'Quote: 42' });
  assert(!JSON.stringify(state.completions).includes('unselected-bid-content-358'));
  state.revoked = true;
  await page.click('#refresh');
  await page.locator('#welcome').waitFor();
  assert.match(await page.textContent('#login-message'), /revoked/);
  assert.equal(await page.textContent('#thread'), '');
  assert.equal(await page.textContent('#files'), '');
  assert.deepEqual(errors, []);
});
