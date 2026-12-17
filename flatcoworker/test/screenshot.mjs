import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import sharp from 'sharp';

const root = fileURLToPath(new URL('..', import.meta.url));
const output = resolve(root, '../web/public/flatcoworker');

// The connected tour must use a fresh, isolated Portal with sample workspaces.
// Never pass the operator environment or an existing desktop profile to Electron.
export async function captureDesktop(portal) {
  const home = await mkdtemp(join(tmpdir(), 'coworker-capture-'));
  const env = { HOME: home, XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home, XDG_DATA_HOME: home,
    APPDATA: home, LOCALAPPDATA: home, DBUS_SESSION_BUS_ADDRESS: 'disabled:' };
  for (const field of ['PATH', 'DISPLAY', 'XAUTHORITY', 'SystemRoot', 'TMPDIR', 'TEMP', 'TMP']) {
    if (process.env[field]) env[field] = process.env[field];
  }
  const executablePath = process.env.COWORKER_EXE;
  let app;
  try {
    app = await electron.launch({ env, executablePath, chromiumSandbox: true,
      args: [`--user-data-dir=${home}`, '--password-store=basic', '--disable-background-networking',
        '--force-device-scale-factor=2', ...(executablePath ? [] : [root])],
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.waitForSelector('[data-provider=synthetic]:enabled');
    assert.equal(page.url(), 'coworker://app/index.html');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1080, 760));
    await page.waitForFunction(() => window.innerWidth === 1080 && window.innerHeight === 760);
    await mkdir(output, { recursive: true });
    await copyFile(join(root, 'out/app/mark.svg'), join(output, 'mark.svg'));

    async function capture(name) {
      await page.mouse.move(0, 0);
      await page.evaluate(() => document.fonts.ready);
      assert.deepEqual(errors, []);
      assert.equal(await page.inputValue('#key'), '');
      assert(await page.locator('#messages').evaluate(el => el.scrollHeight <= el.clientHeight));
      const image = await app.evaluate(async ({ BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows()[0];
        return (await window.webContents.capturePage()).toPNG().toString('base64');
      });
      const meta = await sharp(Buffer.from(image, 'base64')).webp({ quality: 93 }).toFile(join(output, `${name}.webp`));
      console.log(`Electron: ${name}, ${meta.width} x ${meta.height}`);
    }

    await capture('blank');
    await page.click('[data-provider=synthetic]');
    await capture('synthetic');
    if (!portal) return;
    assert.equal(new URL(portal.address).hostname, '127.0.0.1');
    await page.click('#cancel');
    await page.click('#more-providers');
    await page.click('[data-provider=flatclaw]');
    await capture('welcome');
    await page.fill('#address', portal.address);
    await page.fill('#key', portal.key);
    await page.click('#sign-in');
    await page.locator('#space-name').getByText('Estimating', { exact: true }).waitFor();
    assert.equal(await page.locator('#space option[value="contracts"]').count(), 0);
    if (await page.isVisible('#banner [data-icon=close]')) await page.click('#banner [data-icon=close]');

    async function workspace(id, files, question) {
      if (await page.inputValue('#space') !== id) {
        await page.selectOption('#space', id);
        await page.getByRole('button', { name: 'Clear chat' }).click();
      }
      await page.waitForFunction(id => document.querySelector('#space-name').textContent.toLowerCase() === id, id);
      await page.locator('#files').getByText('This folder is empty.').waitFor();
      const names = Object.keys(files);
      await page.setInputFiles('#picker', names.map(name => ({ name, mimeType: 'text/plain', buffer: Buffer.from(files[name]) })));
      await page.getByText(/Everyone in this shared workspace/).waitFor();
      assert.equal((await page.innerText('#popup h2')).toLowerCase(), `upload to ${id}?`);
      if (id === 'estimating') await capture('upload');
      await page.getByRole('button', { name: 'Upload', exact: true }).click();
      for (const name of names) await page.getByTitle(`Attach ${name}`, { exact: true }).waitFor();
      for (const name of names.slice(0, 2)) await page.getByTitle(`Attach ${name}`, { exact: true }).click();
      await page.fill('#prompt', question);
      await page.locator('#attached').getByText(names[1]).waitFor();
    }
    await workspace('estimating', {
      'Bid A.csv': 'Base,186200\nSite cleanup,Excluded', 'Bid B.csv': 'Base,194600\nSite cleanup,Included',
      'Scope notes.txt': 'Both cleanup and equipment rental are required.',
    }, 'Which costs are missing from these bids? Draft a note to the supplier.');
    await capture('workspace');
    await workspace('purchasing', {
      'Purchase order.csv': 'Materials,4220\nDelivery,320', 'Invoice 1042.csv': 'Materials,4220\nDelivery,640',
      'Delivery notes.txt': 'Confirm number of deliveries before paying.',
    }, 'Compare invoice 1042 with the order. Flag any charges we should check before payment.');
    await capture('invoice');
    await workspace('operations', {
      'Site walk.txt': 'The loading bay is blocked.', 'Schedule.csv': '8 AM,Crew arrival\n8 AM,Delivery',
      'Contacts.csv': 'Site lead,East gate\nDispatcher,Main office',
    }, 'Read the site notes and schedule. Who needs to do what before the crew arrives at 8 AM?');
    await capture('handoff');
    assert.deepEqual(errors, []);
  } finally {
    await app?.close();
    await rm(home, { recursive: true, force: true });
  }
}

if (import.meta.main) await captureDesktop();
