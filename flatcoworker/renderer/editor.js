import {
  createElement, ArrowLeft, ChevronRight, FilePlus, FileSpreadsheet, FileText, Folder, FolderUsers,
  FolderOpen, PanelTopClose, PanelTopOpen, Paperclip, Quote, RefreshCw, Save, Search, X,
} from 'lucide';
import { commitKey, el, typeahead } from './view.js';

const icon = shape => createElement(shape, { 'aria-hidden': true });
const basename = path => path.slice(path.lastIndexOf('/') + 1);
const parent = path => path.split('/').slice(0, -1).join('/');
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function node(tag, cls, ...children) {
  const item = document.createElement(tag);
  if (cls) item.className = cls;
  item.append(...children);
  return item;
}

function button(label, shape, click, text = '') {
  const item = node('button', '', icon(shape), text);
  item.type = 'button';
  item.title = label;
  item.setAttribute('aria-label', label);
  item.onclick = click;
  return item;
}

function field(tag, label, placeholder) {
  const input = node(tag);
  input.setAttribute('aria-label', label);
  input.placeholder = placeholder;
  input.autocomplete = 'off';
  input.spellcheck = false;
  return input;
}

export function createEditor({ host, call, ask, notice, attach, insert, visibility }) {
  let project, workspace, folder = '', query = '', file = null, saved = '', saving = false;
  let listing = 0, opening = 0, refreshing = 0;
  // Pin native calls to the workspace that opened this editor, not the current picker value.
  function local(action, ...args) {
    if (workspace) return call(action, args[0], args[1] ?? null, args[2] ?? null, workspace);
    return call(action, ...args);
  }
  const pick = () => host.dispatchEvent(new CustomEvent('pickfolder'));
  const hide = () => { host.hidden = true; visibility(false); };
  const choose = button('Open another folder', FolderOpen, pick);
  function draft(contents = '', name = 'Untitled.txt') {
    if (host.hidden) show();
    return change({ path: folder ? `${folder}/${name}` : name, text: contents, version: null });
  }
  const add = button('New file', FilePlus, () => draft(), 'New file');
  add.className = 'ed-new';
  const reload = button('Refresh files', RefreshCw, () => {
    if (workspace) return el('refresh').click();
    return refresh();
  });
  const top = node('div', 'ed-top', node('h2', '', 'Workspace Files'), add, choose, reload, button('Hide editor', X, hide));
  const welcome = node('div', 'ed-welcome', icon(Folder), node('b', '', 'Open a local folder'),
    node('p', '', 'Read, edit and attach text files from this device.'), button('Open folder', FolderOpen, pick, 'Open folder'));

  const search = field('input', 'Search folder', 'Search text across the folder');
  search.type = 'search';
  search.maxLength = 200;
  const runSearch = () => browse(folder, search.value.trim());
  const bar = node('div', 'ed-search', search, button('Search files', Search, runSearch));
  const back = button('Back to files', ArrowLeft, () => browse(query ? folder : parent(folder)));
  const location = node('b');
  const count = node('small');
  count.setAttribute('role', 'status');
  const trail = node('div', 'ed-trail', back, location, count);
  const list = node('div', 'ed-list');
  list.setAttribute('role', 'group');
  host.setAttribute('aria-label', 'Workspace Files');
  search.placeholder = 'Search local text';
  const shared = node('section');
  shared.id = 'shared-root';
  const name = node('span', 'clip');
  name.id = 'shared-name';
  const toggle = node('button', '', icon(FolderUsers), name, el('file-access'), icon(ChevronRight));
  toggle.id = 'shared-folder';
  toggle.setAttribute('aria-controls', 'shared-content');
  const files = el('files');
  const content = node('div', '', el('up').parentNode, files, el('drop'));
  content.id = 'shared-content';
  files.setAttribute('aria-label', 'Shared files');
  shared.append(toggle, content);
  const browser = node('div', 'ed-browser', bar, trail, node('div', 'ed-tree', shared, list));
  typeahead(list, 'button');
  typeahead(files, '.file > button:first-child');

  const expand = button('Hide file list', PanelTopClose, () => toggleList(browser.hidden));
  const title = node('div', 'ed-title');
  const path = field('input', 'New file path', 'File name or relative path');
  const saveButton = button('Save', Save, save, 'Save');
  saveButton.className = 'ed-save';
  saveButton.title = 'Save (Ctrl / Cmd + S)';
  saveButton.setAttribute('aria-keyshortcuts', 'Control+s Meta+s');
  const close = button('Close document', X, () => change(null));
  const heading = node('div', 'ed-heading', expand, title, path, saveButton, close);
  const problem = node('p');
  problem.setAttribute('role', 'alert');
  const recovery = node('div', 'ed-recovery', button('Reload from disk', RefreshCw, () => change(file.path), 'Reload'),
    button('Save a copy', FilePlus, saveCopy, 'Save a copy'));
  const warning = node('div', 'ed-warning', problem, recovery);
  const text = field('textarea', 'Document text', 'Start writing...');
  const status = node('small');
  status.setAttribute('role', 'status');
  const send = button('Attach document', Paperclip, () => {
    if (file && !workspace && !file.readOnly) attach({ name: basename(filename()), text: contents() });
  }, 'Attach');
  send.id = 'attach-document';
  const quote = button('Quote selection', Quote, () => {
    if (file && text.selectionStart !== text.selectionEnd) insert(text.value.slice(text.selectionStart, text.selectionEnd));
  }, 'Quote selection');
  quote.id = 'quote-selection';
  quote.title = 'Add only the selected text to your chat draft';
  const actions = node('div', 'ed-actions', status, send, quote);
  const sheet = node('div', 'ed-sheet', heading, warning, text, actions);
  if (!host.hasAttribute('aria-label')) host.setAttribute('aria-label', 'Local files and editor');

  function toggleList(visible) {
    browser.hidden = !visible;
    expand.title = visible ? 'Hide file list' : 'Show file list';
    expand.setAttribute('aria-label', expand.title);
    expand.setAttribute('aria-expanded', String(visible));
    expand.replaceChildren(icon(visible ? PanelTopClose : PanelTopOpen));
  }

  function highlight(line) {
    for (const item of list.children) {
      const current = file && file.version !== null && item.dataset.path === file.path;
      if (current && (!query || Number(item.dataset.line) === line)) item.setAttribute('aria-current', 'true');
      else item.removeAttribute('aria-current');
    }
  }

  function row(entry, index) {
    const { directory, path, size, line } = entry;
    const shape = directory ? Folder : /\.(csv|tsv)$/i.test(path) ? FileSpreadsheet : FileText;
    const item = button(line ? `${path}, line ${line}: ${entry.text}` : `Open ${path}`, shape,
      () => directory ? browse(path) : open(path, line));
    if (directory) item.className = 'ed-folder';
    item.tabIndex = index ? -1 : 0;
    item.dataset.path = path;
    if (line) item.dataset.line = line;
    const label = node('span', '', node('span', '', entry.name || path));
    if (line) label.append(node('small', '', entry.text));
    const detail = line ? `Line ${line}` : size < 1024 ? `${size} B` : `${Math.ceil(size / 1024)} KB`;
    item.append(label, directory ? icon(ChevronRight) : node('small', '', detail));
    return item;
  }

  async function loadList() {
    if (!project) return;
    const ticket = ++listing;
    el('shared-root').hidden = !!(folder || query);
    back.hidden = !folder && !query;
    back.title = query ? 'Back to files' : 'Parent folder';
    back.setAttribute('aria-label', back.title);
    location.textContent = location.title = query ? `Results for "${query}"` : [project, folder].filter(Boolean).join('/');
    list.setAttribute('aria-label', location.title);
    count.textContent = query ? 'Searching...' : 'Loading...';
    try {
      const entries = await (query ? local('findFiles', query) : local('browse', folder));
      if (ticket !== listing) return;
      if (!query) entries.sort((a, b) => Number(b.directory) - Number(a.directory) || names.compare(a.name, b.name));
      const total = entries.length + Number(!folder && !el('shared-folder').hidden);
      count.textContent = query ? `${entries.length} ${entries.length === 1 ? 'match' : 'matches'}`
        : `${total} ${total === 1 ? 'item' : 'items'}`;
      const empty = query ? 'No matching text found.' : 'No local files here.';
      list.replaceChildren(...(entries.length ? entries.map(row) : [node('p', '', empty)]));
      highlight();
    } catch (e) {
      if (ticket !== listing) return;
      count.textContent = '';
      list.replaceChildren(node('p', '', e.message));
    }
  }

  function browse(dir, term = '') {
    folder = dir;
    search.value = query = term;
    list.replaceChildren();
    search.focus();
    return loadList();
  }

  const dirty = () => !!file && !file.readOnly && (saving || file.version === null || text.value !== saved);
  const filename = () => file.version === null ? path.value.trim() : file.path;
  // Native textareas normalize line endings. Preserve the document's convention on disk.
  function contents() {
    if (text.value === saved) return file.text;
    const newline = file.text.match(/\r\n?|\n/)?.[0];
    return newline && newline !== '\n' ? text.value.replaceAll('\n', newline) : text.value;
  }

  function update() {
    const changed = dirty();
    const state = file.readOnly ? 'PDF text / Read only' : saving ? 'Saving...' : changed ? 'Unsaved' : 'Saved';
    if (status.textContent !== state) status.textContent = state;
    status.classList.toggle('ed-dirty', changed);
    saveButton.disabled = !changed || saving;
    close.disabled = add.disabled = path.disabled = saving;
    send.disabled = !text.value || !basename(filename());
    quote.disabled = text.selectionStart === text.selectionEnd;
  }

  function describe() {
    sheet.hidden = !file;
    text.readOnly = saveButton.hidden = !!file?.readOnly;
    send.hidden = !!workspace || text.readOnly;
    warning.hidden = true;
    problem.textContent = '';
    path.hidden = file?.version !== null;
    title.hidden = !path.hidden;
    path.value = path.hidden ? '' : file.path;
    title.title = file?.path || '';
    title.replaceChildren();
    highlight();
    if (!file) return;
    title.append(node('b', '', basename(file.path)), node('small', '', parent(file.path) || project));
    update();
    if (!path.hidden) {
      path.focus();
      path.setSelectionRange(file.path.lastIndexOf('/') + 1, file.path.length);
    }
  }

  function focusLine(line) {
    if (line) {
      highlight(line);
      const value = text.value;
      let start = 0;
      for (let i = 1; i < line; i++) {
        const end = value.indexOf('\n', start);
        if (end < 0) break;
        start = end + 1;
      }
      const end = value.indexOf('\n', start);
      text.setSelectionRange(start, end < 0 ? value.length : end);
      // setSelectionRange doesn't scroll. Measure the rendered match to account for wrapping.
      if (text.createValueRange) {
        const match = text.createValueRange(start, text.selectionEnd).getBoundingClientRect();
        text.scrollTop += match.top - text.getBoundingClientRect().top - text.clientHeight / 3;
      } else {
        text.scrollTop = start / Math.max(1, value.length) * text.scrollHeight - text.clientHeight / 3;
      }
    }
    text.focus();
  }

  async function open(relativePath, line) {
    if (host.hidden) show();
    if (file?.path === relativePath && file.version !== null && dirty()) {
      opening++;
      return focusLine(line);
    }
    await change(relativePath, line);
  }

  // Switching documents, creating a draft and closing all share the same discard guard.
  async function change(next, line) {
    if (!project) return;
    if (saving) return notice('Wait for the current save to finish.');
    const ticket = ++opening;
    if (dirty() && !await ask('Discard unsaved changes?', `Your changes to ${filename() || 'this draft'} will be lost.`, 'Discard')) return;
    if (ticket !== opening) return;
    try {
      const loaded = typeof next === 'string' ? await local('readFile', next) : next;
      if (ticket !== opening) return;
      // Remount on switches: setting .value alone can leave the old document in native Undo.
      host.append(sheet);
      file = loaded;
      text.value = file?.text || '';
      saved = text.value;
      text.scrollTop = 0;
      text.setSelectionRange(0, 0);
      describe();
      if (!file) {
        toggleList(true);
        search.focus();
      } else if (file.version !== null) {
        if (!query && parent(file.path) !== folder) browse(parent(file.path));
        list.querySelector('button:focus, [aria-current]')?.scrollIntoView({ block: 'nearest' });
        focusLine(line);
      }
    } catch (e) { if (ticket === opening) notice(e.message); }
  }

  function saveCopy() {
    opening++;
    const copy = file.path.replace(/(\.[^./]+)?$/, ' copy$1');
    file = { ...file, path: copy, version: null };
    describe();
  }

  async function save() {
    if (saving || !dirty()) return;
    const target = filename();
    if (!target || target.split('/').some(part => !part || part === '.' || part === '..') || target.includes('\\')) {
      path.focus();
      return notice('Enter a file name or a relative path inside the folder.');
    }
    opening++;
    const source = file, snapshot = text.value;
    saving = true;
    warning.hidden = true;
    update();
    try {
      const result = await local('saveFile', target, contents(), source.version);
      if (source !== file) return;
      saving = false;
      file = result;
      saved = snapshot;
      describe();
      if (source.version === null) browse(parent(result.path));
      else loadList();
      text.focus();
    } catch (e) {
      if (source !== file) return;
      saving = false;
      warning.hidden = false;
      problem.textContent = e.message;
      recovery.hidden = file.version === null;
      update();
      if (!path.hidden) path.focus();
    }
  }

  async function refresh() {
    const ticket = ++refreshing, source = file;
    const pending = loadList();
    if (source && !dirty()) {
      try {
        const next = await local('readFile', source.path);
        if (ticket === refreshing && source === file && !dirty() && (source.readOnly || source.version !== next.version)) {
          const { selectionStart, selectionEnd, scrollTop } = text;
          file = next;
          text.value = file.text;
          saved = text.value;
          text.setSelectionRange(selectionStart, selectionEnd);
          text.scrollTop = scrollTop;
          describe();
        }
      } catch (e) { if (ticket === refreshing && source === file) notice(e.message); }
    }
    await pending;
  }

  function show() {
    host.hidden = false;
    visibility(true);
    return loadList();
  }

  function reset(name, scope = null) {
    listing++;
    opening++;
    refreshing++;
    host.replaceChildren(top, welcome, browser, sheet);
    project = name;
    workspace = scope;
    folder = query = search.value = saved = text.value = '';
    file = null;
    saving = add.disabled = false;
    list.replaceChildren();
    list.removeAttribute('aria-label');
    count.textContent = location.textContent = location.title = '';
    add.hidden = reload.hidden = !project;
    choose.hidden = !!workspace || !project;
    toggle.hidden = content.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    el('shared-name').textContent = toggle.title = '';
    files.replaceChildren();
    welcome.hidden = !!project;
    toggleList(!!project);
    describe();
    if (!host.hidden) return loadList();
  }

  text.oninput = path.oninput = () => { opening++; update(); };
  text.onselect = text.onselectionchange = () => { quote.disabled = text.selectionStart === text.selectionEnd; };
  path.onkeydown = event => { if (commitKey(event)) text.focus(); };
  search.oninput = () => { if (!search.value && query) browse(folder); };
  search.onkeydown = event => {
    if (commitKey(event)) runSearch();
    if (event.key === 'ArrowDown') list.querySelector('button')?.focus();
  };
  list.onkeydown = event => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    if (event.key === 'ArrowUp') (event.target.previousElementSibling || search).focus();
    else event.target.nextElementSibling?.focus();
  };
  host.addEventListener('keydown', event => {
    if (!project || (!event.metaKey && !event.ctrlKey)) return;
    if (event.key.toLowerCase() === 's' && file) {
      event.preventDefault();
      save();
    } else if (event.key.toLowerCase() === 'f' && event.shiftKey) {
      event.preventDefault();
      toggleList(true);
      search.select();
    }
  });
  reset(null);
  function showRoot() {
    host.hidden = false;
    visibility(true);
    toggleList(true);
    return browse('');
  }
  return { show, hide, reset, dirty, open, refresh, draft, showRoot, get saving() { return saving; } };
}
