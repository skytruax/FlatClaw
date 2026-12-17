import { answer, busy, chips, el, modelLabel, node, question, showFiles, showSession, showSpaces } from './view.js';
import { setupTasks } from './tasks.js';

const bridge = window.coworker;
const selected = new Map();
let session, space, spaces = [], folder = '', files = [];
let generation = 0, listing = 0, sending = false, uploading = false;

async function call(name, ...args) {
  const result = await bridge[name](...args);
  if (result.error) throw new Error(result.error);
  return result.value;
}

function notice(text) {
  el('banner').firstElementChild.textContent = text;
  el('banner').hidden = !text;
}

const popup = el('popup');
function ask(title, details, action) {
  popup.querySelector('h2').textContent = title;
  el('details').textContent = details;
  const cancel = node('button', 'outlined', action ? 'Cancel' : 'Close');
  cancel.onclick = () => popup.close('cancel');
  el('buttons').replaceChildren(cancel);
  if (action) {
    const ok = node('button', 'primary', action);
    ok.onclick = () => popup.close('ok');
    el('buttons').append(ok);
  }
  popup.returnValue = 'cancel';
  popup.showModal();
  return new Promise(resolve => popup.addEventListener('close', () => resolve(popup.returnValue === 'ok'), { once: true }));
}
popup.querySelector('button').onclick = () => popup.close('cancel');
el('banner').querySelector('button').onclick = () => notice('');

function resetChat() {
  selected.clear();
  el('thread').replaceChildren();
  el('attached').replaceChildren();
  el('prompt').value = '';
  el('empty').hidden = false;
  el('title').textContent = 'New chat';
  notice('');
}

function signOut(reason) {
  generation++;
  listing++;
  session = space = null;
  spaces = files = [];
  folder = '';
  uploading = sending = false;
  busy(false);
  popup.close('cancel');
  resetChat();
  for (const id of ['space', 'space-name', 'space-kind', 'folder', 'files', 'user', 'company', 'avatar', 'count', 'model', 'model-name', 'details']) {
    el(id).replaceChildren();
  }
  el('picker').value = el('key').value = el('address').value = '';
  el('folder').title = '';
  el('desk').hidden = true;
  el('welcome').hidden = false;
  el('recover').hidden = true;
  el('login-message').textContent = reason;
  el('address').focus();
}

bridge.onChange(data => {
  if (data.signedOut) return signOut(data.reason);
  if (!session) return;
  if (data.session) {
    session = data.session;
    showSession(session);
    notice(session.notice || 'Your company updated your models or connections.');
  } else if (data.notice) notice(data.notice);
});

async function login(restore) {
  el('sign-in').disabled = true;
  el('example').disabled = true;
  el('recover').hidden = true;
  el('login-message').textContent = 'Connecting...';
  try {
    const pending = restore ? call('resume') : call('connect', el('address').value, el('key').value);
    el('key').value = '';
    session = await pending;
    el('login-message').textContent = '';
    if (!session) return el('address').focus();
    generation++;
    showSession(session);
    notice([session.notice, !session.remembered && 'No secure keychain available. Your key is only kept until you quit.'].filter(Boolean).join(' '));
    await refresh();
    el('prompt').focus();
  } catch (e) {
    el('recover').hidden = !restore;
    el('login-message').textContent = e.message;
  } finally { el('sign-in').disabled = el('example').disabled = false; }
}
setupTasks(ask, resetChat);
el('connect').onsubmit = event => { event.preventDefault(); void login(false); };
el('retry').onclick = () => login(true);
el('forget').onclick = () => call('disconnect');
el('account').onclick = async () => {
  const storage = session.remembered ? 'Your key is protected by your system keychain.' : 'This key is in memory only.';
  if (await ask('Device connection', `${session.user}\n${session.address}\n\n${storage}\n\nDisconnecting clears this chat and forgets the key on this device. Your administrator can revoke the key in FlatClaw.`, 'Disconnect')) {
    await call('disconnect');
  }
};
el('connections').onclick = () => {
  const names = session.services.map(name => name.replace(/[-_]/g, ' ')).join('\n');
  ask('Company connections', names ? `${names}\n\nYou will be asked before each tool request. Review pending actions in FlatClaw at ${session.address}/me/approvals.`
    : 'No company connections are assigned. Your administrator can add connections in FlatClaw.');
};

function draw() {
  showFiles(folder, files, selected, choose, save);
  el('attached').replaceChildren(...chips([...selected.values()], choose));
}

function choose(file) {
  if (file.directory) return list(file.path);
  if (sending) return;
  if (selected.has(file.path)) selected.delete(file.path);
  else {
    const image = /\.(png|webp|jpe?g|gif)$/i.test(file.name);
    if (!image && !/\.(csv|txt|tsv|md|json)$/i.test(file.name)) return notice('This file can be stored here. To use it in chat, export it as CSV or plain text.');
    if (image && !session.models.find(m => m.id === el('model').value)?.images) return notice('Choose an image-capable model to attach pictures.');
    if (file.size > (image ? 4 * 1024 * 1024 : 256 * 1024)) return notice('Attach text up to 256 KB per file or images up to 4 MB in total.');
    if (selected.size === 5) return notice('Attach up to five files at once.');
    selected.set(file.path, file);
  }
  draw();
  el('prompt').focus();
}

async function save(file) {
  if (file.size > 50 * 1024 * 1024) return notice('This preview can save copies up to 50 MB. Download larger files in FlatClaw.');
  try { if (await call('save', space.id, file.path)) notice('Saved a copy on this device.'); }
  catch (e) { notice(e.message); }
}

async function list(path) {
  const ticket = ++listing;
  files = [];
  folder = path;
  draw();
  el('files').replaceChildren(node('p', 'hint', 'Loading files...'));
  try {
    const result = await call('files', space.id, path);
    if (ticket !== listing) return;
    files = result.sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name, undefined, { numeric: true }));
    draw();
  } catch (e) {
    if (ticket === listing) el('files').replaceChildren(node('p', 'hint', `${e.message} Refresh to retry.`));
  }
}

async function refresh() {
  const ticket = ++listing;
  try {
    const result = await call('spaces');
    if (ticket !== listing) return;
    spaces = result;
    const current = spaces.find(item => item.id === space?.id);
    if (space && !current) {
      await call('clear');
      resetChat();
      folder = '';
      notice('This workspace is no longer assigned.');
    }
    space = current || spaces.find(s => s.id !== 'personal') || spaces[0];
    showSpaces(spaces, space);
    if (space) await list(folder);
    else el('files').textContent = 'No workspaces assigned.';
  } catch (e) {
    if (ticket === listing) notice(`${e.message} Refresh to retry.`);
  }
}

async function startOver() {
  if ((el('thread').childElementCount || el('prompt').value || selected.size) &&
      !await ask('Clear this chat?', 'Messages and drafts are not saved. Your workspace files will stay where they are.', 'Clear chat')) return false;
  await call('clear');
  resetChat();
  draw();
  el('prompt').focus();
  return true;
}
el('new').onclick = startOver;
el('toggle').onclick = () => { el('sidebar').hidden = !el('sidebar').hidden; };
el('refresh').onclick = refresh;
el('up').onclick = () => list(folder.split('/').slice(0, -1).join('/'));
el('space').onchange = async () => {
  const next = spaces.find(s => s.id === el('space').value);
  if (await startOver()) {
    space = next;
    showSpaces(spaces, space);
    await list('');
  } else if (space) el('space').value = space.id;
};
el('model').onchange = modelLabel;
el('attach').onclick = () => {
  el('sidebar').hidden = false;
  notice('Select files on the left: TXT, CSV, TSV, JSON, MD or pictures on supported models. Use New chat to clear attached context.');
  el('files').querySelector('button')?.focus();
};

async function upload(batch) {
  if (!space || !batch.length || popup.open || uploading) return;
  const current = generation, target = space, path = folder;
  const shared = target.id !== 'personal' ? 'Everyone in this shared workspace can see these files.' : 'These files will go to your personal workspace.';
  const destination = [target.name, path].filter(Boolean).join(' / ');
  if (!await ask(`Upload to ${destination}?`, `${batch.map(f => f.name).join('\n')}\n\n${shared} Nothing is attached to chat automatically.`, 'Upload')) return;
  uploading = true;
  let added = 0;
  try {
    for (const file of batch) {
      if (file.size > 50 * 1024 * 1024) throw new Error('Choose files up to 50 MB each.');
      notice(`Uploading ${file.name}...`);
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (current !== generation) return;
      await call('upload', target.id, path ? `${path}/${file.name}` : file.name, bytes);
      added++;
    }
    notice(`Uploaded ${added} to ${destination}. Select files on the left to attach them.`);
  } catch (e) { notice(`Uploaded ${added} of ${batch.length}. ${e.message}`); }
  finally {
    if (current === generation) {
      uploading = false;
      if (target.id === space?.id && path === folder) await list(path);
    }
  }
}
el('drop').onclick = () => { if (space && !uploading) el('picker').click(); };
el('picker').onchange = event => { void upload([...event.target.files]); event.target.value = ''; };
window.ondragover = event => {
  event.preventDefault();
  if (!space || !event.dataTransfer.types.includes('Files')) return;
  el('sidebar').hidden = false;
  el('desk').classList.add('dragging');
};
window.ondragleave = event => { if (!event.relatedTarget) el('desk').classList.remove('dragging'); };
window.ondrop = event => {
  event.preventDefault();
  el('desk').classList.remove('dragging');
  void upload([...event.dataTransfer.files]);
};

function scroll() { el('messages').scrollTop = el('messages').scrollHeight; }
el('prompt').onkeydown = event => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  el('composer').requestSubmit();
};
el('composer').onsubmit = async event => {
  event.preventDefault();
  if (!session) return;
  if (sending) return call('stop');
  const text = el('prompt').value.trim();
  if (!text) return el('prompt').focus();
  const current = generation;
  const attachments = [...selected.values()];
  const input = { space: space?.id, model: el('model').value, text, paths: attachments.map(f => f.path) };
  if (!el('thread').childElementCount) el('title').textContent = text.split('\n')[0].slice(0, 80);
  sending = true;
  busy(true);
  selected.clear();
  el('prompt').value = '';
  draw();
  notice('');
  question(text, attachments);
  const pending = node('p', 'pending', 'Working on your request...');
  pending.setAttribute('role', 'status');
  el('thread').append(pending);
  scroll();
  try {
    const result = await call('send', input);
    if (current !== generation) return;
    pending.remove();
    answer(result, new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
    el('thread').lastElementChild.scrollIntoView({ block: 'nearest' });
  } catch (e) {
    if (current !== generation) return;
    pending.textContent = e.message;
    scroll();
  } finally {
    if (current === generation) {
      sending = false;
      busy(false);
      el('prompt').focus();
    }
  }
};

void login(true);
