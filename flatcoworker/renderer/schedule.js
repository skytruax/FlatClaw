import { CalendarClock, ShieldCheck } from 'lucide';
import { el, icon, node } from './view.js';

const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const date = ms => new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const pad = n => String(n).padStart(2, '0');
const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function field(parent, title, id, value, type = 'text') {
  const input = node(Array.isArray(type) ? 'select' : type === 'textarea' ? 'textarea' : 'input', 'field');
  input.id = `task-${id}`;
  const label = node('label', 'schedule-field', title);
  if (Array.isArray(type)) for (const [key, text] of type) input.add(new Option(text, key));
  else if (type !== 'textarea') input.type = type;
  input.value = value;
  input.required = true;
  label.append(input);
  parent.append(label);
  return input;
}

function frequencyEditor(form, task) {
  const f = task?.frequency ?? { kind: 'daily', hour: 9, minute: 0 };
  const kind = field(form, 'Repeat', 'repeat', f.kind, [
    ['once', 'Once'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly'],
    ['every', 'Interval'], ['custom', 'Custom schedule'],
  ]);
  const fields = node('div', 'schedule-fields');
  form.append(fields);
  let read;
  function render() {
    fields.replaceChildren();
    const period = kind.value;
    if (period === 'once') {
      const at = new Date(f.at || Date.now() + 3600000);
      const local = `${at.getFullYear()}-${pad(at.getMonth()+1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
      const input = field(fields, `Date and time (${localZone})`, 'at', local, 'datetime-local');
      fields.append(node('small', 'hint', 'After it runs, the task stays in the list so you can review its history.'));
      read = () => {
        const time = new Date(input.value);
        if (!(time.getTime() > Date.now())) throw new Error('Choose a time in the future.');
        return { frequency: { kind: period, at: time.toISOString() } };
      };
      return;
    }
    if (period === 'every') {
      const n = field(fields, 'Every', 'interval', f.n ?? 1, 'number');
      n.min = 1;
      const unit = field(fields, 'Units', 'unit', f.unit ?? 'hours', [['minutes', 'Minutes'], ['hours', 'Hours']]);
      read = () => ({ frequency: { kind: period, n: Number(n.value), unit: unit.value } });
      return;
    }
    const zone = field(fields, 'Time zone', 'timezone', task?.schedule.tz ?? localZone);
    const expression = period === 'custom' && field(fields, 'Cron expression (5 fields)', 'expr', f.expr || '0 9 * * 1-5');
    const time = !expression && field(fields, 'Time', 'time', `${pad(f.hour ?? 9)}:${pad(f.minute ?? 0)}`, 'time');
    const day = period === 'monthly' && field(fields, 'Day of month', 'day', f.day ?? 1, 'number');
    if (day) { day.min = 1; day.max = 31; }
    if (period === 'weekly') {
      const week = node('div', 'row');
      days.forEach((title, i) => {
        const label = node('label', 'schedule-field', title);
        const box = node('input');
        box.type = 'checkbox';
        box.value = i;
        box.checked = (f.days || [1,2,3,4,5]).includes(i);
        label.append(box);
        week.append(label);
      });
      fields.append(week);
    }
    read = () => {
      const timezone = zone.value.trim();
      try { new Intl.DateTimeFormat('en', { timeZone: timezone }); }
      catch (error) { if (error instanceof RangeError) throw new Error('Use a time zone such as America/New_York.'); throw error; }
      if (expression) return { timezone, frequency: { kind: period, expr: expression.value } };
      const [hour, minute] = time.value.split(':').map(Number);
      const frequency = { kind: period, hour, minute };
      if (day) frequency.day = Number(day.value);
      if (period === 'weekly') {
        frequency.days = [...fields.querySelectorAll(':checked')].map(e => Number(e.value));
        if (!frequency.days.length) throw new Error('Select at least one day.');
      }
      return { frequency, timezone };
    };
  }
  kind.onchange = render;
  render();
  return () => read();
}

export function agentPanels({ panel, body, button, call, ask, display, connection, locked }) {
  // Only lock the current view, never the shared dialog body. Closing or
  // replacing it must detach pending responses, including failures.
  let view;
  function show(title) {
    display(title, 'schedule-panel');
    panel.scrollTop = 0;
    view = node('div', 'schedule-fields');
    body.append(view);
  }
  async function request(action, id, data, done) {
    const current = view;
    const account = connection()?.connection;
    const active = () => current.isConnected && panel.open && connection()?.connection === account;
    if (current.inert || locked() || !account || !active()) return;
    const status = node('div', 'hint', ['approvals', 'list', 'runs', 'history'].includes(action) ? 'Loading from Gateway...' : 'Sending to Gateway...');
    status.setAttribute('role', 'status');
    current.prepend(status);
    current.inert = true;
    let reply;
    try {
      if (action === 'approvals') reply = await call('approvalList');
      else if (action === 'decision') reply = await call('approvalDecision', id, data);
      else reply = await call('scheduledTasks', action, id, data);
      if (active() && reply.memberPage === true && (action === 'list' || action === 'approvals')) {
        await call('openMemberPage', action);
        if (active()) panel.close();
        return;
      }
    } catch (error) {
      if (active()) {
        status.className = 'error';
        status.textContent = error.message;
        panel.scrollTop = 0;
      }
      return;
    } finally {
      current.inert = false;
    }
    if (!active()) return;
    status.remove();
    return done(reply);
  }
  function transcript(task, run) {
    show('Run transcript');
    view.append(button('Run history', () => history(task)), node('strong', '', task.name), node('small', '', date(run.ts)));
    return request('history', task.id, run.runId, ({ messages, truncated }) => {
      if (!messages.length) view.append(node('p', 'hint', 'This run has no visible messages.'));
      for (const message of messages) {
        const row = node('article', 'schedule-card');
        row.append(node('b', '', message.role === 'assistant' ? 'Agent' : 'You'), node('div', 'schedule-note', message.text));
        view.append(row);
      }
      if (truncated) view.append(node('p', 'hint', 'Only part of this transcript is shown.'));
    });
  }
  function history(task) {
    show('Run history');
    view.append(button('All tasks', () => list()), node('strong', '', task.name));
    return request('runs', task.id, null, ({ runs }) => {
      if (!runs.length) view.append(node('p', 'hint', 'No completed runs yet.'));
      for (const run of runs) {
        const row = node('article', 'schedule-card');
        row.append(node('b', '', `${date(run.ts)} / ${run.status || 'Pending'}`),
          node('div', 'schedule-note', run.error || run.summary || 'No summary.'));
        if (run.sessionKey && run.runId) row.append(button('View transcript', () => transcript(task, run)));
        view.append(row);
      }
    });
  }
  function edit(task) {
    show(task ? 'Edit scheduled task' : 'New scheduled task');
    const form = node('form', 'schedule-fields');
    view.append(form);
    const name = field(form, 'Name', 'name', task?.name || '');
    name.maxLength = 200;
    const instruction = field(form, 'What should your agent do?', 'instruction', task?.instruction || '', 'textarea');
    instruction.maxLength = 32000;
    instruction.rows = 4;
    const frequency = frequencyEditor(form, task);
    const thinking = field(form, 'Thinking', 'thinking', task?.thinking || 'medium', ['off','low','medium','high'].map(t => [t, t]));
    const delivery = node('label', 'row');
    const announce = node('input');
    announce.type = 'checkbox';
    announce.checked = !!task?.announce;
    delivery.append(announce, 'Announce the result to the configured destination');
    const actions = node('div', 'row');
    const submit = node('button', 'primary', task ? 'Save changes' : 'Schedule task');
    submit.id = 'task-save';
    actions.append(button('Cancel', () => list()), submit);
    form.append(delivery, node('p', 'hint', 'Runs on your Gateway, not in this project. Local files and desktop approvals are not available.'), actions);
    form.onsubmit = event => {
      event.preventDefault();
      body.querySelectorAll('.error').forEach(e => e.remove());
      try {
        const values = { name: name.value.trim(), instruction: instruction.value.trim(), ...frequency(), announce: announce.checked };
        if (!values.name || !values.instruction) throw new Error('Enter a name and instructions.');
        if (thinking.value) values.thinking = thinking.value;
        void request(task ? 'edit' : 'create', task?.id ?? null, values, () => list('Task saved.'));
      } catch (error) { actions.before(node('p', 'error', error.message)); }
    };
    name.focus();
  }
  function card(task) {
    const finished = task.oneOff && !task.enabled && task.lastRunStatus === 'ok' && Date.parse(task.schedule.at) <= Date.now();
    const entry = node('article', 'schedule-card');
    const actions = node('div', 'row');
    const toggle = () => request('edit', task.id, { enabled: !task.enabled }, () => list());
    const run = async () => {
      if (await ask('Run now?', `Queue ${task.name} on the Gateway?`, 'Run now') && entry.isConnected) {
        return request('run', task.id, null, result => list(result.enqueued ? 'Run queued.' : result.ran ? 'Task ran.' : result.reason || 'Run not started.'));
      }
    };
    const remove = async () => {
      if (await ask('Delete scheduled task?', `Remove ${task.name} from the Gateway? This cannot be undone.`, 'Delete') && entry.isConnected) {
        return request('delete', task.id, null, () => list('Task deleted.'));
      }
    };
    actions.append(button('Edit', () => edit(task)));
    if (!finished) actions.append(button(task.enabled ? 'Pause' : 'Resume', toggle));
    actions.append(button('Run now', run), button('History', () => history(task)), button('Delete', remove));
    entry.append(node('b', '', task.name), node('div', 'schedule-note', task.instruction),
      node('small', '', [task.scheduleSummary, finished ? 'Completed' : !task.enabled ? 'Paused' : task.nextRunAtMs && `Next: ${date(task.nextRunAtMs)}`,
        task.lastRunStatus && `Last: ${task.lastRunStatus}`].filter(Boolean).join(' / ')), actions);
    return entry;
  }
  function list(message) {
    if (locked() || !connection() || connection().direct) return;
    show('Scheduled tasks');
    const top = node('div', 'row');
    const add = button('New scheduled task', () => edit(), 'primary');
    add.id = 'task-new';
    top.append(button('Refresh', () => list()));
    view.append(node('p', 'hint', `Your agent runs these tasks for ${connection().user}, even when FlatCoworker is closed. It cannot access your local project files.`), top);
    if (message) view.append(node('b', '', message));
    return request('list', null, null, ({ tasks }) => {
      top.prepend(add);
      if (!tasks.length) view.append(node('p', 'hint', 'No scheduled tasks yet.'));
      for (const task of tasks) view.append(card(task));
    });
  }
  const outcomes = {
    done: 'Completed', approved: 'Approved, execution not confirmed', denied: 'Denied', expired: 'Expired',
    failed: 'Failed or unconfirmed. Check the service before taking further action.',
    busy: 'A decision is being processed. Refresh to check its status.',
  };
  function receipt(parent, summary) {
    if (!summary) return;
    const match = summary.match(/^Created Jira issue \[([^\]]+)\]\((https:\/\/[^)]+)\)\.$/);
    if (match) parent.append(button(`Open ${match[1]}`, () => call('openLink', match[2]), 'outlined'));
  }
  let inboxView, focus;
  async function decide(row, item, decision) {
    if (!row.isConnected || !panel.open || view.inert || locked()) return;
    const actions = row.querySelector('.row');
    for (const control of actions.children) control.disabled = true;
    await request('decision', item.handle, decision, reply => approvals(null, reply));
  }
  function approvals(reference = null, result = null) {
    if (locked() || !connection() || connection().direct) return;
    show('Approvals');
    focus = reference;
    inboxView = view;
    const top = node('div', 'row');
    top.append(button('Refresh', () => approvals()));
    view.append(node('p', 'hint', `Requests for ${connection().user} across projects. Approving allows the service to carry out the action.`), top);
    if (result) {
      const status = node('b', '', `${result.alreadyResolved ? 'Already resolved: ' : ''}${result.reason ?? outcomes[result.decision]}`);
      status.setAttribute('role', 'status');
      view.append(status);
      receipt(view, result.executionSummary);
      if (result.output) view.append(node('pre', 'schedule-note', result.output));
    }
    return request('approvals', null, null, ({ pending, resolved, incomplete, truncated, signedIn, warning, savedUntil }) => {
      if (warning) view.append(node('p', 'error', warning));
      if (signedIn) {
        top.append(button('End Portal sign-in', async () => {
          const target = view;
          await call('closePortal');
          if (target.isConnected && panel.open) await approvals();
        }));
        view.append(node('small', 'hint', savedUntil ? `Signed in until ${date(savedUntil)}.` : 'Signed in until you quit. The system keychain was unavailable.'));
      } else {
        top.prepend(button('Sign in to Approvals', () => call('openApprovals', reference), 'primary'));
        view.append(node('small', 'hint', 'Sign in with your Portal account to approve or deny here. Sign-in lasts up to 30 days on this device. Signing in does not approve anything.'));
      }
      if (incomplete) view.append(node('p', 'error', 'Some requests could not be loaded. Refresh to try again.'));
      if (truncated) view.append(node('p', 'hint', 'Showing up to 50 recent entries per section. Open Portal for the full list.'));
      let target;
      for (const [heading, items] of [['Pending', pending], ['Recent decisions', resolved]]) {
        view.append(node('strong', '', `${heading} (${items.length})`));
        if (!items.length) view.append(node('p', 'hint', incomplete ? 'List unavailable or incomplete.' : `No ${heading === 'Pending' ? 'pending requests' : 'recent decisions'}.`));
        for (const item of items) {
          const row = node('article', 'schedule-card');
          if (reference && item.reference === reference) target = row;
          const source = item.source === 'gateway' ? 'Gateway' : 'Agent';
          row.append(node('b', '', `${item.service.replaceAll('_', ' ')} / ${source}`), node('small', 'hint', date(item.at)));
          if (item.reference) row.append(node('code', '', item.reference));
          if (item.decision) {
            row.append(node('span', '', `Status: ${item.reason ?? outcomes[item.decision]}`));
            receipt(row, item.executionSummary);
          } else if (signedIn && item.handle) {
            if (item.title) row.append(node('strong', '', item.title));
            if (item.tool) row.append(node('code', '', item.tool));
            if (item.requester) row.append(node('small', 'hint', `Requested by ${item.requester}`));
            for (const reason of item.reasons || []) row.append(node('small', 'hint', reason));
            if (item.details) row.append(node('pre', 'schedule-note', item.details));
            const actions = node('div', 'row');
            actions.append(button('Deny', () => decide(row, item, 'denied'), 'outlined deny-request'),
              button('Approve', () => decide(row, item, 'approved'), 'primary approve-request'));
            row.append(actions);
          }
          else row.append(button(item.reference ? 'Review request' : 'Review agent inbox', () => call('openApprovals', item.reference ?? null), 'outlined'));
          view.append(row);
        }
      }
      if (target) { target.tabIndex = -1; target.focus(); target.scrollIntoView({block:'nearest'}); }
      else if (reference) top.after(node('p', 'hint', 'This request is not in the recent list. Refresh to check again.'));
      if (reference && !signedIn && !warning) return call('openApprovals', reference);
    });
  }
  const area = node('div', 'agent-actions');
  area.setAttribute('role', 'group');
  area.setAttribute('aria-label', 'My agent');
  const inbox = button('Approvals', () => approvals());
  inbox.id = 'approvals';
  inbox.setAttribute('aria-haspopup', 'dialog');
  inbox.prepend(icon(ShieldCheck));
  const open = button('Scheduled tasks', () => list());
  open.id = 'scheduled-tasks';
  open.setAttribute('aria-haspopup', 'dialog');
  open.prepend(icon(CalendarClock));
  area.append(inbox, open);
  el('rail').querySelector('.sessions-heading').before(area);
  return { approvals, changed(problem) {
    if (!panel.open || !inboxView?.isConnected || inboxView !== view) return;
    if (problem) view.prepend(node('p', 'error', problem));
    else return approvals(focus);
  } };
}
