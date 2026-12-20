'use strict';
const { app, nativeTheme } = require('electron');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const choose = require('./setup-window.cjs');

async function open() {
  const created = once(app, 'browser-window-created');
  const result = choose(process.cwd());
  const [, win] = await created;
  await once(win, 'show');
  const web = win.webContents;
  const prefs = web.getLastWebPreferences();
  assert(prefs.sandbox && prefs.contextIsolation && !prefs.nodeIntegration);
  assert(!web.session.isPersistent());
  return { win, result, run: script => web.executeJavaScript(script) };
}

async function verify() {
  const { start } = await import('../test/server.mjs');
  const cleanup = [];
  const fixture = await start({ after: fn => cleanup.push(fn) });
  nativeTheme.themeSource = 'dark';
  const first = await open();
  assert(await first.run(`typeof require === 'undefined' && typeof process === 'undefined' &&
    document.querySelector('#token').type === 'password' && [...document.images].every(i => i.naturalWidth) &&
    Object.keys(window.flatcoworker).sort().join() === 'connect,providers'`));
  const background = `getComputedStyle(document.querySelector('main')).backgroundColor`;
  assert.equal(await first.run(background), 'rgb(17, 26, 41)');
  assert.equal(await first.run(`document.querySelector('#token').value = 'for-the-first-address';
    document.querySelector('#address').dispatchEvent(new Event('input'));
    document.querySelector('#token').value`), '');
  const submit = `document.querySelector('#address').value = ${JSON.stringify(fixture.address)};
    document.querySelector('#token').value = ${JSON.stringify(fixture.key)};
    document.querySelector('form').requestSubmit();`;
  fixture.revoked = true;
  assert(await first.run(`new Promise(resolve => {
    const status = document.querySelector('[role=status]');
    const token = document.querySelector('#token');
    new MutationObserver(() => {
      if (!token.disabled) resolve(!token.value && status.textContent.startsWith('Check the Gateway'));
    }).observe(status, { childList: true });
    ${submit}
  })`));
  fixture.revoked = false;
  await first.run(submit);
  const { gateway } = await first.result;
  assert.deepEqual(fixture.requests, ['/session', '/session']);
  assert(!JSON.stringify(gateway.env).includes(fixture.key));
  assert(!(await readFile(gateway.env.KILO_CONFIG, 'utf8')).includes(fixture.key));
  gateway.close();
  nativeTheme.themeSource = 'light';
  const other = await open();
  assert.equal(await other.run(background), 'rgb(255, 255, 255)');
  await other.run(`document.querySelector('#providers').click()`);
  assert.deepEqual(await other.result, { home: process.env.FLATCOWORKER_PROVIDER_HOME });
  const cancel = await open();
  cancel.win.close();
  assert.equal(await cancel.result, undefined);
  assert.equal(fixture.requests.length, 2);
  for (const close of cleanup) close();
}

verify().then(() => { console.log('choices passed'); app.quit(); }, error => {
  console.error(error);
  app.exit(1);
});
