import { createEditor } from './editor.js';
import { Folder } from 'lucide';
import { el, icon, node, answer, question, connectionInfo, showSession, showReasoning, spaceIcon } from './view.js';
import { modelPicker } from './models.js';

const stages = ['Backlog', 'Active', 'Done'];
const clock = value => new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export function workbench({ call, ask, notice, attach, reset, connection, update, key, snapshot, restore, activateSpace, locked }) {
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
  const wide = matchMedia('(min-width: 1200px)');
  let sidebar = true;
  function layout() {
    const visible = sidebar && (!managed() || wide.matches || el('editor').hidden);
    el('sidebar').hidden = !visible;
    el('toggle').setAttribute('aria-expanded', String(visible));
  }
  wide.onchange = layout;
  const editor = createEditor({ host: el('editor'), call, ask, notice, attach,
    visibility(visible) {
      el('show-files').setAttribute('aria-expanded', String(visible));
      el('local-project').setAttribute('aria-expanded', String(visible));
      layout();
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
    sidebar = visible;
    if (visible && managed() && !wide.matches && !el('editor').hidden) editor.hide();
    else layout();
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
  function display(title, cls = '') {
    el('panel-title').textContent = title;
    panel.className = cls;
    body.replaceChildren();
    if (!panel.open) panel.showModal();
  }
  panel.querySelector('button').onclick = () => panel.close();
  panel.onclose = () => { if (!panel.open) body.replaceChildren(); };

  function setMode(mode) {
    el('mode').value = mode;
    el('mode-name').textContent = el('mode').selectedOptions[0].textContent;
    el('mode-picker').dataset.mode = mode;
    if (provider) el('empty-help').textContent = project
      ? 'Ask about saved files and PDFs in your local project. No attachment needed.'
      : 'Ask a question, attach files or open a local project to chat about its files.';
    el('privacy').textContent = !provider ? 'Files and drafts stay on this device until you connect and send.'
      : mode === 'chat' && project ? `Chat goes to ${provider.company}. You approve each local file request.`
      : mode === 'chat' ? `Chat and attachments go to ${provider.company}. No folder access.`
      : mode === 'agent' ? 'Review each folder action before sharing or changing files.' : 'Read-only plan. Review each request before sharing project data.';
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
  const canPick = () => !managed() || (!!projectId && projectId === connection().space);
  const pick = (name = null) => navigate(async () => {
    const target = projectId, account = connection()?.connection;
    const current = () => target === projectId && account === connection()?.connection;
    if (!canPick() || !await discardEdits() || !current()) return false;
    if (managed()) {
      const info = await call('linkFolder', target, name);
      if (!info || !current()) return false;
      // A local folder changes neither the Gateway conversation nor its draft.
      setProject(info.name);
      renderHome();
    } else {
      const id = await call('pickFolder', name);
      if (!id || !current()) return false;
      const available = await call('projects');
      if (!current()) return false;
      projects = [local, ...available];
      if (id !== projectId || unavailable) await activate(id, last.get(id) ?? null);
      else renderProjects();
    }
    await editor.show();
    return true;
  });
  el('editor').addEventListener('pickfolder', safe(() => pick()));
  bind('pick-folder', () => pick());
  bind('new-project', () => {
    if (!canPick() || locked() || navigating) return;
    display('New local project', 'project-panel');
    const label = node('label', '', 'Project name');
    const input = node('input', 'field');
    label.htmlFor = input.id = 'project-name';
    input.maxLength = 255;
    input.autocomplete = 'off';
    input.spellcheck = false;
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
      await pick(name);
    }, 'primary');
    create.id = 'create-project';
    input.oninput = () => { error.textContent = ''; };
    input.onkeydown = event => { if (event.key === 'Enter' && !event.isComposing) create.click(); };
    const row = node('div', 'row');
    row.append(button('Cancel', () => panel.close(), 'outlined'), create);
    body.append(node('p', 'hint', managed()
      ? 'The new folder stays on this device. This workspace remembers it until you disconnect. Nothing is uploaded.'
      : 'Choose where to create a new folder on this device.'), label, input, error, row);
    input.focus();
  });
  bind('unlink-folder', () => navigate(async () => {
    const target = projectId;
    if (!managed() || !canPick() || !project || !await discardEdits() || target !== projectId) return;
    await call('unlinkFolder', target);
    if (target !== projectId || !managed()) return;
    setProject(null);
    renderHome();
  }));
  const toggleEditor = async () => {
    if (!canPick() || navigating || locked()) return;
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
    if (home.hidden) return;
    const teams = projects.filter(item => item.kind === 'flatcrate');
    const active = projects.find(item => item.id === projectId);
    if (teams.length) {
      count.hidden = false;
      count.textContent = `${teams.length} ${teams.length === 1 ? 'team' : 'teams'}`;
    }
    el('empty-help').textContent = !active ? 'Choose a project to start.'
      : active.id === 'personal' ? 'You are in your personal workspace.'
      : active.files === 'read' ? `You are working in ${active.name}. Shared files are read only.`
      : `You are working in ${active.name}. Uploads here are shared with the team.`;
    const tools = connection().models.find(model => model.id === connection().model)?.tools;
    const scope = active?.id === 'personal' ? 'personal' : 'shared';
    if (active) home.append(node('p', '', tools
      ? `Ask about ${scope} files${project ? ' and your local project' : ''}, including PDFs. No attachment needed.`
      : 'Choose a model marked Tools to ask about files and PDFs without attaching them.'));
    const sharing = tools ? 'You approve each file request from the model.' : 'Attach a workspace file or quote text to share it with the model.';
    el('privacy').textContent = !active ? 'Choose a workspace to chat.'
      : `${project ? 'Saving locally does not upload files. ' : ''}${sharing}`;
    if (teams.length && (!active || active.id === 'personal')) {
      const list = node('div', 'team-shortcuts');
      list.setAttribute('role', 'group');
      list.setAttribute('aria-label', 'Assigned FlatCrates');
      for (const team of teams) {
        const item = button('', () => switchProject(team.id), 'outlined');
        item.title = `Open FlatCrate: ${team.name}`;
        item.value = team.id;
        item.append(spaceIcon(team), node('span', 'clip', team.name));
        list.append(item);
      }
      home.append(node('strong', '', 'Open a team FlatCrate for shared files and tools'), list);
    }
    if (active && (active.id !== 'personal' || !teams.length || connection().services.length)) {
      home.append(node('p', 'hint', connectionInfo(connection())));
    }
    home.append(button('Connections and account setup', () => el('connections').click()));
  }

  function renderProjects() {
    renderHome();
    const actions = el('project-actions');
    const heading = el(managed() ? 'local-heading' : 'projects-heading');
    if (actions.parentNode !== heading) heading.append(actions);
    el('local-projects').hidden = !managed() || !projectId;
    const list = el('projects');
    const seen = new Map();
    list.replaceChildren(...projects.map(space => {
      const { name, id, kind } = space;
      const count = managed() ? 1 : (seen.get(name) || 0) + 1;
      seen.set(name, count);
      const label = count > 1 ? `${name} (${count})` : name;
      const item = button('', () => switchProject(id), 'project-entry');
      item.value = id || '';
      item.title = label;
      item.setAttribute('aria-current', String(id === projectId));
      item.append(managed() ? spaceIcon(space) : icon(Folder), node('span', 'clip', label));
      if (kind === 'flatcrate') item.append(node('small', 'crate-label', 'FlatCrate'));
      return item;
    }));
    if (!projects.length) list.append(node('p', 'hint', 'No assigned workspaces.'));
    list.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' });
  }

  function remember() {
    if (managed() && !projectId) return;
    const draft = snapshot();
    let id = currentId;
    if (draft.text || draft.files.length) {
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
    const name = draft.text.trim().split('\n')[0].slice(0, 90) || draft.files[0]?.name || 'Untitled session';
    return { id, projectId, name, draft: !!(draft.text || draft.files.length) };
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
      for (const item of items) list.append(sessionButton(item.id === currentId ? { ...item, draft: !!(active.text || active.files.length) } : item));
    }
    if (!list.childElementCount) list.append(node('p', 'hint', 'No sessions match.'));
  }
  el('prompt').oninput = () => {
    const row = el('history').querySelector('[aria-current=true]');
    if (!row || el('search-chat').value) return renderSessions();
    const draft = snapshot();
    labelSession(row, recent ? { ...recent, draft: !!(draft.text || draft.files.length) } : draftItem(currentId, draft));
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
    await call('undoEdit');
    el('undo-edit').hidden = true;
    await editor.refresh();
    notice(`Restored ${file}.`);
  });

  function activity(step) {
    const scope = managed() && !step.name.includes('workspace') ? 'local project / ' : '';
    const label = step.name.replaceAll('_', ' ');
    const line = node('div', 'activity', `${step.outcome}: ${scope}${label} / ${step.target || 'root folder'}`);
    if (provider && step.outcome === 'Completed' && ['read_file', 'create_file', 'edit_file'].includes(step.name)) {
      line.append(button('View', () => editor.open(step.target)));
    }
    el('thread').append(line);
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
  function switchProject(target) {
    if (target === projectId && !unavailable) return;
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
    const active = managed() ? await call('openManagedSession', target, stored) : await call('openLocal', target, stored);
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
      if (provider && !unavailable) for (const step of turn.activity) activity(step);
      const actions = answer(turn.answer, `${clock(turn.time)} / ${turn.model}`);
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
    if (data.service) details = 'Review the exact request. Company approval may also be required.';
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
    if (data.service) preview.append(node('pre', '', JSON.stringify(data.arguments, null, 2)));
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
    const commands = [['New session', 'new-session', 'N'], ['Attach files', 'attach']];
    if (managed()) commands.push(['Toggle workspace files', 'toggle'], ['Refresh projects', 'refresh'], ['Connections', 'connections']);
    if (canPick()) {
      commands.push(['New local project', 'new-project']);
      commands.push(['Open a local project folder', 'pick-folder', 'O']);
      if (!managed() || project) commands.push([el('editor').hidden ? 'Show local files' : 'Hide local files', managed() ? 'local-project' : 'show-files']);
      if (managed() && project) commands.push(['Close local project', 'unlink-folder']);
    }
    if (connection()) commands.push(['Choose model', 'choose-model', 'K'], ['Switch provider', 'switch']);
    if (provider) commands.push(['Session board', 'board'], ['Saved replies', 'saved'], ['Settings', 'options']);
    if (provider && recent) commands.push(['Rename, pin, export or delete session', 'session-menu']);
    if (!el('git').hidden) commands.push(['Review Git changes', 'git']);
    if (!el('undo-edit').hidden) commands.push(['Undo last agent edit', 'undo-edit']);
    const results = node('div', 'command-list');
    const render = () => {
      const matching = commands.filter(([label]) => label.toLowerCase().includes(search.value.trim().toLowerCase()));
      results.replaceChildren(...matching.map(([label, id, shortcut]) => {
        const item = button(label, () => { panel.close(); el(id).click(); });
        if (shortcut) item.append(node('kbd', '', `${modifier} ${shortcut}`));
        return item;
      }));
      if (!matching.length) results.append(node('p', 'hint', 'No matching commands.'));
    };
    search.oninput = render;
    search.onkeydown = event => {
      if (event.key === 'Enter' && !event.isComposing) results.querySelector('button')?.click();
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
    get dirty() { return editor.dirty(); },
    get hasDrafts() { return drafts.size > 0; },
    get sessionId() { return savedId(currentId); },
    get reasoningEffort() { return efforts.get(projectId)?.get(connection()?.model)?.level; },
    get navigating() { return navigating; },
    get unavailable() { return unavailable; },
    navigate,
    showSidebar,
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
    async start(value, updating) {
      if (updating) {
        drafts.clear();
        last.clear();
        currentId = null;
        if (unavailable) projectId = null;
        unavailable = false;
        el('search-chat').value = '';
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
      await refresh();
      if (provider && recent && Number.isInteger(index)) decorate(actions, index, text);
    },
    event(data) {
      if (data.undoFile) {
        el('undo-edit').title = data.undoFile;
        el('undo-edit').hidden = false;
      }
      if (data.review) request(data.review);
      if (data.reviewed && data.reviewed === review) clearReview();
      if (data.step) {
        activity(data.step);
        if (['edit_file', 'create_file'].includes(data.step.name) && data.step.outcome === 'Completed') void editor.refresh();
      }
    },
    newSession,
  };
}
