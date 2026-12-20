'use strict';

const { app, BrowserWindow, Menu } = require('electron');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');

// This process owns the relay until the separate desktop exits. The chooser
// and its in-memory partition are destroyed before launching that desktop.
app.enableSandbox();
app.setName('FlatCoworker Eval');
app.on('window-all-closed', () => {});

async function choose(home) {
  const { connectPortal } = await import('./launch.mjs');
  await app.whenReady();
  Menu.setApplicationMenu(null);
  const win = new BrowserWindow({
    width: 524, height: 680, useContentSize: true, show: false, backgroundColor: '#22314a',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false,
      spellcheck: false, partition: 'flatcoworker-setup', preload: join(__dirname, 'setup-preload.cjs') },
  });
  const web = win.webContents;
  const page = pathToFileURL(join(__dirname, 'setup.html')).href;
  const allowed = new Set([page, ...['setup.css', 'setup.js', '../../web/public/branding/wordmark-white.svg',
    '../../web/public/partners/kirk-tech-solutions-white.svg', '../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2']
    .map(file => new URL(file, page).href)]);
  web.session.webRequest.onBeforeRequest(({ url }, done) => done({ cancel: !allowed.has(url) }));
  web.session.setPermissionRequestHandler((_web, _permission, done) => done(false));
  web.session.setPermissionCheckHandler(() => false);
  web.setWindowOpenHandler(() => ({ action: 'deny' }));
  web.on('will-navigate', event => event.preventDefault());
  web.on('will-attach-webview', event => event.preventDefault());
  web.once('render-process-gone', () => win.destroy());
  let busy = false;
  let selected;
  const closed = new Promise(resolve => win.once('closed', () => resolve(selected)));
  web.ipc.handle('flatcoworker:choose', async (event, mode, address, token) => {
    if (busy || event.senderFrame !== web.mainFrame || event.senderFrame.url !== page) return false;
    busy = true;
    try {
      if (mode === 'providers') selected = { home: process.env.FLATCOWORKER_PROVIDER_HOME };
      else if (mode === 'gateway' && typeof address === 'string' && address.length <= 2048 &&
          typeof token === 'string' && token.length <= 128) {
        const gateway = await connectPortal(home, address, token);
        if (win.isDestroyed()) return gateway.close();
        selected = { home, gateway };
      } else return false;
      win.destroy();
      return true;
    } catch {
      // Never forward a server-controlled exception, URL, or token to Chromium.
      return false;
    } finally { busy = false; }
  });
  await win.loadURL(page);
  win.show();
  return closed;
}

module.exports = choose;
