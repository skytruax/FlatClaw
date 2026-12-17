import { answer, busy, chips, el, modelLabel, node, question, showFiles, showSession, showSpaces } from './view.js';

const bridge = window.coworker;
const selected = new Map();
let session, space, spaces = [], folder = '', files = [];
let generation = 0, listing = 0, sending = false, uploading = false, stopping = false;

async function call(name, ...args) {
  const result = await bridge[name](...args);
  if (result.error) throw Object.assign(new Error(result.error), { updateKey: result.updateKey });
  return result.value;
}

function notice(text, updateKey = false) {
  el('banner').firstElementChild.textContent = text;
  el('edit-key').hidden = !updateKey;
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
el('banner').querySelector('[data-icon="close"]').onclick = () => notice('');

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
  el('up').hidden = true;
  el('desk').className = 'blank';
  el('current-provider').textContent = 'Choose provider';
  el('empty-help').textContent = 'Start with a question, a draft or a few notes.';
  el('privacy').textContent = 'Your draft stays here until you connect and press Send.';
  el('other-providers').hidden = true;
  el('more-providers').setAttribute('aria-expanded', 'false');
  pick('flatclaw');
  el('login-message').textContent = reason;
}

bridge.onChange(data => {
  if (data.signedOut) {
    signOut(data.reason);
    if (data.reason && !el('welcome').open) el('welcome').showModal();
    return;
  }
  if (!session) return;
  if (data.session) {
    session = data.session;
    showSession(session);
    notice(session.notice || 'Your company updated your models or connections.');
  } else if (data.notice) notice(data.notice);
});

function pick(provider, updating = false) {
  const managed = provider === 'flatclaw', custom = provider === 'custom';
  el('provider').value = provider;
  const name = custom ? 'your provider' : el('provider').selectedOptions[0].text;
  el('provider-field').hidden = updating || provider === 'synthetic';
  el('recover').hidden = true;
  el('connect-title').textContent = updating ? 'Update API key' : `Connect to ${name}`;
  el('key').value = el('address').value = el('login-message').textContent = '';
  el('key').required = !custom;
  el('remember').checked = updating && session.remembered;
  el('address-field').hidden = el('address').disabled = updating || (!managed && !custom);
  el('address-label').textContent = managed ? 'FlatClaw Portal address' : 'API base URL';
  el('address').placeholder = managed ? 'https://flatclaw.example' : 'https://provider.example/v1';
  el('model-field').hidden = el('model-id').disabled = managed || updating;
  el('model-field').open = custom;
  el('model-id').value = provider === 'synthetic' ? 'syn:large:text' : provider === 'openai' ? 'gpt-4o-mini' : '';
  el('key-label').textContent = managed ? 'Device key' : custom ? 'API key (if required)' : `${name} API key`;
  el('key').placeholder = managed ? 'Paste your device key' : 'Paste your key here';
  el('sign-in').textContent = updating ? 'Update key' : managed ? 'Connect to FlatClaw' : 'Start chatting';
  el('provider-help').textContent = updating ? `Change the key for ${session.company}. Your draft and files stay here. Nothing will be resent automatically.`
    : managed ? 'Use the Portal address and device key from your administrator for shared workspaces and tools.'
    : `Your messages and attachments go directly to ${name} when you send. Your API plan applies.`;
}
function configure(provider = 'synthetic', updating = false) {
  pick(provider, updating);
  el('welcome').showModal();
  el(!updating && (provider === 'custom' || provider === 'flatclaw') ? 'address' : 'key').focus();
}
for (const button of document.querySelectorAll('[data-provider]')) button.onclick = () => configure(button.dataset.provider);
el('more-providers').onclick = () => {
  el('other-providers').hidden = !el('other-providers').hidden;
  el('more-providers').setAttribute('aria-expanded', String(!el('other-providers').hidden));
};
el('edit-key').onclick = () => configure(session.provider, true);
el('provider').onchange = () => {
  pick(el('provider').value);
  el('provider-field').hidden = false;
};
el('address').oninput = () => { el('key').value = ''; };
el('cancel').onclick = () => el('welcome').close();
el('welcome').oncancel = event => { if (el('sign-in').disabled) event.preventDefault(); };
el('welcome').onclose = () => { el('key').value = ''; };

async function login(restore) {
  const controls = ['sign-in', 'switch', 'cancel', 'provider', 'retry', 'forget'].map(el).concat([...el('providers').querySelectorAll('button')]);
  for (const control of controls) control.disabled = true;
  el('recover').hidden = true;
  el('login-message').textContent = 'Connecting...';
  const remember = restore || el('remember').checked;
  try {
    const updating = !restore && session?.direct;
    const pending = restore ? call('resume') : updating ? call('updateKey', el('key').value, remember) : call('connect', {
      provider: el('provider').value, address: el('address').value, model: el('model-id').value,
      key: el('key').value, remember,
    });
    el('key').value = '';
    session = await pending;
    el('login-message').textContent = '';
    if (!session) return el('prompt').focus();
    generation++;
    el('welcome').close();
    el('desk').className = session.direct ? 'direct' : '';
    el('sidebar').hidden = false;
    el('current-provider').textContent = session.direct ? session.company : 'Switch provider';
    el('empty-help').textContent = session.direct ? 'Write here, paste your notes or drop in a text file.' : 'Ask a question or choose files from your workspace.';
    el('privacy').textContent = session.direct ? `Messages and attachments go directly to ${session.company}.` : 'Only files you attach are sent to the model.';
    el('browse').textContent = session.direct ? 'browse to attach' : 'browse to upload';
    el('attach').title = session.direct ? 'Attach up to five text, CSV, TSV, JSON or Markdown files (256 KB each)' : 'Attach workspace files';
    el('picker').accept = session.direct ? '.txt,.csv,.tsv,.md,.json' : '';
    showSession(session);
    notice([session.notice, remember && !session.remembered && 'Could not save this key securely. It is only kept until you quit.'].filter(Boolean).join(' '));
    if (session.direct) draw();
    else await refresh();
    el('prompt').focus();
  } catch (e) {
    if (!el('welcome').open) configure('flatclaw');
    el('recover').hidden = !restore;
    el('login-message').textContent = `${e.message} You can choose another provider above.`;
  } finally { for (const control of controls) control.disabled = false; }
}
el('connect').onsubmit = event => { event.preventDefault(); void login(false); };
el('retry').onclick = () => login(true);
el('forget').onclick = () => call('disconnect');
el('switch').onclick = async () => {
  const previous = session?.provider;
  if (session) {
    if (!await ask('Switch provider?', 'This clears the chat, draft and attachments and forgets the current key. Nothing will be transferred.', 'Switch provider')) return;
    await call('disconnect');
  }
  configure(previous || 'flatclaw');
  el('provider-field').hidden = false;
};
el('account').onclick = async () => {
  const storage = session.remembered ? 'Your key is protected by your system keychain.' : 'This key is in memory only.';
  if (await ask('Connection', `${session.user}\n${session.address}\n\n${storage}\n\nDisconnecting clears this chat and forgets the key on this device.`, 'Disconnect')) {
    await call('disconnect');
  }
};
el('connections').onclick = () => {
  const names = session.services.map(name => name.replace(/[-_]/g, ' ')).join('\n');
  ask('Company connections', names ? `${names}\n\nYou will be asked before each tool request. Review pending actions in FlatClaw at ${session.address}/me/approvals.`
    : 'No company connections are assigned. Your administrator can add connections in FlatClaw.');
};

function draw() {
  if (!session?.direct) showFiles(folder, files, selected, choose, save);
  el('attached').replaceChildren(...chips([...selected.values()], choose));
}

function choose(file) {
  if (file.directory) return list(file.path);
  if (sending) return;
  if (selected.has(file.path)) selected.delete(file.path);
  else {
    if (session.direct && !/\.(csv|txt|tsv|md|json)$/i.test(file.name)) return notice('Attach a TXT, CSV, TSV, JSON or Markdown file, or paste the text into chat.');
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
      !await ask('Clear this chat?', 'Messages and drafts are not saved. Original files stay where they are.', 'Clear chat')) return false;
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
  if (session?.direct) return el('picker').click();
  el('sidebar').hidden = false;
  notice('Select files on the left: TXT, CSV, TSV, JSON, MD or pictures on supported models. Use New chat to clear attached context.');
  el('files').querySelector('button')?.focus();
};

async function upload(batch) {
  if (!session || !batch.length || popup.open || uploading || sending) return;
  if (session.direct) {
    for (const file of batch) {
      if (selected.has(file.name)) return notice('That file name is already attached. Remove it or rename the other file.');
      choose({ path: file.name, name: file.name, size: file.size, file });
    }
    return;
  }
  if (!space) return;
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
el('drop').onclick = () => { if ((session?.direct || space) && !uploading && !sending) el('picker').click(); };
el('picker').onchange = event => { void upload([...event.target.files]); event.target.value = ''; };
window.ondragover = event => {
  event.preventDefault();
  if (!(session?.direct || space) || !event.dataTransfer.types.includes('Files')) return;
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
  if (!session) {
    if (!el('switch').disabled) configure();
    return;
  }
  if (sending) { stopping = true; return call('stop'); }
  const text = el('prompt').value.trim();
  if (!text) return el('prompt').focus();
  const current = generation;
  const attachments = [...selected.values()];
  const input = { space: space?.id, model: el('model').value, text, paths: attachments.map(f => f.path) };
  if (!el('thread').childElementCount) el('title').textContent = text.split('\n')[0].slice(0, 80);
  sending = true;
  stopping = false;
  busy(true);
  selected.clear();
  el('prompt').value = '';
  draw();
  notice('');
  const submitted = question(text, attachments);
  const pending = node('p', 'pending', 'Working on your request...');
  pending.setAttribute('role', 'status');
  el('thread').append(pending);
  scroll();
  try {
    if (session.direct) {
      input.paths = [];
      input.local = await Promise.all(attachments.map(async ({ path, file }) => ({ path, bytes: new Uint8Array(await file.arrayBuffer()) })));
      if (current !== generation) return;
      if (stopping) throw new Error('Stopped.');
    }
    const result = await call('send', input);
    if (current !== generation) return;
    pending.remove();
    answer(result, new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
    el('thread').lastElementChild.scrollIntoView({ block: 'nearest' });
  } catch (e) {
    if (current !== generation) return;
    pending.remove();
    submitted.remove();
    el('empty').hidden = !!el('thread').childElementCount;
    if (!el('empty').hidden) el('title').textContent = 'New chat';
    notice(e.message, e.updateKey);
    el('prompt').value = text;
    for (const file of attachments) selected.set(file.path, file);
    draw();
    scroll();
  } finally {
    if (current === generation) {
      sending = false;
      busy(false);
      el('prompt').focus();
    }
  }
};

pick('synthetic');
void login(true);
