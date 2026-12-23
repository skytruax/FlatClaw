import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFile, spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { verifyCore } from '../verify-core.mjs';
import config from '../src-tauri/tauri.conf.json' with { type: 'json' };

// WebDriver cannot drive native GTK pickers. Only use this on a private display.
export async function pickFirstFolder(title, cancel = false) {
  assert.match(process.env.XAUTHORITY || '', /xvfb-run\./);
  const xdo = async (...args) => (await promisify(execFile)('xdotool', args, { timeout: 10000 })).stdout.trim();
  const dialog = await xdo('search', '--onlyvisible', '--sync', '--name', `^${title}$`);
  assert.match(dialog, /^\d+$/);
  await xdo('windowfocus', '--sync', dialog, 'key', cancel ? 'Escape' : 'alt+1');
  if (cancel) return;
  await delay(250);
  await xdo('key', 'Home', 'alt+o');
}

// The only automation interface is WebKit's driver in a disposable local profile.
export async function openDesktop(t, { scale = 1, captureLinks = false } = {}) {
  const binary = process.env.COWORKER_EXE ? resolve(process.env.COWORKER_EXE)
    : resolve(import.meta.dirname, '../src-tauri/target/release/flatcoworker');
  await verifyCore(binary);
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  const driver = `http://127.0.0.1:${port}`;
  await new Promise(resolve => socket.close(resolve));
  async function command(method, path, body) {
    const response = await fetch(driver + path, {
      method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
    const { value } = await response.json();
    if (!response.ok) throw new Error(`${method} ${path}: ${value.error}: ${value.message}`);
    return value;
  }

  const home = await mkdtemp(resolve(tmpdir(), 'flatcoworker-webkit-'));
  const bookmark = resolve(home, 'Fixture');
  await mkdir(resolve(bookmark, 'Local'), { recursive: true });
  await mkdir(resolve(home, 'gtk-3.0'));
  await writeFile(resolve(home, 'gtk-3.0/bookmarks'), `${pathToFileURL(bookmark)} Test projects\n`);
  // Register a browser only in this disposable WebDriver profile.
  const opened = resolve(home, 'opened');
  if (captureLinks) {
    await mkdir(resolve(home, 'applications'));
    await writeFile(opened, '');
    await writeFile(resolve(home, 'browser.mjs'), `import { appendFileSync } from 'node:fs';
      appendFileSync(new URL('opened', import.meta.url), process.argv.slice(2).join(' ') + '\\n');`);
    await writeFile(resolve(home, 'applications/test-browser.desktop'),
      `[Desktop Entry]\nName=Test browser\nType=Application\nExec="${process.execPath}" "${home}/browser.mjs" %u\nMimeType=x-scheme-handler/https;x-scheme-handler/http;\n`);
    await writeFile(resolve(home, 'mimeapps.list'),
      '[Default Applications]\nx-scheme-handler/https=test-browser.desktop;\nx-scheme-handler/http=test-browser.desktop;\n');
  }
  const { PATH, DISPLAY, XAUTHORITY } = process.env;
  const proc = spawn('WebKitWebDriver', ['--host=127.0.0.1', `--port=${port}`], {
    stdio: ['ignore', 'ignore', 'inherit'], cwd: home, env: { PATH, DISPLAY, XAUTHORITY, HOME: home,
      DBUS_SESSION_BUS_ADDRESS: 'disabled:', GIO_USE_VFS: 'local', GSETTINGS_BACKEND: 'memory', NO_AT_BRIDGE: '1',
      XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home, XDG_DATA_HOME: home, TAURI_WEBVIEW_AUTOMATION: 'true',
      WEBKIT_DISABLE_COMPOSITING_MODE: '1', GDK_SCALE: String(scale), LANG: 'C.UTF-8' },
  });
  let session;
  t.after(async () => {
    try {
      if (session && proc.exitCode === null && !proc.signalCode) await command('DELETE', session);
    } finally {
      if (proc.pid && proc.exitCode === null && !proc.signalCode) {
        const exited = once(proc, 'exit');
        proc.kill();
        await exited;
      }
      await rm(home, { recursive: true, force: true });
    }
  });
  await once(proc, 'spawn');
  const deadline = performance.now() + 5000;
  while (true) {
    if (proc.exitCode !== null || performance.now() >= deadline) throw new Error('WebKitWebDriver did not become ready');
    try { if ((await command('GET', '/status')).ready) break; }
    catch (error) { if (error.cause?.code !== 'ECONNREFUSED') throw error; }
    await delay(50);
  }
  const started = performance.now();
  async function launch() {
    const { sessionId } = await command('POST', '/session', {
      capabilities: { alwaysMatch: { browserName: 'wry', 'webkitgtk:browserOptions': { binary } } },
    });
    assert.ok(sessionId);
    session = `/session/${sessionId}`;
  }
  await launch();
  const js = (fn, ...args) => command('POST', `${session}/execute/sync`, {
    script: `return (${fn})(s => document.querySelector(s), ...arguments);`, args,
  });
  async function waitFor(check) {
    const deadline = Date.now() + 30000;
    while (!await check()) {
      if (Date.now() >= deadline) {
        const status = await js($ => $('#login-message')?.textContent || $('#banner span')?.textContent
          || $('#panel .error')?.textContent || $('#panel [role=status]')?.textContent || document.title);
        assert.fail(`Timed out waiting for ${check} (${status})`);
      }
      await delay(50);
    }
  }
  const click = selector => js(($, selector) => {
    const button = $(selector);
    if (!button?.getClientRects().length || button.disabled) throw new Error(`Cannot click ${selector}`);
    button.click();
  }, selector);
  const activate = async (selector, key) => {
    const element = await command('POST', `${session}/element`, { using: 'css selector', value: selector });
    const [id] = Object.values(element);
    return command('POST', `${session}/element/${id}/${key ? 'value' : 'click'}`, key ? { text: key } : {});
  };
  const fill = (selector, value) => js(($, selector, value) => {
    const field = $(selector);
    if (!field?.getClientRects().length || field.disabled) throw new Error(`Cannot fill ${selector}`);
    field.value = value;
    field.dispatchEvent(new Event(field.matches('select') ? 'change' : 'input', { bubbles: true }));
  }, selector, value);
  const content = selector => js(($, selector) => $(selector).textContent.trim(), selector);
  const resize = (width, height) => command('POST', `${session}/window/rect`, { width, height });
  const screenshot = async () => Buffer.from(await command('GET', `${session}/screenshot`), 'base64');
  const navigation = async () => {
    await waitFor(() => js($ => !$('#desk').inert && !!$('#history [aria-current=true]')));
    assert.deepEqual(await js(() => [...document.querySelectorAll('#rail h2')].map(h => h.textContent)), ['Local Projects', 'Team Projects', 'Sessions']);
    assert.deepEqual(await js($ => [$('#projects-heading').hidden ? '#team-title' : '#projects-title', '#rail .project-entry[aria-current=true]', '#sessions-title', '#new-session',
      '#history [aria-current=true]', '#send'].filter(selector => {
        const element = $(selector);
        const rect = element?.getBoundingClientRect();
        return !rect?.width || rect.top < 0 || rect.bottom > innerHeight || rect.right > innerWidth ||
          !element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      })), [], 'Project, session and send controls must remain usable');
  };
  let sequence = 0;
  async function openTeam(selector) {
    await click(selector);
    if (await js($ => !!$('#panel[open] #join-new'))) {
      await click('#join-new');
      await fill('#project-name', `Working files ${++sequence}`);
      await click('#create-project');
      await pickFirstFolder('Choose a parent folder');
    }
    await waitFor(() => js($ => !$('#desk').inert && !!$('#team-projects [aria-current=true]')));
    await click('#shared-folder');
  }
  await waitFor(() => js($ => !!$('#welcome[open] #sign-in:enabled')));
  assert.ok(await js($ => !$('#address').value && !$('#key').value && !$('#remember').checked && $('#recover').hidden
    && $('#setup-theme').value === 'system'), 'A clean profile should start at an empty connection form');
  t.diagnostic?.(`WebDriver launch to enabled form: ${Math.round(performance.now() - started)} ms`);
  async function restart() {
    await command('DELETE', session);
    session = null;
    await waitFor(async () => (await command('GET', '/status')).ready);
    await launch();
    await waitFor(() => js($ => !!$('#welcome[open] #sign-in:enabled')));
  }
  return { js, waitFor, click, activate, opened, fill, content, navigation, openTeam, resize, screenshot, restart, profile: resolve(home, config.identifier) };
}
