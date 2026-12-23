import { createEditor } from './editor.js';
import { Folder, MessageSquare } from 'lucide';
import { el, icon, node, answer, question, connectionInfo, showSession, showReasoning, spaceIcon, isTeam, commitKey, typeahead } from './view.js';
import { modelPicker } from './models.js';
import { agentPanels } from './schedule.js';

const stages = ['Backlog', 'Active', 'Done'];
const clock = value => new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export function workbench({ call, ask, notice, attach, reset, connection, update, key, snapshot, restore, activateSpace, locked, refreshSpaces, closeSpace, saveReply }) {
  const panel = el('panel');
  const body = el('panel-body');
  let state, project, recent, provider, ticket = 0, review;
  const managed = () => !!connection() && !connection().direct;
  const local = { id: null, name: 'No folder' };
  const drafts = new Map(), last = new Map(), choices = new Map();
  const efforts = new Map();
  let projects = [local], projectId = null, currentId = null, sequence = 0, navigating = false;
  let matches = [], unavailable = false;
  const savedId = id => id?.startsWith('draft:') ? null : id;
  const editor = createEditor({ host: el('editor'), call, ask, notice, attach,
    visibility(visible) {
      el('show-files').setAttribute('aria-expanded', String(visible));
      el('local-project').setAttribute('aria-expanded', String(visible));
      el('toggle').setAttribute('aria-expanded', String(visible));
    },
    insert(text) {
      if (locked() || navigating || !project || (managed() && connection().space !== projectId)) return;
      const prompt = el('prompt');
      const next = [prompt.value, text.split('\n').map(line => `> ${line}`).join('\n')].filter(Boolean).join('\n\n') + '\n';
      if (next.length > prompt.maxLength) return notice('Select a shorter excerpt.');
      prompt.value = next;
      renderSessions();
      prompt.focus();
    },
  });
  function showSidebar(visible) {
    return visible && project ? editor.show() : editor.hide();
  }
  const safe = fn => async event => {
    try { await fn(event); }
    catch (error) {
      if (panel.open) body.prepend(node('p', 'error', error.message));
      else notice(error.message);
    }
  };
  const button = (label, action, cls = '') => {
    const control = node('button', cls, label);
    control.type = 'button';
    control.onclick = safe(action);
    return control;
  };
  const bind = (id, action) => { el(id).onclick = safe(action); };
  const lookupKey = 'flatcoworker:auto-lookups';
  let automaticReads = false;
  try {
    const saved = localStorage.getItem(lookupKey);
    automaticReads = saved === null || saved === 'true';
  } catch { notice('Could not load your lookup preference. Lookups will ask first.'); }
  const hasLookups = () => managed() && !!connection().space && connection().hasLookups === true;
  const hasScratch = () => !project && !!connection()?.scratchTools && (managed() ? projectId === 'personal' : projectId === null);
  function fileSettings() {
    const current = connection();
    const consent = current?.fileConsent;
    return consent && consent.model === current.model && consent.project === (projectId ?? '') ? consent : null;
  }
  function renderApprovals() {
    const current = connection();
    const control = el('auto-approve');
    control.hidden = (!project && !hasLookups() && !hasScratch()) || !current?.models.find(m => m.id === current.model)?.tools;
    const settings = fileSettings();
    const scopes = [hasLookups() && automaticReads && 'eligible lookups',
      settings?.localRead && 'local reads', settings?.localWrite && (managed() ? 'local writes' : 'Agent writes'),
      settings?.sharedRead && 'shared reads', settings?.sharedCreate && 'shared creation'].filter(Boolean);
    const computer = hasScratch() ? ` / Computer use ${settings?.execution ? 'on' : 'off'}` : settings?.execution ? ' / Project tools on' : '';
    control.textContent = `Auto-approve: ${scopes.join(', ') || 'Off'}${computer}`;
  }
  function setupProjects() {
    document.documentElement.classList.add('project-layout');
    const approvals = button('Auto-approve: Off', () => {
      if (!connection() || (!project && !hasLookups() && !hasScratch()) || locked() || navigating) return;
      const current = connection();
      const model = current.models.find(m => m.id === current.model);
      const active = projects.find(p => p.id === projectId);
      if (!model?.tools || !active) return;
      const settings = fileSettings();
      display('Auto-approve', 'project-panel');
      const option = (scope, checked, label) => {
        const input = node('input');
        input.id = `auto-${scope}`;
        input.type = 'checkbox';
        input.checked = !!checked;
        const row = node('label', 'row read-choice');
        row.append(input, node('span', '', label));
        body.append(row);
        return input;
      };
      const lookups = hasLookups() && option('lookups', automaticReads, 'Lookups, calculations and direct service requests');
      if (lookups) body.append(node('p', 'hint', 'Turn this off to review those requests in all Gateway chats on this device. Results go to the model. Team changes run with your assigned access unless the Gateway holds them for approval.'));
      if (project) body.append(node('strong', '', `Files in ${active.name}`),
        node('p', 'hint', `Allow ${model.name} via ${current.company} to do the following without asking in this project. Reads share file contents, including extracted PDF text, with the model.`));
      const local = project && option('local', settings?.localRead, `List, search and read local files in ${project}`);
      const write = project && option('local-write', settings?.localWrite, `Create and edit local text files in ${project}${current.direct ? ' (Agent mode only)' : ''}`);
      const shared = project && managed() && isTeam(active) && option('shared', settings?.sharedRead, `List and read shared files in ${active.name}`);
      const create = shared && active.files === 'write' && option('shared-create', settings?.sharedCreate, `Create new shared documents visible to everyone in ${active.name}`);
      if (project) body.append(node('p', 'hint', 'Use only with trusted files. Local writes can replace existing text. File permissions reset when you change model, project or connection, or access changes.'));
      const scratch = hasScratch();
      const offered = current.projectToolNames || [];
      const execution = (project || scratch) && current.projectTools && option('execution', settings?.execution,
        scratch ? 'Enable computer use in a temporary workspace' : `Enable project tools in ${project}${current.direct ? ' (Agent mode only)' : ''}`);
      if (execution) {
        const description = [scratch
          ? 'Each reply starts in an empty workspace. Apps run on a private display, not your desktop. Temporary files are discarded after the reply.'
          : offered.includes('bash') ? 'Commands can read, overwrite or delete any file in the linked local folder, including hidden files. They cannot access the server workspace.' : '',
        offered.includes('computer_use') && 'The model can inspect and interact with offline apps. Vision models receive screenshots.',
        offered.includes('chrome') && 'Online Chrome uses a fresh browser without your files or sign-ins.',
        offered.includes('web_search') && 'Local web search sends approved terms to DuckDuckGo.',
        scratch || isTeam(active) ? 'Each computer action asks first.' : offered.includes('bash') && 'Git status and diff run automatically. Turn this off and apply to forget command approvals.',
        'Results go to the model.'];
        body.append(node('p', 'hint', description.filter(Boolean).join(' ')));
      }
      const save = button('Apply', async () => {
        if (connection() !== current || projectId !== active.id || model.id !== current.model || locked() || navigating) return;
        save.disabled = true;
        try {
          const options = (project || scratch) && { localRead: !!local?.checked, localWrite: !!write?.checked, sharedRead: !!shared?.checked, sharedCreate: !!create?.checked, execution: !!execution?.checked };
          // A device-only lookup change must not renew project grants or need a network round trip.
          if (options && Object.entries(options).some(([key, enabled]) => enabled !== !!settings?.[key])) {
            const next = await call('setFileApprovals', active.id, Object.values(options).some(Boolean) ? model.id : null,
              { ...options, source: model.source });
            if (connection() !== current || projectId !== active.id || current.model !== model.id) return;
            current.fileConsent = next;
          }
          if (lookups && automaticReads !== lookups.checked) {
            automaticReads = lookups.checked;
            try { localStorage.setItem(lookupKey, String(automaticReads)); }
            catch { notice('Could not save the lookup preference. This change applies until you quit.'); }
          }
          renderHome();
          if (save.isConnected) panel.close();
        } finally { save.disabled = false; }
      }, 'primary');
      const row = node('div', 'row');
      row.append(button('Cancel', () => panel.close()), save);
      body.append(row);
    });
    approvals.id = 'auto-approve';
    approvals.setAttribute('aria-haspopup', 'dialog');
    el('privacy').after(approvals);
    el('sidebar').hidden = true;
    el('toggle').setAttribute('aria-controls', 'editor');
    el('toggle').setAttribute('aria-expanded', String(!el('editor').hidden));
    el('projects-title').textContent = 'Local Projects';
    const quick = button('', () => switchProject(managed() ? 'personal' : null), 'project-entry');
    quick.id = 'quick-chat';
    quick.append(icon(MessageSquare), 'Chat');
    el('projects-heading').before(quick);
    const heading = node('div', 'row rail-heading');
    heading.id = 'team-heading';
    const title = node('h2', '', 'Team Projects');
    title.id = 'team-title';
    heading.append(title, el('team-count'), el('refresh'));
    const teams = node('div');
    teams.id = 'team-projects';
    teams.setAttribute('role', 'group');
    teams.setAttribute('aria-labelledby', title.id);
    el('projects').after(heading, teams);
    el('rail').append(el('account'));
    el('unlink-folder').title = 'Forget this folder without deleting files';
    el('unlink-folder').setAttribute('aria-label', 'Forget folder');
    typeahead(el('projects'), '.project-entry');
    typeahead(teams, '.project-entry');
  }
  setupProjects();
  function display(title, cls = '') {
    el('panel-title').textContent = title;
    panel.className = cls;
    body.replaceChildren();
    if (!panel.open) panel.showModal();
  }
  panel.querySelector('button').onclick = () => panel.close();
  panel.onclose = () => { if (!panel.open) body.replaceChildren(); };
  const inbox = agentPanels({ panel, body, button, call, ask, display, connection, locked: () => locked() || navigating });

  function setMode(mode) {
    el('mode').value = mode;
    el('mode-name').textContent = el('mode').selectedOptions[0].textContent;
    el('mode-picker').dataset.mode = mode;
    if (provider) el('empty-help').textContent = project
      ? 'Ask about saved files and PDFs in your local project. No attachment needed.'
      : 'Ask a question, attach files or open a local project to chat about its files.';
    el('privacy').textContent = !provider ? 'Files and drafts stay on this device until you connect and send.'
      : project ? `${mode === 'agent' ? 'Agent can edit local files.' : 'Read only.'} Chat and file reads go to ${provider.company}.`
      : `Chat and attachments go to ${provider.company}. No folder access.`;
  }
  el('mode').onchange = safe(async () => {
    if (managed()) return;
    const mode = el('mode').value;
    setMode('chat');
    if (mode !== 'chat' && !project && !await pick()) return;
    setMode(mode);
  });
  function setProvider(value) {
    provider = value;
    update(value);
    showSession(value);
    renderApprovals();
  }
  function showManaged(value) {
    const model = value.models.find(m => m.id === value.model);
    const overrides = efforts.get(projectId);
    showSession(value, overrides.get(value.model)?.level, level => {
      if (value !== connection() || model.id !== value.model || value.space !== projectId) return;
      if (level) overrides.set(model.id, { level, source: model.source });
      else overrides.delete(model.id);
    });
    renderHome();
  }
  function applyPolicy(value) {
    if (!managed() || value.connection !== connection().connection || value.space !== projectId) return;
    // A missing (or rerouted) alias requires an explicit choice, even after
    // another refresh or a round-trip through a different project.
    if (choices.has(projectId)) {
      const previous = choices.get(projectId);
      value.model = value.models.find(m => m.id === previous?.id && m.source === previous?.source)?.id ?? null;
    }
    choices.set(projectId, value.models.find(m => m.id === value.model));
    const overrides = efforts.get(projectId) || new Map();
    for (const [id, { level, source }] of overrides) {
      const policy = value.models.find(m => m.id === id && m.source === source)?.reasoning;
      if (!policy || policy.locked || !policy.levels.includes(level)) overrides.delete(id);
    }
    efforts.set(projectId, overrides);
    update(value);
    showManaged(value);
    if (!value.model) notice('Your previous model is no longer assigned. Choose a model before sending.');
    else if (value.notice) notice(value.notice);
  }
  function setProject(name, git = false) {
    project = name;
    if (!name || managed()) editor.hide();
    editor.reset(name, managed() ? projectId : null);
    el('git').hidden = managed() || !git;
    el('undo-edit').hidden = true;
    if (managed()) el('auto-approve').after(el('undo-edit'));
    else el('git').before(el('undo-edit'));
    el('linked-folder').hidden = !managed() || !name;
    el('local-name').textContent = managed() && name ? name : '';
    el('local-project').title = managed() && name ? `Show or hide local files: ${name}` : '';
    if (!managed()) setMode('chat');
  }
  async function navigate(action) {
    if (navigating || locked()) return false;
    if (editor.saving) return notice('Wait for the current save to finish.');
    navigating = el('desk').inert = true;
    try { return await action(); }
    finally {
      navigating = el('desk').inert = false;
      if (!document.querySelector('dialog[open]')) el('prompt').focus();
    }
  }
  const discardEdits = () => !editor.dirty() || ask('Discard unsaved edits?',
    'Unsaved edits to the open file will be lost. Your chat draft will stay with its session.', 'Discard edits');
  const canPick = () => !managed() || projects.some(p => p.id === 'personal');
  const pick = (name = null, team = null) => navigate(async () => {
    const target = projectId, account = connection()?.connection;
    const current = () => target === projectId && account === connection()?.connection;
    if (!(team ? managed() && projects.includes(team) : canPick()) || !await discardEdits() || !current()) return false;
    if (managed()) {
      const id = await call('linkFolder', team?.id ?? null, name);
      if (!id || account !== connection()?.connection) return false;
      await refreshSpaces(id);
      return projectId === id;
    }
    const id = await call('pickFolder', name);
    if (!id || !current()) return false;
    const available = await call('projects');
    if (!current()) return false;
    projects = [local, ...available];
    if (id !== projectId || unavailable) await activate(id, last.get(id) ?? null);
    else renderProjects();
    await editor.show();
    return true;
  });
  el('editor').addEventListener('pickfolder', safe(() => pick()));
  bind('pick-folder', () => pick());
  bind('new-project', () => createProject());
  function createProject(team = null) {
    if ((!team && !canPick()) || locked() || navigating) return;
    display(team ? `New folder for ${team.name}` : 'New local project', 'project-panel');
    const label = node('label', '', team ? 'Local folder name' : 'Project name');
    const input = node('input', 'field');
    label.htmlFor = input.id = 'project-name';
    input.maxLength = 255;
    input.autocomplete = 'off';
    input.spellcheck = false;
    if (team) input.value = team.name;
    const error = node('p', 'error');
    error.id = 'project-error';
    error.setAttribute('role', 'alert');
    input.setAttribute('aria-describedby', error.id);
    const create = button('Choose parent folder', async () => {
      const name = input.value.trim();
      if (!name || /^\.|\.$|[<>:"/\\|?*]/.test(name)) {
        error.textContent = 'Enter a single folder name, not a path. Do not start or end with a period.';
        input.focus();
        return;
      }
      panel.close();
      await pick(name, team);
    }, 'primary');
    create.id = 'create-project';
    input.oninput = () => { error.textContent = ''; };
    input.onkeydown = event => { if (commitKey(event)) create.click(); };
    const row = node('div', 'row');
    row.append(button('Cancel', () => panel.close(), 'outlined'), create);
    body.append(node('p', 'hint', 'Choose where to create your project folder on this device. Files stay local unless you share them.'), label, input, error, row);
    input.select();
  }
  function join(team) {
    if (locked() || navigating) return;
    display(`Set up ${team.name}`, 'project-panel');
    const choose = button('Choose folder', () => { panel.close(); return pick(null, team); }, 'primary');
    choose.id = 'join-folder';
    const create = button('New folder', () => createProject(team), 'outlined');
    create.id = 'join-new';
    const row = node('div', 'row');
    row.append(button('Cancel', () => panel.close()), create, choose);
    body.append(node('p', '', 'Choose a folder on this computer for your own files. You can also create a new one.'),
      node('p', 'hint', `The shared folder "${team.name}" will appear alongside your local files. Linking the folder does not upload them.`), row);
    choose.focus();
  }
  const forget = target => navigate(async () => {
    const current = projectId;
    const detail = managed() ? 'This clears its chats and drafts.' : 'Saved conversations move to Chat. Unsent project drafts will be cleared.';
    if (!target || !await ask('Forget this folder?', `${detail} No files will be deleted.`, 'Forget folder') ||
        current !== projectId || (current === target && !await discardEdits())) return;
    await call('unlinkFolder', target);
    if (managed()) {
      closeSpace(target);
      return refreshSpaces();
    }
    if (current === target) await activate(null, last.get(null) ?? null);
    projects = projects.filter(item => item.id !== target);
    last.delete(target);
    for (const [id, draft] of drafts) if (draft.projectId === target) drafts.delete(id);
    renderProjects();
    await refresh();
  });
  bind('unlink-folder', () => forget(projectId));
  const toggleEditor = async () => {
    if ((!project && !canPick()) || navigating || locked()) return;
    if (!el('editor').hidden) return editor.hide();
    if (!project) return pick();
    await editor.show();
  };
  bind('local-project', toggleEditor);
  bind('show-files', toggleEditor);

  function renderHome() {
    const home = el('managed-home');
    const count = el('team-count');
    home.replaceChildren();
    count.textContent = '';
    count.hidden = true;
    home.hidden = !managed();
    renderApprovals();
    if (home.hidden) return;
    const teams = projects.filter(isTeam);
    const active = projects.find(item => item.id === projectId);
    for (const save of el('thread').querySelectorAll('.save-team')) save.hidden = active?.files !== 'write';
    if (teams.length) {
      count.textContent = `${teams.length} ${teams.length === 1 ? 'team' : 'teams'}`;
    }
    el('empty-help').textContent = !active ? 'Choose a team project to get started.'
      : !project ? 'Chat here, open a local folder or choose a team project.'
      : `You are working in ${active.name}.`;
    const tools = connection().models.find(model => model.id === connection().model)?.tools;
    if (project) home.append(node('p', '', tools
      ? `Ask about your files${isTeam(active) ? ' or the shared team folder' : ''}, including PDFs. You can also ask for changes to local text files.`
      : 'Choose a model marked Tools to ask about files, or quote text from the editor.'));
    if (active?.files === 'write') home.append(node('p', 'hint',
      'Use Save to team on a reply to create a new shared document. Existing files stay unchanged.'));
    const sharing = !tools ? 'Attach a workspace file or quote text to share it with the model.'
      : active?.files === 'write' ? 'New shared files are visible to the team.' : isTeam(active) ? 'Shared files are read only.' : '';
    el('privacy').textContent = !active ? 'Choose a team project to chat.' : !project ? 'This chat has no project files.'
      : `Saving locally does not upload files. ${sharing}`;
    if (teams.length && (!active || active.id === 'personal')) {
      const list = node('div', 'team-shortcuts');
      list.setAttribute('role', 'group');
      list.setAttribute('aria-label', 'Team Projects');
      for (const team of teams) {
        const item = button('', () => switchProject(team.id), 'outlined');
        item.title = `Open team project: ${team.name}`;
        item.value = team.id;
        item.append(spaceIcon(team), node('span', 'clip', team.name));
        list.append(item);
      }
      home.append(node('strong', '', 'Team Projects'), list);
    }
    if (active) {
      home.append(node('p', 'hint', connectionInfo(connection(), !isTeam(active) && teams.some(t => t.kind === 'flatcrate'))));
      if (tools && connection().builtInTools?.includes('web_search')) {
        home.append(node('p', 'hint', 'Ask to search the web using public terms only.'));
      }
    }
    home.append(button('Connections and account setup', () => el('connections').click()));
  }

  function renderProjects() {
    renderHome();
    const list = el('projects');
    const seen = new Map();
    const entry = space => {
      const { name, id } = space;
      const count = managed() ? 1 : (seen.get(name) || 0) + 1;
      seen.set(name, count);
      const label = count > 1 ? `${name} (${count})` : name;
      const item = button('', () => switchProject(id), 'project-entry');
      item.value = id || '';
      item.title = label;
      item.setAttribute('aria-current', String(id === projectId));
      item.append(managed() ? spaceIcon(space) : icon(Folder), node('span', 'clip', label));
      if (space.unavailable) {
        item.title = `${label}: folder unavailable or changed`;
        item.append(node('small', 'join-label', 'Unavailable'));
        if (id === projectId) return item;
        const row = node('div', 'row');
        const remove = button('Forget', () => forget(id), 'outlined');
        remove.setAttribute('aria-label', `Forget folder for ${label}`);
        row.append(item, remove);
        return row;
      }
      if (managed() && isTeam(space) && !space.linked) item.append(node('small', 'join-label', 'Set up'));
      return item;
    };
    const quick = el('quick-chat');
    quick.hidden = !canPick();
    quick.setAttribute('aria-current', String(!quick.hidden && (!projectId || projectId === 'personal')));
    el('linked-folder').append(el('unlink-folder'));
    el('account').hidden = el('team-heading').hidden = el('team-projects').hidden = !managed();
    el('projects-heading').hidden = list.hidden = !canPick();
    el('toggle').hidden = el('attach').hidden = managed() && !project;
    const locals = projects.filter(p => managed() ? p.kind === 'local' : !!p.id);
    list.replaceChildren(...locals.map(entry));
    if (!locals.length) list.append(node('p', 'hint', 'Create or open a folder.'));
    const teams = managed() ? projects.filter(isTeam) : [];
    el('team-projects').replaceChildren(...teams.map(entry));
    if (!teams.length) el('team-projects').append(node('p', 'hint', 'No teams assigned.'));
    const selected = el('rail').querySelector('.project-entry[aria-current=true]');
    if ((project || unavailable) && selected) {
      const row = node('div', 'row active-project');
      selected.replaceWith(row);
      row.append(selected, el('unlink-folder'));
    }
    selected?.scrollIntoView({ block: 'nearest' });
  }

  function remember() {
    if (managed() && !projectId) return;
    const draft = snapshot();
    let id = currentId;
    if (draft.text || draft.files.length || draft.queue.length) {
      id ??= `draft:${++sequence}`;
      drafts.set(id, { ...draft, projectId, mode: el('mode').value });
    } else {
      drafts.delete(id);
      id = savedId(id);
    }
    last.set(projectId, id);
  }

  function labelSession(control, item) {
    control.title = item.name;
    const detail = [item.project, item.stage, item.saved ? `${item.saved} saved` : '',
      item.draft || drafts.has(item.id) ? 'Draft' : '', managed() && item.total ? `${item.total} ${item.total === 1 ? 'reply' : 'replies'}` : ''].filter(Boolean).join(' / ');
    control.replaceChildren(node('span', 'clip', item.name));
    if (detail) control.append(node('small', 'clip', detail));
  }
  function sessionButton(item) {
    const control = button('', () => open(item.id, item.projectId), 'history-entry');
    control.setAttribute('aria-current', String(currentId === item.id));
    labelSession(control, item);
    return control;
  }
  function draftItem(id, draft) {
    const name = draft.text.trim().split('\n')[0].slice(0, 90) || draft.files[0]?.name || draft.queue[0]?.text.slice(0, 90) || 'Untitled session';
    return { id, projectId, name, draft: !!(draft.text || draft.files.length || draft.queue.length) };
  }
  function renderSessions() {
    const list = el('history');
    const term = el('search-chat').value.trim().toLowerCase();
    list.replaceChildren();
    if (managed() && !projectId) return list.append(node('p', 'hint', 'Choose an assigned project.'));
    const active = snapshot();
    const entries = new Map([[currentId, { ...active, projectId }], ...drafts]);
    for (const [id, draft] of entries) {
      if (draft.projectId !== projectId || savedId(id)) continue;
      const item = draftItem(id, draft);
      if (term && !`${item.name} ${draft.text}`.toLowerCase().includes(term)) continue;
      list.append(sessionButton(item));
    }
    const results = new Map(matches.map(item => [item.id, item]));
    if (term) for (const item of state?.items || []) {
      if (entries.get(item.id)?.text.toLowerCase().includes(term)) results.set(item.id, item);
    }
    for (const pinned of [true, false]) {
      const items = [...results.values()].filter(item => item.projectId === projectId && !!item.pinned === pinned);
      if (items.length && pinned) list.append(node('h3', '', 'Pinned'));
      for (const item of items) list.append(sessionButton(item.id === currentId ? { ...item, draft: !!(active.text || active.files.length || active.queue.length) } : item));
    }
    if (!list.childElementCount) list.append(node('p', 'hint', 'No sessions match.'));
  }
  el('prompt').oninput = () => {
    const row = el('history').querySelector('[aria-current=true]');
    if (!row || el('search-chat').value) return renderSessions();
    const draft = snapshot();
    labelSession(row, recent ? { ...recent, draft: !!(draft.text || draft.files.length || draft.queue.length) } : draftItem(currentId, draft));
  };
  async function refresh() {
    const current = ++ticket;
    const term = el('search-chat').value.trim();
    const load = query => managed() && projectId ? call('managedSessions', projectId, query)
      : provider ? call('library', query) : { items: [] };
    const all = await load('');
    if (current !== ticket) return;
    const filtered = term ? await load(term) : all;
    if (current !== ticket) return;
    state = all;
    matches = filtered.items;
    recent = state.items.find(item => item.id === currentId);
    el('session-name').textContent = managed() ? '' : recent?.name || (project ? `New session in ${project}` : 'New session');
    el('session-menu').hidden = !provider || !recent;
    el('storage-status').textContent = state.persistent ? 'Encrypted history on this device'
      : connection() ? 'Sessions until disconnect' : 'Drafts in memory only';
    renderSessions();
  }
  el('search-chat').oninput = safe(refresh);
  const newSession = () => navigate(() => activate(projectId, null));
  bind('new-session', newSession);
  bind('undo-edit', async () => {
    if (editor.dirty()) return notice('Save or discard your open edits before undoing the last agent change.');
    const file = el('undo-edit').title;
    if (!await ask('Undo last agent edit?', `Restore the version before this edit?\n\n${file}`, 'Restore file')) return;
    await call('undoEdit', file, null, null, projectId);
    el('undo-edit').hidden = true;
    await editor.refresh();
    notice(`Restored ${file}.`);
  });

  function activity(step, pending) {
    const scope = managed() && !step.service && !step.approvalId && !step.name.includes('workspace') ? 'local project / ' : '';
    const prefix = `${step.target}_`;
    const label = (step.service && step.name.startsWith(prefix) ? step.name.slice(prefix.length) : step.name).replaceAll('_', ' ');
    const line = node('div', 'activity', Number.isInteger(step.matches)
      ? `Tool search / ${step.target}: ${step.matches} ${step.matches === 1 ? 'match' : 'matches'}, ${step.selected} selected`
      : `${step.outcome}${step.automatic ? ' (auto-approved)' : ''}: ${scope}${label} / ${step.target || 'root folder'}`);
    const running = step.outcome === 'Running';
    line.classList.toggle('routine', !step.approvalId && (running || step.outcome === 'Completed'));
    line.classList.toggle('running', running);
    line.title = step.name;
    if (managed() && step.approvalId) {
      line.dataset.approval = step.approvalId;
      const review = button('Review request', () => inbox.approvals(step.approvalId), 'review-request');
      review.title = `Open Approvals for ${step.approvalId}`;
      line.append(review);
    }
    if (!step.service && (provider || project) && step.outcome === 'Completed' && ['read_file', 'create_file', 'edit_file'].includes(step.name)) {
      line.append(button('View', () => !locked() && editor.open(step.target)));
    }
    const active = el('thread').querySelector('.activity.running');
    if (active) active.replaceWith(line);
    else if (pending) pending.before(line);
    else el('thread').append(line);
  }

  function decorate(actions, index, text, saved = false) {
    const prose = actions.previousElementSibling;
    const bookmark = button(saved ? 'Saved' : 'Save', async () => {
      await call('sessionAction', state.current, 'save', index);
      saved = !saved;
      bookmark.textContent = saved ? 'Saved' : 'Save';
      bookmark.setAttribute('aria-pressed', String(saved));
      await refresh();
    });
    bookmark.setAttribute('aria-pressed', String(saved));
    actions.append(bookmark, button('Read', () => {
      display('Reading view', 'reading');
      body.append(prose.cloneNode(true));
    }), button('Edit as draft', async () => {
      if (locked()) return;
      if (!project && !await pick()) return;
      await editor.draft(text, 'Draft.md');
    }), button('Branch', async () => {
      await navigate(async () => activate(projectId, await call('sessionAction', state.current, 'fork', index)));
    }));
  }
  function teamAction(actions, text) {
    const team = projects.find(p => p.id === projectId);
    if (team?.kind !== 'flatcrate') return;
    const share = button('Save to team', () => {
      if (locked() || navigating || !share.isConnected || team.id !== projectId || share.hidden) return;
      display('Save to team', 'project-panel');
      const input = node('input', 'field');
      input.id = 'reply-name';
      input.value = 'Draft.md';
      input.setAttribute('aria-label', 'New shared file name');
      const format = node('select', 'field');
      format.id = 'reply-format';
      format.setAttribute('aria-label', 'File format');
      format.hidden = !connection().builtInTools?.includes('create_pdf');
      format.add(new Option('Markdown (.md)', 'md'));
      if (!format.hidden) format.add(new Option('PDF (.pdf)', 'pdf'));
      format.onchange = () => {
        input.value = `${input.value.trim().replace(/\.(md|pdf)$/i, '') || 'Draft'}.${format.value}`;
        input.setCustomValidity('');
      };
      const save = button('Save to team', async () => {
        const name = input.value.trim();
        if (!/^[^./\\][^/\\]*\.(md|pdf)$/i.test(name) || !name.toLowerCase().endsWith(`.${format.value}`) || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(name)) {
          input.setCustomValidity(`Choose a file name ending in .${format.value}, without folders.`);
          return input.reportValidity();
        }
        save.disabled = true;
        try {
          await navigate(async () => {
            await saveReply(team.id, name, text);
            if (save.isConnected) panel.close();
          });
        } finally { save.disabled = false; }
      }, 'primary');
      input.oninput = () => {
        input.setCustomValidity('');
        if (!format.hidden && /\.(md|pdf)$/i.test(input.value)) format.value = input.value.split('.').at(-1).toLowerCase();
      };
      const row = node('div', 'row');
      row.append(button('Cancel', () => panel.close()), save);
      body.append(node('p', 'hint', `Everyone in ${team.name} can see this new file in the shared folder. Existing files won't be replaced.`),
        format, input, node('pre', 'diff reply-content', text), row);
      input.focus();
      input.setSelectionRange(0, input.value.length - 3);
    }, 'save-team');
    share.hidden = team.files !== 'write';
    actions.append(share);
  }
  function switchProject(target) {
    const next = projects.find(p => p.id === target);
    if (target === projectId && !unavailable) {
      if (managed() && next?.unavailable) notice('Switch to Chat or another project before reconnecting this folder.');
      return;
    }
    if (managed()) {
      if (isTeam(next) && !next.linked) return join(next);
    }
    const id = last.has(target) ? last.get(target) : state?.items.find(item => item.projectId === target)?.id;
    return open(id ?? null, target);
  }
  function open(id, target) {
    return navigate(async () => {
      if (target !== projectId && !await discardEdits()) return;
      panel.close();
      if (target !== projectId || currentId !== id || unavailable) await activate(target, id);
    });
  }
  async function activate(target, id) {
    const next = projects.find(item => item.id === target);
    if (!next) return notice('Choose an assigned project first.');
    const changed = target !== projectId;
    const stored = savedId(id);
    const draft = id && id === currentId && !changed ? { ...snapshot(), projectId, mode: el('mode').value } : drafts.get(id);
    if (draft && draft.projectId !== target) throw new Error('This draft belongs to another project.');
    const active = managed() ? await call('openManagedSession', target, stored)
      : await call('openLocal', target, stored, !changed && editor.dirty());
    if (!projects.includes(next)) return;
    remember();
    drafts.delete(id);
    panel.close();
    projectId = target;
    currentId = id;
    last.set(target, id);
    el('search-chat').value = '';
    reset();
    if (managed()) {
      if (changed) setProject(active.localProject?.name ?? null);
      applyPolicy(active.session);
      if (changed) activateSpace(next);
      if (changed && project) void editor.show();
    } else {
      if (active.session) setProvider(active.session);
      if (changed || unavailable || active.unavailable) setProject(target && !active.unavailable ? next.name : null, active.git);
      setMode(project && draft ? draft.mode : 'chat');
    }
    unavailable = !!active.unavailable;
    restore(draft);
    active.turns.forEach((turn, index) => {
      question(turn.question, turn.files.map(path => ({ name: path.split('/').pop(), path })));
      if (!unavailable) for (const step of turn.activity || []) activity(step);
      const actions = answer(turn.answer, `${clock(turn.time)} / ${turn.statusOnly ? 'Approvals' : turn.model}`);
      if (managed()) teamAction(actions, turn.answer);
      if (provider && !unavailable) decorate(actions, index, turn.answer, turn.saved);
    });
    if (unavailable) notice('Project folder unavailable. Reopen the original folder to continue this session.');
    else if (managed() && !connection().model) notice('Choose an assigned model before sending.');
    else if (active.turns.some(turn => turn.files.length)) notice('Messages restored without file contents. Ask about the files again or reattach them.');
    el('title').textContent = active.turns[0]?.question.split('\n')[0].slice(0, 80) || 'New chat';
    renderProjects();
    await refresh();
    el('history').querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' });
    el('messages').scrollTop = el('messages').scrollHeight;
  }

  function board() {
    display('Session board', 'board-panel');
    if (!state.items.length) return body.append(node('p', 'hint', 'Send a message to create your first session.'));
    for (const stage of stages) {
      const lane = node('section', 'lane');
      const items = state.items.filter(item => item.stage === stage);
      lane.append(node('h3', '', `${stage} / ${items.length}`));
      for (const item of items) {
        const card = node('div', 'board-card');
        const select = node('select');
        select.setAttribute('aria-label', `Move ${item.name}`);
        select.append(...stages.map(value => new Option(value, value)));
        select.value = stage;
        select.onchange = safe(async () => {
          await call('sessionAction', item.id, 'stage', select.value);
          await refresh();
          board();
        });
        card.append(sessionButton(item), select);
        lane.append(card);
      }
      body.append(lane);
    }
  }
  bind('board', board);
  bind('saved', async () => {
    display('Saved replies');
    const saved = await call('savedReplies');
    for (const item of saved) {
      const control = button('', async () => {
        await open(item.id, state.items.find(entry => entry.id === item.id)?.projectId);
        if (state.current === item.id) el('thread').querySelectorAll('.answer')[item.index]?.scrollIntoView({ block: 'center' });
      }, 'saved-reply');
      control.append(node('strong', '', item.name), node('span', '', item.excerpt));
      body.append(control);
    }
    if (!saved.length) body.append(node('p', 'hint', 'Choose Save below a reply to keep it here.'));
  });
  bind('session-menu', () => {
    display('Session actions');
    const { id, name, pinned } = recent;
    const input = node('input', 'field');
    input.value = name;
    input.maxLength = 90;
    input.setAttribute('aria-label', 'Session title');
    const change = async (action, value) => {
      await call('sessionAction', id, action, value);
      panel.close();
      await refresh();
    };
    const row = node('div', 'row');
    row.append(input, button('Rename', () => change('rename', input.value), 'primary'));
    body.append(row, button(pinned ? 'Unpin session' : 'Pin session', () => change('pin')),
      button('Export as Markdown', async () => { if (await call('exportSession', id)) panel.close(); }),
      button('Delete session', async () => {
        if (!await ask('Delete session?', 'The conversation, saved replies and unsent draft will be deleted. Project files are unaffected.', 'Delete')) return;
        await call('sessionAction', id, 'delete');
        panel.close();
        drafts.delete(id);
        currentId = null;
        last.delete(projectId);
        reset();
        await refresh();
      }, 'error'));
    input.select();
  });

  bind('choose-model', async () => {
    let current = connection();
    if (!current || locked() || navigating || (current.direct && !state)) return;
    if (!current.direct && !projectId) return notice('Choose an assigned project first.');
    display('Choose model', 'model-panel');
    if (!current.direct) {
      const loading = node('p', 'hint', 'Checking assigned models...');
      body.append(loading);
      const policy = await call('refreshPolicy', projectId);
      if (connection()?.connection !== policy.connection || policy.space !== projectId) return;
      if (panel.open && !loading.isConnected) return;
      applyPolicy(policy);
      if (!panel.open || !loading.isConnected) return;
      loading.remove();
      current = policy;
    }
    modelPicker(current, state, call, button, async id => {
      if (connection() !== current) return;
      if (current.direct) {
        const next = await call('model', id);
        if (connection() !== current) return;
        setProvider(next);
      } else {
        const choice = current.models.find(m => m.id === id);
        if (!choice || current.space !== projectId) return;
        if (id !== current.model && current.fileConsent?.model) {
          current.fileConsent = await call('setFileApprovals', projectId, null);
          if (connection() !== current || current.space !== projectId) return;
        }
        choices.set(projectId, choice);
        if (!current.model) notice(current.notice || '');
        current.model = id;
        showManaged(current);
      }
      panel.close();
      el('prompt').focus();
    });
  });
  let stream = true;
  bind('options', () => {
    display('Personal settings');
    const label = node('label', 'row');
    const toggle = node('input');
    toggle.type = 'checkbox';
    toggle.checked = stream;
    toggle.onchange = () => { stream = toggle.checked; };
    label.append(toggle, 'Stream replies as they arrive');
    body.append(node('strong', '', provider.company), node('p', 'hint', `${provider.address} / ${provider.model}`), label,
      node('p', 'hint', 'Turn streaming off if your provider only supports full responses. Model discovery, tool calls and images depend on your provider.'),
      node('p', 'hint', state.persistent ? 'Local history is encrypted with this API key. You need the same key to reopen it. Attachment contents are not stored separately. The most recent 20 turns provide model context.' : 'No API key: session history is held in memory only.'),
      button('Update API key', () => { panel.close(); key(); }),
      button('Switch provider', () => { panel.close(); el('switch').click(); }));
  });
  bind('git', async () => {
    display('Git changes', 'reading');
    body.append(node('p', 'hint', 'Comparing project files with HEAD...'));
    const data = await call('changes');
    const diff = node('pre', 'diff');
    body.replaceChildren(node('strong', '', `${data.branch} / ${data.files.length} changes`));
    for (const file of data.files) body.append(button(`${file.status}   ${file.path}`, async () => {
      const text = await call('changes', file.path);
      diff.replaceChildren(...text.split('\n').map(line => node('div', line.startsWith('+') ? 'added' : line.startsWith('-') ? 'removed' : '', line || ' ')));
      diff.scrollIntoView({ block: 'start' });
    }));
    body.append(diff);
  });

  const approval = el('review');
  const decide = allowed => call('decide', review, allowed);
  bind('decline', () => decide(false));
  bind('approve', () => decide(true));
  bind('remember-command', () => decide('remember'));
  approval.oncancel = event => { event.preventDefault(); void decide(false); };
  function clearReview() {
    approval.close();
    review = undefined;
    for (const id of ['review-title', 'review-details', 'preview']) el(id).replaceChildren();
  }
  function request(data) {
    review = data.id;
    const write = data.text !== undefined;
    const target = data.path || data.query || (data.scope ? 'root folder' : data.project);
    el('review-title').textContent = data.service ? `Send ${data.name} to ${data.service}?` : `${data.name.replaceAll('_', ' ')}: ${target}`;
    let details;
    el('remember-command').hidden = data.scope !== 'execution' || !data.remember;
    if (data.scope === 'execution') {
      el('review-title').textContent = `${data.name.replaceAll('_', ' ')} / ${data.project}`;
      const effect = data.online
        ? data.name === 'web_search' ? 'Send this search to DuckDuckGo?' : 'Visit this site in a fresh online browser? Interactions can submit data or change the site.'
        : data.name === 'chrome' ? 'Open this project file in a fresh offline, read-only browser?'
          : data.scratch ? 'Run offline in the temporary workspace for this reply? Your computer’s folders and desktop are not shared.'
          : 'Run offline with full access to this project, including hidden files? Changes and deletions cannot be undone here.';
      const output = data.name === 'computer_use' ? 'Window details and, for vision models, a virtual desktop screenshot'
        : data.name === 'chrome' && data.arguments.screenshot ? 'Page text and, for vision models, a screenshot of the visible page' : 'Results';
      details = `${effect} ${output} go to ${el('model-title').textContent} via ${connection().company}.`;
      if (data.remember) details += ' Remembering this command allows the same arguments across chats until project, model or access changes, even if scripts change.';
    }
    else if (data.service === 'essentials' && data.name === 'web_search') details = 'Send these public search terms to a search provider through the Gateway? Results go to the model.';
    else if (data.service === 'essentials' && data.name === 'web_fetch') details = 'Request this public URL through the Gateway? Page text goes to the model.';
    else if (data.service) details = 'Allow once sends this request to the Gateway. If it needs human approval, review it separately in Approvals.';
    else if (write && data.scope === 'workspace') {
      el('review-title').textContent = `Save to team: ${target}`;
      details = `Everyone in ${data.project} can see this new shared file. Existing files won't be replaced. This does not publish it publicly.`;
    }
    else if (write) details = `This will write the proposed text in ${data.project}. Review it before allowing.`;
    else {
      const source = data.scope === 'workspace' ? `${data.project}: ${el('space-name').textContent}` : data.project;
      const what = data.name.startsWith('list_') ? 'the folder listing' : data.query ? 'matching lines and file names'
        : /\.pdf$/i.test(data.path) ? 'extracted PDF text' : 'file contents';
      details = `Share ${what} from ${source} with ${el('model-title').textContent} via ${connection().company} for this turn?`;
    }
    el('review-details').textContent = details;
    const preview = el('preview');
    preview.replaceChildren();
    if (data.service || data.scope === 'execution') preview.append(node('pre', '', JSON.stringify(data.arguments, null, 2)));
    if (data.before !== undefined) preview.append(node('b', '', 'Current file'), node('pre', '', data.before));
    if (write) preview.append(node('b', '', 'Proposed file'), node('pre', '', data.text));
    approval.showModal();
    el('decline').focus();
  }
  const modifier = navigator.platform.startsWith('Mac') ? 'Cmd' : 'Ctrl';
  el('new-shortcut').textContent = `${modifier} N`;
  el('key-shortcut').textContent = `${modifier} P`;
  bind('commands', () => {
    display('Commands');
    const search = node('input', 'field');
    search.setAttribute('aria-label', 'Find a command');
    search.placeholder = 'Find a command';
    const commands = [['New session', 'new-session', 'N']];
    if (!managed() || project) commands.push(['Attach files', 'attach']);
    if (managed() && project) commands.push(['Toggle workspace files', 'toggle']);
    if (managed()) commands.push(['Refresh projects', 'refresh'], ['Connections', 'connections'],
      ['Approvals', 'approvals'], ['Scheduled tasks', 'scheduled-tasks'], ['End Portal sign-in', 'end-portal']);
    if (!el('auto-approve').hidden) commands.push(['Auto-approve', 'auto-approve']);
    if (canPick()) {
      commands.push(['New local project', 'new-project']);
      commands.push(['Open a local project folder', 'pick-folder', 'O']);
      if (!managed()) commands.push(['Toggle workspace files', 'show-files']);
    }
    if (project || unavailable) commands.push(['Forget folder', 'unlink-folder']);
    if (connection()) commands.push(['Choose model', 'choose-model', 'K'], ['Switch provider', 'switch']);
    if (provider) commands.push(['Session board', 'board'], ['Saved replies', 'saved'], ['Settings', 'options']);
    if (provider && recent) commands.push(['Rename, pin, export or delete session', 'session-menu']);
    if (!el('git').hidden) commands.push(['Review Git changes', 'git']);
    if (!el('undo-edit').hidden) commands.push(['Undo last agent edit', 'undo-edit']);
    const results = node('div', 'command-list');
    const render = () => {
      const matching = commands.filter(([label]) => label.toLowerCase().includes(search.value.trim().toLowerCase()));
      results.replaceChildren(...matching.map(([label, id, shortcut]) => {
        const item = button(label, async () => {
          panel.close();
          if (id === 'end-portal') {
            await call('closePortal');
            notice('Private Portal sign-in ended. Your Gateway connection is unchanged.');
          } else el(id).click();
        });
        if (shortcut) item.append(node('kbd', '', `${modifier} ${shortcut}`));
        return item;
      }));
      if (!matching.length) results.append(node('p', 'hint', 'No matching commands.'));
    };
    search.oninput = render;
    search.onkeydown = event => {
      if (commitKey(event)) results.querySelector('button')?.click();
      if (event.key === 'ArrowDown') results.querySelector('button')?.focus();
    };
    results.onkeydown = event => {
      if (event.key === 'ArrowUp') (event.target.previousElementSibling || search).focus();
      if (event.key === 'ArrowDown') event.target.nextElementSibling?.focus();
    };
    render();
    body.append(search, results);
    search.focus();
  });
  window.addEventListener('beforeunload', event => { if (editor.dirty()) event.preventDefault(); });
  window.addEventListener('keydown', event => {
    if (locked() || navigating || document.querySelector('dialog[open]') || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    const command = { n: 'new-session', o: 'pick-folder', k: 'choose-model', p: 'commands' }[event.key.toLowerCase()];
    if (!command) return;
    if (command === 'choose-model' && !connection()) return;
    if (command === 'pick-folder' && !canPick()) return;
    event.preventDefault();
    el(command).click();
  });
  renderProjects();
  renderSessions();
  return {
    get stream() { return stream; },
    get automaticReads() { return hasLookups() && automaticReads; },
    get dirty() { return editor.dirty(); },
    get hasDrafts() { return drafts.size > 0; },
    get hasOtherProjectDrafts() { return [...drafts.values()].some(draft => draft.projectId && draft.projectId !== projectId); },
    get sessionId() { return savedId(currentId); },
    get projectId() { return project ? projectId : null; },
    get reasoningEffort() { return efforts.get(projectId)?.get(connection()?.model)?.level; },
    get navigating() { return navigating; },
    get unavailable() { return unavailable; },
    navigate,
    showSidebar,
    showRoot: () => project && editor.showRoot(),
    refreshEditor: () => editor.refresh(),
    applyPolicy,
    renderSessions,
    switchProject,
    async spaces(items, active) {
      projects = items;
      renderProjects();
      if (active && active.id !== projectId) {
        await activate(active.id, last.get(active.id) ?? null);
        return;
      }
      if (active) applyPolicy(await call('refreshPolicy', active.id));
      await refresh();
    },
    removeSpaces(ids) {
      for (const id of ids) {
        last.delete(id);
        choices.delete(id);
        efforts.delete(id);
      }
      for (const [key, draft] of drafts) if (ids.includes(draft.projectId)) drafts.delete(key);
      projects = projects.filter(p => !ids.includes(p.id));
      if (ids.includes(projectId)) {
        ticket++;
        panel.close();
        clearReview();
        currentId = projectId = null;
        setProject(null);
        state = recent = undefined;
        matches = [];
        el('search-chat').value = '';
        el('session-name').textContent = '';
        reset();
        const cleared = { ...connection(), space: null, model: null, models: [], services: [], notice: '' };
        update(cleared);
        showSession(cleared);
        renderSessions();
      }
      renderProjects();
    },
    async offline() {
      if (connection() || navigating) return;
      await navigate(async () => {
        const available = await call('projects');
        if (connection()) return;
        projects = [local, ...available];
        renderProjects();
      });
    },
    async start(value, updating) {
      if (updating) {
        drafts.clear();
        last.clear();
        currentId = projectId = null;
        setProject(null);
        unavailable = false;
        el('search-chat').value = '';
      } else {
        // After confirmed sign-in only Chat and the open offline project carry over.
        for (const [id, draft] of drafts) if (draft.projectId && draft.projectId !== projectId) drafts.delete(id);
        for (const id of last.keys()) if (id && id !== projectId) last.delete(id);
      }
      setProvider(value);
      projects = [local, ...await call('projects')];
      renderProjects();
      setMode('chat');
      await refresh();
    },
    stop() {
      ticket++;
      drafts.clear();
      last.clear();
      choices.clear();
      efforts.clear();
      showReasoning();
      currentId = projectId = null;
      unavailable = false;
      matches = [];
      projects = managed() ? [] : [local];
      provider = state = recent = undefined;
      setProject(null);
      panel.close();
      clearReview();
      body.replaceChildren();
      el('history').replaceChildren();
      el('search-chat').value = '';
      el('search-chat').replaceWith(el('search-chat'));
      el('model-title').textContent = '';
      el('undo-edit').title = '';
      el('session-name').textContent = '';
      el('choose-model').title = 'Choose model';
      renderProjects();
      void refresh().catch(e => notice(e.message));
    },
    async replied(actions, { sessionId, index, text }) {
      if (sessionId) {
        drafts.delete(currentId);
        currentId = sessionId;
        last.set(projectId, sessionId);
      }
      el('search-chat').value = '';
      if (managed()) teamAction(actions, text);
      await refresh();
      if (provider && recent && Number.isInteger(index)) decorate(actions, index, text);
    },
    event(data, pending) {
      if (data.approvalUpdates) {
        for (const {id, outcome, text} of data.approvalUpdates) {
          for (const row of el('thread').querySelectorAll(`[data-approval="${CSS.escape(id)}"]`)) {
            row.firstChild.textContent = row.firstChild.textContent.replace(/^[^:]+:/, `${outcome}:`);
            const old = row.nextElementSibling;
            if (old?.matches('.answer')) teamAction(answer(text, 'Approvals', old), text);
          }
        }
        return;
      }
      if (data.portalChanged) return safe(() => inbox.changed(data.problem))();
      if (data.undoFile) {
        el('undo-edit').title = data.undoFile;
        el('undo-edit').hidden = false;
      }
      if (data.review) request(data.review);
      if (data.reviewed && data.reviewed === review) clearReview();
      if (data.step) activity(data.step, pending);
    },
    newSession,
  };
}
