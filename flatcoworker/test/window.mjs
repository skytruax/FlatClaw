import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { verifyCore } from '../verify-core.mjs';
import config from '../src-tauri/tauri.conf.json' with { type: 'json' };

// The only automation interface is WebKit's driver in a disposable local profile.
export async function openDesktop(t, { scale = 1 } = {}) {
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
  const { sessionId } = await command('POST', '/session', {
    capabilities: { alwaysMatch: { browserName: 'wry', 'webkitgtk:browserOptions': { binary } } },
  });
  assert.ok(sessionId);
  session = `/session/${sessionId}`;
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
    assert.deepEqual(await js(() => [...document.querySelectorAll('#rail h2')].map(h => h.textContent)), ['Projects', 'Sessions']);
    assert.deepEqual(await js($ => ['#projects-title', '#projects [aria-current=true]', '#sessions-title', '#new-session',
      '#history [aria-current=true]', '#send'].filter(selector => {
        const element = $(selector);
        const rect = element?.getBoundingClientRect();
        return !rect?.width || rect.top < 0 || rect.bottom > innerHeight || rect.right > innerWidth ||
          !element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      })), [], 'Project, session and send controls must remain usable');
  };
  await waitFor(() => js($ => !!$('#welcome[open] #sign-in:enabled')));
  t.diagnostic?.(`WebDriver launch to enabled form: ${Math.round(performance.now() - started)} ms`);
  return { js, waitFor, click, fill, content, navigation, resize, screenshot, profile: resolve(home, config.identifier) };
}
