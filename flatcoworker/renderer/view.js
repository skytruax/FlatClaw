import {
  createElement, Users, ChevronsUpDown, RefreshCw, ArrowUp, PanelLeft, Plug, SquarePen,
  Settings, ChevronDown, CloudUpload, LockKeyhole, Gauge, Paperclip, Box, X, Square, Folder,
  FileText, FileSpreadsheet, FileImage, File, Check, Copy, Download, UserRound, Package,
  FolderOpen, FolderPlus, Columns3, Bookmark, Search, Ellipsis, GitBranch, ShieldCheck, Command, Sun, Moon, Monitor,
} from 'lucide';
import MarkdownIt from 'markdown-it/browser';
import { createTypeahead, isTypeaheadChar } from 'kilo:typeahead';
export { isEnterKeyCommitNotIme as commitKey } from 'kilo:ime-enter';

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

export function typeahead(list, selector) {
  const items = () => [...list.querySelectorAll(selector)];
  const search = createTypeahead(() => items().map(item => item.querySelector('span')?.textContent || item.title));
  list.addEventListener('focusout', e => { if (!list.contains(e.relatedTarget)) search.reset(); });
  list.addEventListener('keydown', event => {
    if (event.isComposing || !isTypeaheadChar(event) || (event.key === ' ' && !search.active())) return;
    event.preventDefault();
    const index = search.type(event.key);
    if (index >= 0) items()[index]?.focus();
  });
}

export const isTeam = space => !!space && space.id !== 'personal' && space.kind !== 'local';

const md = new MarkdownIt({ html: false, linkify: true });
// Don't turn filenames into domains or fetch images from a reply.
md.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
md.renderer.rules.image = (tokens, i) => md.utils.escapeHtml(tokens[i].content);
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
  ['figma', 'Figma'], ['fireflies', 'Fireflies'],
  ['gitlab', 'GitLab'], ['github', 'GitHub'], ['microsoft365', 'Microsoft 365'],
  ['clickup', 'ClickUp'], ['monday', 'monday.com'], ['hubspot', 'HubSpot'],
  ['circleci', 'CircleCI'], ['digitalocean', 'DigitalOcean'], ['pagerduty', 'PagerDuty'],
  ['clarity', 'Microsoft Clarity'], ['deepl', 'DeepL'], ['duckduckgo', 'DuckDuckGo'],
  ['nasa', 'NASA Open Data'], ['open_meteo', 'Open-Meteo'], ['openalex', 'OpenAlex'],
  ['search_one_api', 'Search1API'], ['sendgrid', 'SendGrid'], ['shadcn_ui', 'shadcn/ui'],
  ['tailwind_css', 'Tailwind CSS'], ['time', 'Time MCP'], ['voltagent', 'VoltAgent Examples'],
  ['weather', 'Weather MCP'], ['ynab', 'YNAB'],
]);

const builtIns = new Map([
  ['create_pdf', 'PDF creation'], ['run_python', 'Python calculations'],
  ['count_text', 'Text counts'], ['summarize_numbers', 'Number summaries'],
  ['web_search', 'Web search'], ['web_fetch', 'Public page reading'],
]);

function serviceName(session, id) {
  return (session.connectionNames && Object.hasOwn(session.connectionNames, id) && session.connectionNames[id])
    || services.get(id) || id.replace(/[-_]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

function connections(session) {
  const { services: ids, connectionAccess } = session;
  return ids.filter(id => id !== 'essentials').map(id => ({
    id, name: serviceName(session, id),
    mode: connectionAccess?.[id],
  }));
}

export function connectionInfo(session, hasTeams = false) {
  if (!session.space) return 'Choose a project to see its connections.';
  const names = connections(session).map(s => s.name);
  if (!names.length && hasTeams) return 'Team services are separate. Open a team project to use them.';
  if (!names.length) return 'No service connections in this project. Check your accounts in Portal or ask your administrator about access.';
  const enabled = session.models.find(model => model.id === session.model)?.tools;
  const review = 'Permitted changes can run immediately. The Gateway holds selected actions for review.';
  const summary = names.length > 6 ? `${names.length} active connections` : `Connections: ${names.join(', ')}`;
  return `${summary}. ${enabled ? review : 'Choose a model marked Tools to use them.'}`;
}

function serviceRow({ id, name, mode }, inspect) {
  const row = node('div', 'row connected-service');
  const info = node('div', 'service-info');
  info.append(node('strong', '', name));
  if (mode) info.append(' ', node('small', '', mode === 'write' ? 'Read & write' : 'Read only'));
  const status = node('span', 'connection-status', 'Connected');
  row.append(icon(Plug), info, status);
  if (inspect) row.append(toolInspector(id, name, inspect, status));
  return row;
}

function toolInspector(id, name, inspect, status) {
  const details = node('details', 'service-tools');
  const summary = node('summary', '', 'Show tools');
  summary.setAttribute('aria-label', `Show tools for ${name}`);
  const body = node('div');
  body.setAttribute('role', 'status');
  details.append(summary, body);
  let loaded = false;
  details.ontoggle = async () => {
    if (!details.open || loaded) return;
    loaded = true;
    body.textContent = 'Checking available tools...';
    let tools;
    try {
      tools = await inspect(id);
    } catch (error) {
      if (status) {
        status.classList.add('unavailable');
        status.textContent = 'Check failed';
      }
      body.textContent = error.message;
      loaded = false;
      return;
    }
    if (!details.isConnected) return;
    if (status) {
      status.textContent = tools.length ? 'Connected' : 'No tools';
      status.classList.toggle('unavailable', !tools.length);
    }
    summary.textContent = `${tools.length} ${tools.length === 1 ? 'tool' : 'tools'}`;
    if (!tools.length) {
      body.textContent = 'No usable tools were returned for this project. Check access in Portal.';
      return;
    }
    body.replaceChildren();
    const names = node('ul');
    const render = query => {
      const compact = value => value.toLowerCase().replace(/[\s_.-]/g, '');
      const matches = tools.filter(tool => compact(tool).includes(compact(query)));
      names.replaceChildren(...matches.map(tool => node('li', '', tool)));
      if (!matches.length) names.append(node('li', '', 'No matching tools.'));
    };
    if (tools.length > 10) {
      const filter = node('input', 'field');
      filter.type = 'search';
      filter.placeholder = 'Filter tools';
      filter.setAttribute('aria-label', `Filter ${name} tools`);
      filter.oninput = () => render(filter.value.trim().toLowerCase());
      body.append(filter);
    }
    render('');
    body.append(names);
  };
  return details;
}

function setupRows(session) {
  const reasons = { connect: 'Connect in Portal', disabled: 'Disabled by admin', unavailable: 'Check setup in Portal' };
  return Object.entries(session.connectionIssues ?? {}).map(([id, issue]) => {
    const row = node('div', 'row service-issue');
    row.append(node('strong', '', serviceName(session, id)), node('small', '', reasons[issue]));
    return row;
  });
}

export function connectionDetails(session, teams, preview, open, inspect) {
  const list = node('section', 'connection-list');
  const active = session.space ? connections(session) : [];
  if (session.space && !session.space.startsWith('crate-')) {
    list.append(node('p', 'hint', 'Chat and local projects use personal services. To use a team connection, open its team project.'));
  }
  if (active.length) {
    list.append(node('strong', '', `Active connections (${active.length})`), ...active.map(entry => serviceRow(entry, inspect)));
  } else list.append(node('p', '', session.space ? 'No service connections in this project.' : connectionInfo(session)));
  const issues = session.space ? setupRows(session) : [];
  if (issues.length) list.append(node('strong', '', 'Needs attention'), ...issues);
  if (session.space && session.services.includes('essentials')) {
    const names = session.builtInTools?.map(id => builtIns.get(id)).filter(Boolean);
    list.append(node('strong', '', 'Built-in tools'), node('p', '', names?.join(', ') || 'Available through the Gateway'),
      toolInspector('essentials', 'built-in tools', inspect));
    if (session.builtInTools?.some(name => name === 'web_search' || name === 'web_fetch')) {
      list.append(node('p', 'hint', 'Use public information only. Web search terms or requested URLs leave your organization.'));
    }
  }
  if (session.space && session.services.length) {
    const tools = session.models.find(m => m.id === session.model)?.tools;
    list.append(node('p', 'hint', tools ? 'Your assigned access applies. The Gateway holds selected changes for approval.' : 'Choose a model marked Tools to use these connections.'));
  }
  if (teams.length) list.append(node('strong', '', 'Team Projects'),
    node('p', 'hint', 'Check connections without opening a folder or switching chats.'));
  for (const team of teams) {
    const row = node('div', 'row connection-team');
    const check = node('button', 'outlined', 'Show services');
    const select = node('button', 'outlined', team.linked ? 'Open' : 'Set up');
    const result = node('div', 'team-services');
    result.setAttribute('role', 'status');
    check.setAttribute('aria-label', `Show services for ${team.name}`);
    select.setAttribute('aria-label', `${select.textContent} ${team.name}`);
    check.onclick = async () => {
      check.disabled = true;
      result.textContent = 'Checking connections...';
      try {
        const policy = await preview(team);
        const entries = connections(policy);
        result.replaceChildren(...entries.map(entry => serviceRow(entry)), ...setupRows(policy));
        if (entries.length) result.append(node('small', '', 'Open this team project to inspect and use its tools.'));
        if (!result.childElementCount) result.textContent = 'No active connections for this team. Check Portal for setup.';
      } catch (error) {
        result.textContent = error.message;
      } finally {
        check.textContent = 'Check again';
        check.disabled = false;
      }
    };
    select.onclick = () => open(team);
    row.append(node('b', '', team.name), check, select);
    list.append(row, result);
  }
  return list;
}

export function toolSummary(actions, tools, deferred, requests) {
  const byline = actions.parentElement.querySelector('.byline');
  if (!tools.length) {
    byline.after(node('small', 'tool-summary routine', 'No tools offered for this reply'));
    return;
  }
  const details = node('details', 'tool-summary routine');
  const offered = deferred ? 'Tool search enabled' : `${tools.length} ${tools.length === 1 ? 'tool' : 'tools'} offered`;
  details.append(node('summary', '', `${offered} / ${requests ? `${requests} tool ${requests === 1 ? 'request' : 'requests'}` : 'No tools called'}`));
  if (deferred) details.append(node('p', '', 'The model can search for more tools by service. See Connections for the full lists.'));
  const names = node('ul');
  names.append(...tools.map(name => node('li', '', name)));
  details.append(names);
  byline.after(details);
}

export function showSession(session, effort, change) {
  el('user').textContent = session.user;
  el('company').textContent = session.company;
  el('avatar').textContent = session.user.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  const names = session.space ? connections(session).map(s => s.name) : [];
  el('count').textContent = names.length;
  el('count').hidden = !names.length;
  el('connections').title = names.length ? `Current project connections (${names.length}): ${names.join(', ')}` : 'View project connections';
  el('connections').setAttribute('aria-label', el('connections').title);
  const active = session.models.find(model => model.id === session.model);
  el('model-title').textContent = active?.name || 'Choose model';
  showReasoning(!session.direct && active?.reasoning, effort, change);
  const shortcut = navigator.platform.startsWith('Mac') ? 'Cmd' : 'Ctrl';
  el('choose-model').title = `Choose model${active ? `: ${active.id}` : ''} (${shortcut}+K)`;
}

export function spaceIcon(space) {
  if (space?.kind === 'local') return icon(Folder);
  return icon(space?.kind === 'flatcrate' ? Package : space?.id === 'personal' ? UserRound : Users);
}

export function showSpaces(spaces, space) {
  el('space').replaceChildren(...spaces.map(s => new Option(s.kind === 'flatcrate' ? `FlatCrate: ${s.name}` : s.name, s.id)));
  el('space').value = space?.id ?? '';
  el('prompt').readOnly = !space;
  el('space-name').textContent = space?.name ?? 'No workspace';
  const team = isTeam(space);
  el('space-kind').textContent = !space ? 'Choose a project' : team ? 'Team Project' : space.kind === 'local' ? 'Local Project' : 'Chat';
  const readOnly = space?.files === 'read';
  const name = team ? space.originalName || space.name : '';
  el('shared-folder').hidden = !team;
  el('shared-name').textContent = name;
  el('shared-folder').title = team ? `Shared with ${name}` : '';
  el('file-access').textContent = readOnly ? 'Shared / Read only' : space?.files === 'write' ? 'Shared / Read & write' : 'Shared';
  el('file-access').hidden = !team;
  if (!team) el('shared-content').hidden = true;
  el('browse').textContent = 'browse to upload';
  el('drop').disabled = el('drop').hidden = el('picker').disabled = !team || readOnly;
  if (el('drop').disabled) el('desk').classList.remove('dragging');
  el('drop-label').textContent = 'Upload to team';
  document.querySelector('.space-icon').replaceChildren(spaceIcon(space));
}

export function showFiles(path, files, selected, choose, save) {
  el('up').hidden = !path;
  el('up').parentNode.hidden = !path;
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

export function answer(text, time, existing) {
  const a = node('div', 'answer');
  const byline = node('div', 'byline');
  const logo = node('img');
  logo.src = 'mark.svg';
  logo.width = 27;
  logo.alt = '';
  byline.append(logo, node('b', '', 'FlatCoworker'), node('small', '', time));
  const prose = node('div', 'prose');
  prose.innerHTML = md.render(text);
  for (const link of prose.querySelectorAll('a')) {
    // Check the original destination before the WebView resolves relative paths.
    // Linkify can also stop just before the credentials in a bare URL.
    if (!/^https?:\/\/[^/?#@\\\s]+(?:[/?#]|$)/i.test(link.getAttribute('href')) ||
        !link.hostname || /^(tauri|ipc)\.localhost\.?$/.test(link.hostname) || link.href.length > 8192 ||
        /^(?::[^\s/?#]*)?@/.test(link.nextSibling?.nodeValue ?? '')) {
      link.replaceWith(link.textContent);
      continue;
    }
    link.title = link.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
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
  if (existing) existing.replaceWith(a);
  else el('thread').append(a);
  return actions;
}

export function busy(active) {
  el('auto-approve').disabled = active;
  el('editor').inert = active && (!el('desk').classList.contains('direct') || el('mode').value === 'agent');
  el('stop').hidden = !active;
  el('send').replaceChildren(active ? 'Queue' : icon(ArrowUp));
  el('send').title = active ? 'Queue message' : 'Send message';
  el('prompt').placeholder = active ? 'Type a follow-up and press Enter to queue...' : 'Type or paste a message...';
  for (const id of ['space', 'new', 'refresh', 'switch', 'account', 'mode', 'choose-model', 'session-menu', 'git', 'undo-edit']) el(id).disabled = active;
  el('rail').inert = active;
  const effort = el('reasoning-effort');
  if (effort) effort.disabled = active;
}
