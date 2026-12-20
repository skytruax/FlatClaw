'use strict';

const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, protocol, safeStorage, session } = require('electron');
const { lstat, readFile, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { Gateway, credentials, Message } = require('./gateway.cjs');
const { Direct, directCredentials, modelId } = require('./direct.cjs');
const { keychain } = require('./keychain.cjs');
const { Chat } = require('./chat.cjs');
const { Library } = require('./library.cjs');
const { Folder } = require('./folder.cjs');
const { changes } = require('./changes.cjs');
const { randomUUID } = require('node:crypto');

const page = 'coworker://app/index.html';
const ui = path.join(__dirname, '../out/app');
const assets = new Map([
  ['index.html', 'text/html'], ['style.css', 'text/css'], ['ui.js', 'text/javascript'],
  ['mark.svg', 'image/svg+xml'], ['brand.svg', 'image/svg+xml'], ['partner.svg', 'image/svg+xml'],
  ['inter.woff2', 'font/woff2'],
  ['editor.css', 'text/css'], ['workbench.css', 'text/css'], ['appearance.css', 'text/css'],
]);
protocol.registerSchemesAsPrivileged([{ scheme: 'coworker', privileges: { standard: true, secure: true } }]);
app.enableSandbox();

let win, store, api, chat;
let library, folder, review, lastEdit;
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
  library?.close();
  library = folder = lastEdit = undefined;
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
    const history = login.provider ? new Library(app.getPath('userData'), login) : undefined;
    client.remembered = restore;
    if (!restore) {
      store.clear();
      try { client.remembered = remember && store.save(login); }
      catch { client.remembered = false; } // Exposed to the user as a session-only sign-in.
    }
    lastCheck = Date.now();
    if (updateKey) { api.close(); library?.close(); }
    lastEdit = undefined;
    if (client instanceof Gateway) folder = undefined;
    library = history;
    api = client;
    chat = new Chat(api, confirm, notice => send({ notice }));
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

function project() {
  if (!folder) throw new Message('Open a folder first.');
  return folder;
}

function approve(request, signal) {
  const id = randomUUID();
  return new Promise(resolve => {
    const abort = () => finish(false);
    function finish(allowed) {
      signal.removeEventListener('abort', abort);
      clearTimeout(timer);
      review = undefined;
      send({ reviewed: id });
      resolve(allowed);
    }
    const timer = setTimeout(abort, 180000);
    review = { id, finish };
    signal.addEventListener('abort', abort, { once: true });
    send({ review: { ...request, id } });
  });
}

async function submit(input) {
  const client = api;
  const activity = [];
  const result = await chat.send(input, {
    folder, approve,
    checkpoint(file, text, version) {
      if (client !== api) return;
      lastEdit = { file, text, version };
      send({ undoFile: file });
    },
    progress(step) { activity.push(step); if (client === api) send({ step }); },
    delta(chunk) { if (client === api) send({ chunk }); },
  });
  if (client !== api) throw new Message('Connection changed.');
  if (!library) return { text: result };
  try {
    library.record(input, result, folder, activity);
    return { text: result, index: library.current.turns.length - 1 };
  } catch (error) {
    // A reply can succeed even if history is full or the disk is unavailable.
    send({ notice: readable(error) });
    return { text: result };
  }
}

async function projectInfo(current) {
  if (!current) return null;
  try {
    const meta = await lstat(path.join(current.root, '.git'));
    return { name: current.name, git: meta.isDirectory() };
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Message('Could not inspect the selected folder.');
    return { name: current.name, git: false };
  }
}

const local = {
  async pickFolder() {
    const previous = api;
    const chosen = await dialog.showOpenDialog(win, { title: 'Choose a project folder', properties: ['openDirectory'] });
    if (chosen.canceled || previous !== api || chat?.active || connecting) return null;
    const next = new Folder(chosen.filePaths[0]);
    const info = await projectInfo(next);
    if (previous !== api || chat?.active || connecting) return null;
    lastEdit = undefined;
    library?.select(null);
    chat?.clear();
    folder = next;
    return info;
  },
  releaseFolder() { folder = lastEdit = undefined; chat?.clear(); library?.select(null); },
  browse: dir => project().list(dir),
  readFile: file => project().read(file),
  saveFile: (file, text, version) => project().write(file, text, version),
  findFiles: query => project().search(query),
  changes: file => changes(project(), file),
};

const personal = {
  ...local,
  library: query => library.state(query),
  savedReplies: () => library.saved(),
  async undoEdit() {
    const edit = lastEdit;
    if (!edit) throw new Message('No edit to undo in this project.');
    await project().write(edit.file, edit.text, edit.version);
    if (lastEdit === edit) lastEdit = undefined;
  },
  async models() {
    const client = api;
    await client.models();
    return client.view().models;
  },
  favorite: id => library.favorite(modelId(id)),
  model: id => { api.setModel(id); return api.view(); },
  async openSession(id) {
    const turns = library.select(id);
    chat.resume(turns);
    let unavailable = false;
    folder = lastEdit = undefined;
    if (library.folder) {
      try {
        const next = new Folder(library.folder);
        if (next.root === library.folder) folder = next;
        else unavailable = true;
      } catch { unavailable = true; }
    }
    if (library.current?.model) api.setModel(library.current.model);
    if (unavailable) library.select(null);
    return { turns, session: api.view(), folder: await projectInfo(folder), unavailable };
  },
  sessionAction(id, action, value) {
    const current = library.current?.id === id;
    const branch = library.change(id, action, value);
    if (action === 'delete' && current) { chat.clear(); lastEdit = undefined; }
    return branch;
  },
  async exportSession(id) {
    const original = library;
    const text = original.markdown(id);
    const target = await dialog.showSaveDialog(win, { defaultPath: 'Conversation.md', title: 'Export a plain-text copy' });
    if (target.canceled || library !== original) return false;
    try { await writeFile(target.filePath, text, { mode: 0o600, flag: 'wx' }); }
    catch { throw new Message('Choose an unused file name in a writable folder.'); }
    return true;
  },
  decide(id, allowed) { if (review && id === review.id) review.finish(allowed === true); },
};

const themes = new Set(['system', 'light', 'dark']);
const themeFile = () => path.join(app.getPath('userData'), 'appearance.txt');

const actions = {
  ...personal,
  async appearance(value) {
    if (value === undefined) return nativeTheme.themeSource;
    if (!themes.has(value)) throw new Message('Choose System, Light or Dark.');
    await writeFile(themeFile(), value, { mode: 0o600 });
    nativeTheme.themeSource = value;
    return value;
  },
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
  send: submit,
  stop: () => chat.stop(),
  clear: () => { lastEdit = undefined; library?.select(null); chat.clear(); },
};

app.whenReady().then(async () => {
  // Load before the first paint. The native setting also drives CSS and OS dialogs.
  try {
    const saved = (await readFile(themeFile(), 'utf8')).trim();
    if (themes.has(saved)) nativeTheme.themeSource = saved;
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('Cannot restore appearance:', error.code);
  }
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
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#111a29' : '#ffffff',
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
  win.webContents.on('will-prevent-unload', event => {
    const answer = dialog.showMessageBoxSync(win, { type: 'warning', buttons: ['Keep editing', 'Discard edits'],
      cancelId: 0, defaultId: 0, message: 'Close without saving your document?' });
    if (answer === 1) event.preventDefault();
  });
  for (const [name, action] of Object.entries(actions)) {
    ipcMain.handle(`coworker:${name}`, async (event, ...args) => {
      const frame = event.senderFrame;
      if (event.sender !== win.webContents || frame !== win.webContents.mainFrame || frame?.url !== page) {
        return { error: 'Unrecognized window.' };
      }
      if (!api && !Object.hasOwn(local, name) && !['resume', 'connect', 'disconnect', 'appearance'].includes(name)) return { error: 'Choose a provider first.' };
      if (api instanceof Gateway && Object.hasOwn(personal, name)) return { error: 'This action is only available in personal sessions.' };
      if (chat?.active && !['decide', 'stop', 'disconnect', 'readFile', 'browse', 'findFiles', 'library', 'appearance'].includes(name)) {
        return { error: 'Wait for the current reply or stop it first.' };
      }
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
