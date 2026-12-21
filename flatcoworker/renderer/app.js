import { answer, busy, chips, connectionInfo, el, node, question, showFiles, showSession, showSpaces } from './view.js';
import { workbench } from './workbench.js';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

const selected = new Map();
let session, space, spaces = [], folder = '', files = [];
let generation = 0, listing = 0, sending = false, uploading = false, stopping = false;
let streaming, active;

async function call(action, ...args) {
  try {
    if (action === 'upload') {
      const [space, path, bytes] = args;
      return await invoke('upload', bytes, { headers: { 'x-space': space, 'x-connection': session.connection, 'x-file': encodeURIComponent(path) } });
    }
    return await invoke('workspace', { action, args, connection: session?.connection ?? null });
  } catch (error) {
    if (error === 'provider_key') throw Object.assign(new Error('Check your provider API key and model access.'), { updateKey: true });
    throw new Error(String(error));
  }
}

function notice(text, updateKey = false) {
  el('banner').firstElementChild.textContent = text;
  el('edit-key').hidden = !updateKey;
  el('banner').hidden = !text;
}

const theme = el('theme');
async function appearance(value) {
  theme.disabled = el('setup-theme').disabled = true;
  try {
    theme.value = await call('appearance', value);
    document.getElementById('dark-theme').media = {system:'(prefers-color-scheme: dark)',light:'not all',dark:'all'}[theme.value];
    el('theme-label').textContent = theme.selectedOptions[0].textContent;
  } catch (error) {
    theme.value = el('theme-label').textContent.toLowerCase();
    notice(`Could not update appearance. ${error.message}`);
  } finally {
    el('setup-theme').value = theme.value;
    theme.disabled = el('setup-theme').disabled = false;
  }
}
theme.onchange = () => appearance(theme.value);
el('setup-theme').onchange = () => appearance(el('setup-theme').value);
void appearance();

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
  el('undo-edit').hidden = true;
  el('attached').replaceChildren();
  el('prompt').value = '';
  el('prompt').replaceWith(el('prompt'));
  el('empty').hidden = false;
  el('title').textContent = 'New chat';
  notice('');
}

const desk = workbench({
  call, ask, notice, reset: resetChat,
  connection: () => session,
  update: value => { session = value; },
  key: () => configure(session.provider, true),
  locked: () => sending || uploading,
  snapshot: () => ({ text: el('prompt').value, files: [...selected.values()] }),
  restore(draft) {
    el('prompt').value = draft?.text || '';
    for (const file of draft?.files || []) selected.set(file.path, file);
    draw();
  },
  activateSpace(next) {
    space = next;
    showSpaces(spaces, space);
    void list('');
  },
  attach({ name, text }) {
    if (session && !session.direct) return;
    if (selected.has(name)) return notice('Remove the earlier attachment before replacing it.');
    const file = new File([text], name, { type: 'text/plain' });
    choose({ file, name, path: name, size: file.size });
  },
});

function signOut(reason) {
  streaming = null;
  generation++;
  listing++;
  session = space = null;
  spaces = files = [];
  folder = '';
  uploading = sending = false;
  busy(false);
  popup.close('cancel');
  resetChat();
  desk.stop();
  for (const id of ['space', 'space-name', 'space-kind', 'file-access', 'folder', 'files', 'user', 'company', 'avatar', 'count', 'details']) {
    el(id).replaceChildren();
  }
  el('picker').disabled = false;
  el('picker').value = el('key').value = el('address').value = '';
  el('prompt').readOnly = false;
  el('folder').title = '';
  el('up').hidden = true;
  el('desk').className = 'blank';
  el('current-provider').textContent = 'Choose provider';
  el('empty-help').textContent = 'Start with a question, a draft or a few notes.';
  el('privacy').textContent = 'Your draft stays here until you connect and press Send.';
  pick('flatclaw');
  el('login-message').textContent = reason;
}

const listening = listen('coworker:change', ({payload: data}) => {
  if (data.closeRequested) {
    if (!desk.dirty) void call('quit');
    else if (!popup.open) void ask('Close without saving?', 'Your unsaved document edits will be lost.', 'Discard edits').then(ok => { if (ok) return call('quit'); });
    return;
  }
  if (data.signedOut) {
    signOut(data.reason);
    if (data.reason && !el('welcome').open) el('welcome').showModal();
    return;
  }
  if (data.credentialWarning) {
    if (!el('welcome').open) configure();
    const message = el('login-message');
    message.textContent = [message.textContent, data.credentialWarning].filter(Boolean).join(' ');
    return;
  }
  if (!session) return;
  if (data.removedSpaces && !session.direct) {
    if (data.connection !== session.connection) return;
    const removed = data.removedSpaces;
    spaces = spaces.filter(item => !removed.includes(item.id));
    desk.removeSpaces(removed);
    if (removed.includes(space?.id)) {
      active?.abort();
      streaming = null;
      listing++;
      popup.close('cancel');
      el('details').replaceChildren();
      space = null;
      files = [];
      folder = '';
      el('files').replaceChildren();
      el('folder').title = '';
      el('folder').textContent = 'Workspace files';
      el('up').hidden = true;
      notice('This workspace is no longer assigned. Choose another project.');
    }
    showSpaces(spaces, space);
    return;
  }
  if (session.direct || data.reviewed || (sending && space && (data.review || data.step))) desk.event(data);
  if (data.chunk && streaming) {
    const messages = el('messages');
    const follow = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 80;
    if (streaming.classList.contains('pending')) {
      streaming.className = 'stream';
      streaming.textContent = '';
    }
    streaming.append(document.createTextNode(data.chunk));
    if (follow) scroll();
  }
  if (data.session) {
    if (session.direct || data.session.connection !== session.connection || data.session.space !== space?.id) return;
    if (el('panel').classList.contains('model-panel')) el('panel').close();
    desk.applyPolicy(data.session);
  } else if (data.notice) notice(data.notice);
});

let connection = 'flatclaw';
function pick(provider, updating = false) {
  connection = provider;
  const managed = provider === 'flatclaw', custom = provider === 'custom';
  el('gateway-route').setAttribute('aria-pressed', String(managed));
  el('personal-route').setAttribute('aria-pressed', String(!managed));
  el('routes').hidden = el('offline').hidden = updating;
  if (!managed) el('provider').value = provider;
  const name = managed ? 'FlatClaw' : custom ? 'your provider' : el('provider').selectedOptions[0].text;
  el('provider-field').hidden = managed || updating;
  el('recover').hidden = true;
  el('connect-title').textContent = updating ? 'Update API key' : `Connect to ${name}`;
  el('key').value = el('address').value = el('login-message').textContent = '';
  el('key').replaceWith(el('key'));
  el('key').required = !custom;
  el('remember').checked = updating && session.remembered;
  el('address-field').hidden = el('address').disabled = updating || (!managed && !custom);
  el('address-label').textContent = managed ? 'Gateway address' : 'API base URL';
  el('address').placeholder = managed ? 'https://flatclaw.example' : 'https://provider.example/v1';
  el('model-field').hidden = el('model-id').disabled = managed || updating;
  el('model-field').open = custom;
  el('model-id').value = provider === 'synthetic' ? 'syn:large:text' : provider === 'openai' ? 'gpt-4o-mini' : '';
  el('key-label').textContent = managed ? 'Device token' : custom ? 'API key (if required)' : `${name} API key`;
  el('key').placeholder = managed ? 'Paste your device token' : 'Paste your key here';
  el('sign-in').textContent = updating ? 'Update key' : managed ? 'Connect to Gateway' : 'Start chatting';
  el('provider-help').textContent = updating ? `Change the key for ${session.company}. Updating clears drafts and attachments. A different key opens a separate history. Nothing is resent automatically.`
    : managed ? 'First time? In Portal, open FlatCrates to connect your accounts and choose New key for this device. Enter your Portal address and device token here. Already connected? Your teams and tools follow you.'
    : `Your messages and attachments go directly to ${name} when you send. Your API plan applies.`;
}
function configure(provider = 'flatclaw', updating = false) {
  pick(provider, updating);
  if (!el('welcome').open) el('welcome').showModal();
  el(!updating && (provider === 'custom' || provider === 'flatclaw') ? 'address' : 'key').focus();
}
for (const button of document.querySelectorAll('[data-provider]')) button.onclick = () => configure(button.dataset.provider);
el('gateway-route').onclick = () => { if (connection !== 'flatclaw') configure('flatclaw'); };
el('personal-route').onclick = () => { if (connection === 'flatclaw') configure(el('provider').value); };
el('edit-key').onclick = () => configure(session.provider, true);
el('provider').onchange = () => pick(el('provider').value);
el('address').oninput = () => { el('key').value = ''; };
el('cancel').onclick = el('offline').onclick = () => el('welcome').close();
el('welcome').oncancel = event => { if (el('sign-in').disabled) event.preventDefault(); };
el('welcome').onclose = () => { el('key').value = el('address').value = ''; };

async function login(restore) {
  const started = generation;
  const controls = ['sign-in', 'switch', 'cancel', 'provider', 'retry', 'forget', 'offline', 'personal-route', 'gateway-route'].map(el).concat([...el('providers').querySelectorAll('button')]);
  for (const control of controls) control.disabled = true;
  el('recover').hidden = true;
  el('login-message').textContent = 'Connecting...';
  const remember = restore || el('remember').checked;
  try {
    const updating = !restore && session?.direct;
    const managed = !restore && !updating && connection === 'flatclaw';
    if (managed && (desk.dirty || desk.hasDrafts || selected.size || el('prompt').value) &&
        !await ask('Leave the local workspace?', 'Connecting to a managed account will close local files and clear unsent attachments, drafts and unsaved changes. No files will be transferred.', 'Connect and clear')) {
      el('login-message').textContent = '';
      return;
    }
    const pending = restore ? call('resume') : updating ? call('updateKey', el('key').value, remember) : call('connect', {
      provider: connection, address: el('address').value, model: el('model-id').value,
      key: el('key').value, remember,
    });
    el('key').value = '';
    session = await pending;
    el('login-message').textContent = '';
    if (!session) return configure();
    generation++;
    el('welcome').close();
    el('desk').className = session.direct ? 'direct' : '';
    desk.showSidebar(true);
    el('current-provider').textContent = session.direct ? session.company : 'Switch provider';
    el('empty-help').textContent = session.direct ? 'Write here, paste your notes or drop in a text file.' : 'Ask a question or choose files from your workspace.';
    el('browse').textContent = session.direct ? 'browse to attach' : 'drop files here';
    el('attach').title = session.direct
      ? 'Attach text files (256 KB each), PDFs (16 MiB total, text only) or images (4 MB total) for supported models'
      : 'Attach workspace files';
    el('picker').accept = '';
    notice([session.notice, remember && !session.remembered && 'Could not save this key securely. It is only kept until you quit.'].filter(Boolean).join(' '));
    if (session.direct) {
      if (updating) resetChat();
      await desk.start(session, updating);
      draw();
    } else {
      resetChat();
      desk.stop();
      showSpaces([], null);
      session.models = [];
      session.services = [];
      session.model = null;
      showSession(session);
      notice([session.notice, remember && !session.remembered && 'Your token will only be kept until you quit.'].filter(Boolean).join(' '));
      el('privacy').textContent = 'Uploads go to the workspace. Attach files to share them with the model.';
      await refresh();
    }
    el('prompt').focus();
  } catch (e) {
    // A revoked login already reset the view and may have reported a keychain warning.
    if (started !== generation && !session) return;
    if (!el('welcome').open) configure('flatclaw');
    el('recover').hidden = !restore;
    el('login-message').textContent = e.message;
  } finally { for (const control of controls) control.disabled = false; }
}
el('connect').onsubmit = event => { event.preventDefault(); void login(false); };
el('retry').onclick = () => login(true);
el('forget').onclick = () => call('disconnect');
el('switch').onclick = async () => {
  if (session) {
    if (!await ask('Switch provider?', `${desk.dirty ? 'Unsaved editor changes will be lost. ' : ''}This forgets the current key and clears all in-memory sessions, drafts and attachments. Encrypted personal sessions remain on this device. Nothing is transferred.`, 'Switch provider')) return;
    await call('disconnect');
  }
  if (!el('welcome').open) configure();
};
el('account').onclick = async () => {
  const storage = session.remembered ? 'Your key is protected by your system keychain.' : 'This key is in memory only.';
  const edits = desk.dirty ? 'Unsaved local edits will be lost. ' : '';
  if (await ask('Connection', `${session.user}\n${session.address}\n\n${storage}\n\n${edits}Disconnecting clears all workspace sessions and drafts and forgets the key on this device.`, 'Disconnect')) {
    await call('disconnect');
  }
};
el('connections').onclick = async () => {
  if (!session || session.direct || sending || desk.navigating) return;
  // Only use the origin validated by the native Gateway client. Keep Portal in
  // the user's browser; the desktop never opens a provider login or passes a key.
  const setup = new URL('/me/flatcrates', session.address).href;
  const closed = ask(space ? `Connections for ${space.name}` : 'Company connections',
    `${connectionInfo(session)}\n\nIf a service is missing or needs authorization, connect it in Portal, then refresh your projects here. You do not need a new device key.\n\n${setup}\n\nReview pending actions at ${session.address}/me/approvals.`);
  const copy = node('button', 'primary', 'Copy setup link');
  copy.id = 'copy-setup';
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(setup);
      copy.textContent = 'Copied';
    } catch {
      copy.textContent = 'Select the link above to copy';
    }
  };
  el('buttons').append(copy);
  await closed;
  copy.remove();
  if (!popup.open) el('details').replaceChildren();
};

function draw() {
  if (session && !session.direct) showFiles(folder, files, selected, choose, save);
  el('attached').replaceChildren(...chips([...selected.values()], choose));
}

const pdf = file => /\.pdf$/i.test(file.name);

function choose(file) {
  if (session && !session.direct && (!space || file.space !== space.id || file.connection !== session.connection)) return;
  if (file.directory) return list(file.path);
  if (sending) return;
  if (selected.has(file.path)) selected.delete(file.path);
  else {
    const image = /\.(png|webp|jpe?g|gif)$/i.test(file.name);
    if (session && !session.direct && !image && !pdf(file) && !/\.(csv|txt|tsv|md|json)$/i.test(file.name)) return notice('This file can be stored here. To attach it, export it as CSV or plain text.');
    if (session && image && !session.models.find(m => m.id === session.model)?.images) return notice('Choose an image-capable model to attach pictures.');
    if (pdf(file)) {
      const size = [...selected.values()].filter(pdf).reduce((sum, item) => sum + item.size, file.size);
      if (size > 16 * 1024 * 1024) return notice('Attach up to 16 MiB of PDFs in total. Only extracted text goes to the model.');
    } else if (file.size > (image ? 4 * 1024 * 1024 : 256 * 1024)) return notice('Attach text up to 256 KB per file or images up to 4 MB in total.');
    if (selected.size === 5) return notice('Attach up to five files at once.');
    selected.set(file.path, file);
  }
  draw();
  desk.renderSessions();
  el('prompt').focus();
}

async function save(file) {
  if (!space || file.space !== space.id || file.connection !== session.connection || sending || desk.navigating) return;
  if (file.size > 50 * 1024 * 1024) return notice('This preview can save copies up to 50 MB. Download larger files in FlatClaw.');
  try { if (await call('save', space.id, file.path)) notice('Saved a copy on this device.'); }
  catch (e) { notice(e.message); }
}

async function list(path) {
  if (!space) return;
  const target = space.id;
  const ticket = ++listing;
  files = [];
  folder = path;
  draw();
  el('files').replaceChildren(node('p', 'hint', 'Loading files...'));
  try {
    const result = await call('files', target, path);
    if (ticket !== listing || target !== space?.id) return;
    files = result.map(file => ({ ...file, space: target, connection: session.connection }))
      .sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name, undefined, { numeric: true }));
    draw();
  } catch (e) {
    if (ticket === listing && target === space?.id) el('files').replaceChildren(node('p', 'hint', `${e.message} Refresh to retry.`));
  }
}

function refresh() {
  if (!session || session.direct) return;
  return desk.navigate(refreshSpaces);
}

async function refreshSpaces() {
  const current = generation, previous = space;
  listing++;
  try {
    const result = await call('spaces');
    if (current !== generation) return;
    const names = new Map();
    spaces = result.map(item => {
      const count = (names.get(item.name) || 0) + 1;
      names.set(item.name, count);
      return count > 1 ? { ...item, name: `${item.name} (${count})` } : item;
    });
    if (space && !spaces.some(item => item.id === space.id)) {
      desk.removeSpaces([space.id]);
      space = null;
      files = [];
      folder = '';
      notice('This workspace is no longer assigned. Choose another project.');
    }
    // Never load a team's files or policy simply because it was listed first.
    const active = spaces.find(item => item.id === space?.id)
      || (previous?.kind === 'flatcrate' ? null : spaces.find(s => s.id === 'personal'));
    await desk.spaces(spaces, active);
    if (current !== generation) return;
    if (active && active.id === previous?.id && space?.id === active.id) {
      space = active;
      void list(folder);
    }
    showSpaces(spaces, space);
    if (!space) el('files').textContent = spaces.length ? 'Choose an assigned project.' : 'No workspaces assigned.';
  } catch (e) {
    if (current === generation) notice(`${e.message} Refresh to retry.`);
  }
}

el('new').onclick = () => desk.newSession().catch(e => notice(e.message));
el('toggle').onclick = () => desk.showSidebar(el('sidebar').hidden);
el('refresh').onclick = () => refresh();
el('up').onclick = () => list(folder.split('/').slice(0, -1).join('/'));
el('space').onchange = async () => {
  const target = el('space').value;
  el('space').value = space?.id ?? '';
  try { await desk.switchProject(target); }
  catch (error) { notice(error.message); }
};
el('attach').onclick = () => {
  if (!session || session.direct) return el('picker').click();
  desk.showSidebar(true);
  notice('Select workspace files on the left: TXT, CSV, TSV, JSON, MD, PDFs (16 MiB total, text only) or pictures on supported models.');
  el('files').querySelector('button')?.focus();
};

const canUpload = () => space && space.id === session?.space && space.files !== 'read';

async function upload(batch) {
  if (!batch.length || popup.open || uploading || sending || desk.navigating) return;
  if (!session || session.direct) {
    for (const file of batch) {
      if (selected.has(file.name)) return notice('That file name is already attached. Remove it or rename the other file.');
      choose({ path: file.name, name: file.name, size: file.size, file });
    }
    return;
  }
  if (!canUpload()) return;
  const current = generation, target = space, path = folder;
  const shared = target.id !== 'personal' ? 'Everyone in this shared workspace can see these files.' : 'These files will go to your personal workspace.';
  const destination = [target.kind === 'flatcrate' ? `FlatCrate: ${target.name}` : target.name, path].filter(Boolean).join(' / ');
  if (!await ask(`Upload to ${destination}?`, `${batch.map(f => f.name).join('\n')}\n\n${shared} Nothing is attached to chat automatically.`, 'Upload')) return;
  if (current !== generation || target.id !== space?.id || !canUpload() || desk.navigating) return;
  uploading = true;
  let added = 0;
  try {
    for (const file of batch) {
      if (file.size > 50 * 1024 * 1024) throw new Error('Choose files up to 50 MB each.');
      notice(`Uploading ${file.name}...`);
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (current !== generation || target.id !== space?.id || !canUpload()) return;
      await call('upload', target.id, path ? `${path}/${file.name}` : file.name, bytes);
      added++;
    }
    if (current === generation && target.id === space?.id) notice(`Uploaded ${added} to ${destination}. Nothing was attached to chat.`);
  } catch (e) {
    if (current === generation && target.id === space?.id) notice(`Uploaded ${added} of ${batch.length}. ${e.message}`);
  }
  finally {
    if (current === generation) {
      uploading = false;
      if (target.id === space?.id && path === folder) await list(path);
    }
  }
}
el('drop').onclick = () => { if (canUpload() && !uploading && !sending && !desk.navigating) el('picker').click(); };
el('picker').onchange = event => { void upload([...event.target.files]); event.target.value = ''; };
window.ondragover = event => {
  event.preventDefault();
  if (session && !session.direct && (!canUpload() || event.target?.closest?.('#editor'))) {
    el('desk').classList.remove('dragging');
    event.dataTransfer.dropEffect = 'none';
    return;
  }
  if (!event.dataTransfer.types.includes('Files') || uploading || sending || desk.navigating) return;
  desk.showSidebar(true);
  el('desk').classList.add('dragging');
};
window.ondragleave = event => { if (!event.relatedTarget) el('desk').classList.remove('dragging'); };
window.ondrop = event => {
  event.preventDefault();
  el('desk').classList.remove('dragging');
  if (session && !session.direct && event.target?.closest?.('#editor')) return;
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
  if (desk.navigating || uploading) return;
  if (desk.unavailable) return notice('Reopen the original folder before sending.');
  if (!session) {
    if (!el('switch').disabled) configure();
    return;
  }
  if (sending) { stopping = true; active?.abort(); return call('stop'); }
  if (!session.direct && (!space || space.id !== session.space)) return notice('Choose an assigned project first.');
  if (!session.model) return el('choose-model').click();
  const text = el('prompt').value.trim();
  if (!text) return el('prompt').focus();
  const current = generation;
  const attachments = [...selected.values()];
  if (!session.direct && attachments.some(file => file.space !== space.id || file.connection !== session.connection)) {
    return notice('Choose files from this project only.');
  }
  const input = { space: space?.id, sessionId: desk.sessionId, model: session.model, text, paths: attachments.map(f => f.path) };
  if (!session.direct) {
    input.source = session.models.find(m => m.id === session.model)?.source;
    input.reasoningEffort = desk.reasoningEffort;
  }
  if (!el('thread').childElementCount) el('title').textContent = text.split('\n')[0].slice(0, 80);
  sending = true;
  const controller = active = new AbortController();
  let turn;
  stopping = false;
  busy(true);
  selected.clear();
  el('prompt').value = '';
  draw();
  notice('');
  const submitted = question(text, attachments);
  const pending = node('p', 'pending', 'Working on your request...');
  streaming = pending;
  pending.setAttribute('role', 'status');
  el('thread').append(pending);
  scroll();
  try {
    if (session.direct) {
      input.mode = el('mode').value;
      input.stream = desk.stream;
      input.paths = [];
      // Native extraction counts the resulting PDF text (not the source bytes) against this limit.
      if (attachments.reduce((sum, entry) => sum + (pdf(entry) ? 0 : entry.file.size), 0) > 4 * 1024 * 1024) throw new Error('Attach up to 4 MB of images and text in total.');
      input.local = await Promise.all(attachments.map(async ({ path, file }) => {
        const reader = new FileReader();
        const encoded = new Promise((resolve, reject) => {
          reader.onload = () => resolve(reader.result.split(',')[1]);
          reader.onerror = () => reject(new Error('Could not read the selected attachment.'));
        });
        reader.readAsDataURL(file);
        return { path, bytes: await encoded };
      }));
      if (current !== generation) return;
      if (stopping) throw new Error('Stopped.');
    }
    const core = await import('./engine.js');
    controller.signal.throwIfAborted();
    if (current !== generation || input.space !== space?.id) return;
    turn = await call('begin', input);
    const result = await core.run(turn, call, controller.signal);
    turn = null;
    if (current !== generation || input.space !== space?.id) return;
    pending.remove();
    const time = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const actions = answer(result.text, `${time} / ${input.model}`);
    await desk.replied(actions, result).catch(e => notice(e.message));
    el('thread').lastElementChild?.scrollIntoView({ block: 'nearest' });
  } catch (e) {
    if (current !== generation || input.space !== space?.id) return;
    pending.remove();
    submitted.remove();
    el('empty').hidden = !!el('thread').childElementCount;
    if (!el('empty').hidden) el('title').textContent = 'New chat';
    notice(stopping ? 'Stopped. Check any actions you approved before trying again.' : e.message, e.updateKey);
    el('prompt').value = text;
    for (const file of attachments) selected.set(file.path, file);
    draw();
    desk.renderSessions();
    scroll();
  } finally {
    if (turn) await call('abort', turn.id).catch(error => notice(error.message));
    if (current === generation) {
      active = null;
      streaming = null;
      sending = false;
      busy(false);
      el('prompt').focus();
    }
  }
};

pick('flatclaw');
listening.then(async () => {
  await login(true);
}).catch(error => notice(`Could not initialize desktop: ${error}`));
