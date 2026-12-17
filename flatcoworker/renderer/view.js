import {
  createElement, Users, ChevronsUpDown, RefreshCw, ArrowUp, PanelLeft, Plug, SquarePen,
  Settings, ChevronDown, CloudUpload, LockKeyhole, Paperclip, Box, X, Square, Folder,
  FileText, FileSpreadsheet, FileImage, File, Check, Copy, Download, UserRound,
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
};
const icon = (shape, cls = '') => createElement(shape, { class: cls, 'aria-hidden': true });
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

export function showSession(session) {
  el('welcome').hidden = true;
  el('desk').hidden = false;
  el('user').textContent = session.user;
  el('company').textContent = session.company;
  el('avatar').textContent = session.user.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  el('count').textContent = session.services.length;
  const previous = el('model').value;
  el('model').replaceChildren(...session.models.map(m => new Option(m.name, m.id)));
  el('model').value = session.models.some(m => m.id === previous) ? previous : session.model;
  modelLabel();
}

export function modelLabel() {
  el('model-name').textContent = el('model').selectedOptions[0]?.textContent;
}

export function showSpaces(spaces, space) {
  el('space').replaceChildren(...spaces.map(s => new Option(s.name, s.id)));
  el('space').value = space?.id ?? '';
  el('space-name').textContent = space?.name ?? 'No workspace';
  el('space-kind').textContent = space?.id === 'personal' ? 'Personal workspace' : 'Shared workspace';
  document.querySelector('.space-icon').replaceChildren(icon(space?.id === 'personal' ? UserRound : Users));
}

export function showFiles(path, files, selected, choose, save) {
  el('up').hidden = !path;
  el('folder').textContent = path.split('/').pop() || 'Workspace files';
  el('folder').title = path;
  const rows = files.map(file => {
    const picked = selected.has(file.path);
    const row = node('div', `row file${picked ? ' picked' : ''}`);
    const button = node('button');
    button.title = file.directory || !save ? `Open ${file.name}` : `${picked ? 'Remove' : 'Attach'} ${file.name}`;
    button.onclick = () => choose(file);
    button.append(fileIcon(file), node('span', 'clip', file.name));
    row.append(button);
    if (!file.directory && save) {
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
  a.append(byline, prose, copy);
  el('thread').append(a);
}

export function busy(active) {
  el('send').replaceChildren(icon(active ? Square : ArrowUp));
  el('send').title = active ? 'Stop' : 'Send message';
  for (const id of ['prompt', 'space', 'model', 'new', 'refresh', 'attach']) el(id).disabled = active;
}
