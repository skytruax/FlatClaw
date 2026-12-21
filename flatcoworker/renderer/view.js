import {
  createElement, Users, ChevronsUpDown, RefreshCw, ArrowUp, PanelLeft, Plug, SquarePen,
  Settings, ChevronDown, CloudUpload, LockKeyhole, Gauge, Paperclip, Box, X, Square, Folder,
  FileText, FileSpreadsheet, FileImage, File, Check, Copy, Download, UserRound, Package,
  FolderOpen, FolderPlus, Columns3, Bookmark, Search, Ellipsis, GitBranch, ShieldCheck, Command, Sun, Moon, Monitor,
} from 'lucide';
import MarkdownIt from 'markdown-it/browser';

export const el = id => document.getElementById(id);
export const node = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text) n.textContent = text;
  return n;
};
const icons = {
  users: Users, switch: ChevronsUpDown, refresh: RefreshCw, up: ArrowUp, panel: PanelLeft,
  plug: Plug, new: SquarePen, settings: Settings, down: ChevronDown, cloud: CloudUpload,
  lock: LockKeyhole, attach: Paperclip, model: Box, close: X, send: ArrowUp, stop: Square,
  folder: Folder, open: FolderOpen, create: FolderPlus, board: Columns3, bookmark: Bookmark, search: Search,
  more: Ellipsis, branch: GitBranch, shield: ShieldCheck, command: Command,
  light: Sun, dark: Moon, system: Monitor,
};
export const icon = (shape, cls = '') => createElement(shape, { class: cls, 'aria-hidden': true });
for (const item of document.querySelectorAll('[data-icon]')) item.append(icon(icons[item.dataset.icon]));

const md = new MarkdownIt({ html: false, linkify: false }).disable(['image', 'link', 'autolink']);
md.renderer.rules.table_open = () => '<div class="table"><table>';
md.renderer.rules.table_close = () => '</table></div>';
md.renderer.rules.th_open = () => '<th>';
md.renderer.rules.td_open = () => '<td>';

function fileIcon(file) {
  if (file.directory) return icon(Folder, 'file-icon folder');
  if (/\.(csv|tsv|xlsx?)$/i.test(file.name)) return icon(FileSpreadsheet, 'file-icon sheet');
  if (/\.(png|webp|jpe?g|gif)$/i.test(file.name)) return icon(FileImage, 'file-icon picture');
  if (/\.pdf$/i.test(file.name)) return icon(FileText, 'file-icon pdf');
  if (/\.(txt|md|docx?)$/i.test(file.name)) return icon(FileText, 'file-icon document');
  return icon(File, 'file-icon');
}

const effortNames = { none: 'None', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' };

export function showReasoning(policy, effort, change) {
  const host = el('reasoning');
  host.replaceChildren();
  host.hidden = !policy;
  if (!policy) return;
  if (policy.locked) {
    const name = effortNames[policy.levels[0]];
    const badge = node('span', 'row effort-lock');
    badge.title = `Reasoning effort: ${name}. Locked by your administrator.`;
    badge.setAttribute('role', 'status');
    badge.setAttribute('aria-label', badge.title);
    badge.append(icon(LockKeyhole), name);
    host.append(badge);
    return;
  }
  const picker = node('label', 'picker');
  const label = node('span');
  const select = node('select');
  select.id = 'reasoning-effort';
  select.setAttribute('aria-label', 'Reasoning effort');
  select.disabled = el('choose-model').disabled;
  const fallback = effortNames[policy.default];
  select.append(new Option(fallback ? `Follow default (${fallback})` : 'Follow provider default', ''),
    ...policy.levels.map(level => new Option(effortNames[level], level)));
  select.value = effort || '';
  const render = () => {
    label.textContent = effortNames[select.value] || (fallback ? `Default: ${fallback}` : 'Default');
    picker.title = `Reasoning effort: ${select.selectedOptions[0].textContent}`;
  };
  select.onchange = () => {
    if (!select.isConnected || select.disabled || (select.value && !policy.levels.includes(select.value))) return;
    change(select.value);
    render();
  };
  render();
  picker.append(icon(Gauge), label, icon(ChevronDown), select);
  host.append(picker);
}

const services = new Map([
  ['google', 'Google Workspace'], ['jira', 'Jira and Confluence'], ['slack', 'Slack'],
  ['figma', 'Figma'], ['figma_canvas', 'Figma Canvas'], ['fireflies', 'Fireflies'],
]);

export function connectionInfo(session) {
  if (!session.space) return 'Choose a project to see its connections.';
  if (!session.services.length) return 'No service connections. Check your accounts in Portal or ask your administrator about access.';
  const names = session.services.map(id => services.get(id) || id.replace(/[-_]/g, ' '));
  const enabled = session.models.find(model => model.id === session.model)?.tools;
  return `Connections: ${names.join(', ')}. ${enabled ? 'You review each tool request before it runs.' : 'Choose a model marked Tools to use them.'}`;
}

export function showSession(session, effort, change) {
  el('user').textContent = session.user;
  el('company').textContent = session.company;
  el('avatar').textContent = session.user.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  el('count').textContent = session.services.length;
  const active = session.models.find(model => model.id === session.model);
  el('model-title').textContent = active?.name || 'Choose model';
  showReasoning(!session.direct && active?.reasoning, effort, change);
  const shortcut = navigator.platform.startsWith('Mac') ? 'Cmd' : 'Ctrl';
  el('choose-model').title = `Choose model${active ? `: ${active.id}` : ''} (${shortcut}+K)`;
}

export function spaceIcon(space) {
  return icon(space?.kind === 'flatcrate' ? Package : space?.id === 'personal' ? UserRound : Users);
}

export function showSpaces(spaces, space) {
  el('space').replaceChildren(...spaces.map(s => new Option(s.kind === 'flatcrate' ? `FlatCrate: ${s.name}` : s.name, s.id)));
  el('space').value = space?.id ?? '';
  el('prompt').readOnly = !space;
  el('space-name').textContent = space?.name ?? 'No workspace';
  el('space-kind').textContent = !space ? 'Choose a project' : space.kind === 'flatcrate' ? 'FlatCrate' : space.id === 'personal' ? 'Personal workspace' : 'Shared workspace';
  const readOnly = space?.files === 'read';
  el('file-access').textContent = readOnly ? 'Read only' : space?.files === 'write' ? 'Read and write' : '';
  el('file-access').hidden = !el('file-access').textContent;
  el('drop').disabled = el('drop').hidden = el('picker').disabled = !space || readOnly;
  if (el('drop').disabled) el('desk').classList.remove('dragging');
  el('drop-label').textContent = space?.id === 'personal' ? 'Upload to My files' : 'Upload to team';
  document.querySelector('.space-icon').replaceChildren(spaceIcon(space));
}

export function showFiles(path, files, selected, choose, save) {
  el('up').hidden = !path;
  el('folder').textContent = path.split('/').pop() || 'Workspace files';
  el('folder').title = path;
  const rows = files.map(file => {
    const picked = selected.has(file.path);
    const row = node('div', `row file${picked ? ' picked' : ''}`);
    const button = node('button');
    button.title = file.directory ? `Open ${file.name}` : `${picked ? 'Remove' : 'Attach'} ${file.name}`;
    button.onclick = () => choose(file);
    button.append(fileIcon(file), node('span', 'clip', file.name));
    row.append(button);
    if (!file.directory) {
      button.setAttribute('aria-pressed', String(picked));
      if (picked) button.append(icon(Check, 'check'));
      const download = node('button', 'download');
      download.title = `Save a copy of ${file.name}`;
      download.append(icon(Download));
      download.onclick = () => save(file);
      row.append(download);
    }
    return row;
  });
  el('files').replaceChildren(...(rows.length ? rows : [node('p', 'hint', 'This folder is empty.')]));
}

export function chips(files, remove) {
  return files.map(file => {
    const chip = node(remove ? 'button' : 'span', 'chip');
    chip.title = file.path;
    chip.append(fileIcon(file), node('span', 'clip', file.name));
    if (remove) {
      chip.type = 'button';
      chip.title = `Remove ${file.path}`;
      chip.onclick = () => remove(file);
      chip.append(icon(X));
    }
    return chip;
  });
}

export function question(text, files) {
  el('empty').hidden = true;
  const q = node('div', 'question');
  const attachments = node('div', 'chips');
  attachments.append(...chips(files));
  q.append(attachments, node('p', '', text));
  el('thread').append(q);
  return q;
}

export function answer(text, time) {
  const a = node('div', 'answer');
  const byline = node('div', 'byline');
  const logo = node('img');
  logo.src = 'mark.svg';
  logo.width = 27;
  logo.alt = '';
  byline.append(logo, node('b', '', 'FlatCoworker'), node('small', '', time));
  const prose = node('div', 'prose');
  // Raw HTML, images and links are disabled. Never navigate to a model-supplied URL.
  prose.innerHTML = md.render(text);
  const copy = node('button', 'copy');
  copy.append(icon(Copy), 'Copy');
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(prose.innerText);
      copy.replaceChildren(icon(Check), 'Copied');
    } catch {
      copy.textContent = 'Select text to copy manually';
    }
  };
  const actions = node('div', 'row response-buttons');
  actions.append(copy);
  a.append(byline, prose, actions);
  el('thread').append(a);
  return actions;
}

export function busy(active) {
  el('send').replaceChildren(icon(active ? Square : ArrowUp));
  el('send').title = active ? 'Stop' : 'Send message';
  for (const id of ['prompt', 'space', 'new', 'refresh', 'attach', 'switch', 'account', 'mode', 'choose-model', 'session-menu', 'git', 'undo-edit']) el(id).disabled = active;
  el('rail').inert = active;
  const effort = el('reasoning-effort');
  if (effort) effort.disabled = active;
}
