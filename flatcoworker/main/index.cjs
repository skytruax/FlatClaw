'use strict';

const { app, BrowserWindow, dialog, ipcMain, Menu, protocol, safeStorage, session } = require('electron');
const { readFile, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { Gateway, credentials, Message } = require('./gateway.cjs');
const { Direct, directCredentials } = require('./direct.cjs');
const { keychain } = require('./keychain.cjs');
const { Chat } = require('./chat.cjs');

const page = 'coworker://app/index.html';
const ui = path.join(__dirname, '../out/app');
const assets = new Map([
  ['index.html', 'text/html'], ['style.css', 'text/css'], ['ui.js', 'text/javascript'],
  ['mark.svg', 'image/svg+xml'], ['brand.svg', 'image/svg+xml'], ['inter.woff2', 'font/woff2'],
]);
protocol.registerSchemesAsPrivileged([{ scheme: 'coworker', privileges: { standard: true, secure: true } }]);
app.enableSandbox();

let win, store, api, chat;
let lastCheck = 0;
let connecting = false;
const readable = e => e instanceof Message ? e.message : 'FlatCoworker could not finish this request. Try again.';
function send(data) {
  if (win && !win.isDestroyed() && win.webContents.getURL() === page) win.webContents.send('coworker:change', data);
}

function disconnect(reason = '') {
  chat?.clear();
  api?.close();
  api = chat = null;
  try { store.clear(); }
  catch (e) { reason = readable(e); }
  send({ signedOut: true, reason });
}

async function refresh() {
  const client = api;
  if (!(client instanceof Gateway)) return;
  lastCheck = Date.now();
  try {
    if (await client.refresh() && client === api) send({ session: api.view() });
  } catch (e) {
    if (client === api) send({ notice: readable(e) });
  }
}

async function confirm(service, tool, args, signal) {
  const result = await dialog.showMessageBox(win, {
    type: 'question', title: 'FlatCoworker', message: `Send this request to ${service}?`,
    detail: `Company tool: ${tool}\n\n${JSON.stringify(args, null, 2)}\n\nOnly continue if you requested this action. Your company may also require approval.`,
    buttons: ['Cancel', 'Continue'], cancelId: 0, defaultId: 0, signal,
  });
  return result.response === 1;
}

async function connect(login, restore, remember = true, updateKey = false) {
  if ((api && !updateKey) || connecting) throw new Message('A connection is already active.');
  if (!login) return null;
  connecting = true;
  const client = login.provider ? new Direct(login) : new Gateway(login, (error, route) => {
    if (client !== api) return;
    if (error.status === 403 && route !== '/session' && error.code !== 'flatcode_off') void refresh();
    else disconnect(readable(error));
  });
  try {
    if (client instanceof Gateway) await client.refresh();
    client.remembered = restore;
    if (!restore) {
      store.clear();
      try { client.remembered = remember && store.save(login); }
      catch { client.remembered = false; } // Exposed to the user as a session-only sign-in.
    }
    lastCheck = Date.now();
    if (updateKey) {
      api.close();
      chat.api = client;
    }
    api = client;
    if (!updateKey) chat = new Chat(api, confirm, notice => send({ notice }));
    return api.view();
  } catch (e) {
    client.close();
    if (restore && (e.status === 401 || e.code === 'flatcode_off')) store.clear();
    throw e;
  } finally { connecting = false; }
}

async function save(space, file) {
  const client = api;
  const name = path.posix.basename(file).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  const choice = await dialog.showSaveDialog(win, { title: 'Save a copy', defaultPath: name });
  if (choice.canceled || client !== api) return false;
  const data = await client.download(space, file);
  if (client !== api) return false;
  try { await writeFile(choice.filePath, data, { mode: 0o600, flag: 'wx' }); }
  catch { throw new Message('Could not save the file. Choose a new name in a writable folder.'); }
  return true;
}

const actions = {
  resume: () => api ? api.view() : connect(store.load(), true),
  connect: login => connect(login.provider === 'flatclaw' ? credentials(login.address, login.key) : directCredentials(login), false, login.remember === true),
  updateKey: (key, remember) => {
    if (!(api instanceof Direct)) throw new Message('Choose a personal provider first.');
    // Reuse the original destination, never a URL supplied by the key correction dialog.
    return connect(directCredentials({ ...api.view(), key }), false, remember === true, true);
  },
  disconnect, save,
  spaces: () => api.spaces(),
  files: (space, folder) => api.files(space, folder),
  upload: (space, file, bytes) => api.upload(space, file, bytes),
  send: input => chat.send(input),
  stop: () => chat.stop(),
  clear: () => chat.clear(),
};

app.whenReady().then(async () => {
  store = keychain(path.join(app.getPath('userData'), 'device.bin'), safeStorage);
  const isolated = session.fromPartition('coworker', { cache: false });
  isolated.setPermissionRequestHandler((_, permission, callback) => callback(false));
  isolated.setPermissionCheckHandler(() => false);
  isolated.on('will-download', event => event.preventDefault());
  isolated.protocol.handle('coworker', async request => {
    const name = request.url.slice('coworker://app/'.length);
    if (!request.url.startsWith('coworker://app/') || !assets.has(name)) return new Response(null, { status: 404 });
    return new Response(await readFile(path.join(ui, name)), {
      headers: { 'content-type': assets.get(name), 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' },
    });
  });
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]));
  } else Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    title: 'FlatCoworker', width: 1200, height: 820, minWidth: 800, minHeight: 570,
    icon: path.join(ui, 'icon.png'), show: false,
    webPreferences: {
      session: isolated, preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
      webviewTag: false, devTools: false, spellcheck: false, navigateOnDragDrop: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.on('will-attach-webview', e => e.preventDefault());
  win.webContents.on('render-process-gone', () => app.quit());
  for (const [name, action] of Object.entries(actions)) {
    ipcMain.handle(`coworker:${name}`, async (event, ...args) => {
      const frame = event.senderFrame;
      if (event.sender !== win.webContents || frame !== win.webContents.mainFrame || frame?.url !== page) {
        return { error: 'Unrecognized window.' };
      }
      if (!api && !['resume', 'connect', 'disconnect'].includes(name)) return { error: 'Choose a provider first.' };
      if (api instanceof Direct && ['spaces', 'files', 'upload', 'save'].includes(name)) return { error: 'Shared files require FlatClaw.' };
      try { return { value: await action(...args) }; }
      catch (e) { return { error: readable(e), updateKey: e instanceof Message && e.code === 'provider_key' && api instanceof Direct }; }
    });
  }
  win.on('focus', () => { if (Date.now() - lastCheck >= 600_000) void refresh(); });
  setInterval(refresh, 300_000).unref();
  win.once('ready-to-show', () => win.show());
  await win.loadURL(page);
}).catch(() => {
  dialog.showErrorBox('FlatCoworker', 'Could not open FlatCoworker. Check your installation and try again.');
  app.quit();
});

app.on('window-all-closed', () => { api?.close(); app.quit(); });
