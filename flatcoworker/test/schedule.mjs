import assert from 'node:assert/strict';
import { test } from 'node:test';
import { start } from './server.mjs';
import { openDesktop } from './window.mjs';

test('Linux scheduled tasks: account CRUD, queued runs, read-only history and stale requests', async t => {
  const { js, click, fill, content, waitFor } = await openDesktop(t);
  const gateway = await start(t);
  const base = '/scheduled-tasks', job = `${base}/job-1`;
  const runId = 'cron:job-1:1797872598493:cron-slot-v1.abc_xyz';
  const run = { runId, sessionKey: 'agent:one:cron:job-1:run:session-1', ts: Date.now(),
    status: 'ok', summary: 'Run complete.' };
  const calls = [];
  let task, hold, rejectEdit, wrongRun;
  gateway.schedule = async (req, respond) => {
    calls.push(req);
    const { method, route, body } = req;
    if (hold) {
      const pending = hold;
      hold = null;
      await pending.promise;
      return respond({ error: 'stale failure' }, 503);
    }
    if (method === 'GET' && route === base) return respond({ tasks: task ? [task] : [] });
    if (method === 'POST' && route === base) {
      task = { ...JSON.parse(body), id: 'job-1', enabled: true, schedule: { kind: 'every', everyMs: 120000 }, scheduleSummary: 'Every 2 minutes' };
      return respond({ task });
    }
    if (method === 'PATCH' && route === job) {
      if (rejectEdit) return respond({ error: 'private diagnostic' }, 409);
      Object.assign(task, JSON.parse(body));
      return respond({ task });
    }
    if (method === 'POST' && route === `${job}/run`) return respond({ ok: true, ran: false, enqueued: true });
    if (method === 'GET' && route === `${job}/runs`) return respond({ runs: [run] });
    if (method === 'GET' && route === `${job}/runs/${runId}`) {
      return respond({ runId: wrongRun ? 'unrelated' : runId, messages: [{ role: 'assistant', text: 'Result <img src=x>' }], truncated: false });
    }
    if (method === 'DELETE' && route === job) {
      task = null;
      return respond({ ok: true, removed: true });
    }
    return respond({ error: 'Unexpected scheduler request' }, 404);
  };

  // Wait for the requested view, not just for a button remaining from the previous request.
  const ready = text => waitFor(() => js(($, text) => {
    const body = $('#panel[open] #panel-body');
    return !!body && !body.inert && !body.querySelector('[inert]') && body.textContent.includes(text);
  }, text));
  const action = label => js(($, label) => {
    const control = [...$('#panel-body').querySelectorAll('button')].find(b => b.textContent === label);
    if (!control || control.disabled || control.closest('[inert]')) throw new Error(`Action unavailable: ${label}`);
    control.click();
  }, label);
  const confirm = async () => {
    await waitFor(() => js($ => !!$('#popup[open] #buttons .primary')));
    await click('#popup #buttons .primary');
  };
  await fill('#address', gateway.address);
  await fill('#key', gateway.key);
  await click('#sign-in');
  await waitFor(() => js($ => !$('#welcome').open && !$('#desk').inert && !$('#switch').disabled));
  await click('#scheduled-tasks');
  await ready('No scheduled tasks yet.');
  await click('#task-new');
  await fill('#task-name', 'Weekly notes');
  await fill('#task-instruction', 'List the open items.');
  await fill('#task-repeat', 'every');
  await fill('#task-interval', '2');
  await fill('#task-unit', 'minutes');
  await click('#task-save');
  await ready('Every 2 minutes');
  assert.deepEqual(JSON.parse(calls[1].body), { name: 'Weekly notes', instruction: 'List the open items.',
    frequency: { kind: 'every', n: 2, unit: 'minutes' }, thinking: 'medium', announce: false });
  await action('Pause');
  await ready('Paused');
  assert.equal(task.enabled, false);
  await action('Resume');
  await ready('Pause');
  assert.equal(task.enabled, true);
  await action('Edit');
  await fill('#task-name', 'Revised notes');
  rejectEdit = true;
  await click('#task-save');
  await ready('Refresh before trying again');
  assert.equal(await js($ => $('#task-name').value), 'Revised notes');
  assert.doesNotMatch(await content('#panel-body'), /private diagnostic/);
  rejectEdit = false;
  await click('#task-save');
  await ready('Revised notes');
  await action('Run now');
  await confirm();
  await ready('Run queued.');
  assert.equal(calls.find(c => c.route === `${job}/run`).body, '{}');
  await action('History');
  await ready('Run complete.');
  wrongRun = true;
  await action('View transcript');
  await waitFor(() => js($ => !!$('#panel .error')));
  assert.doesNotMatch(await content('#panel-body'), /Result/);
  wrongRun = false;
  await action('Run history');
  await ready('Run complete.');
  await action('View transcript');
  await ready('Result <img src=x>');
  assert(await js($ => !$('#panel-body img, #panel-body textarea, #panel-body a')));
  await action('Run history');
  await ready('Run complete.');
  await action('All tasks');
  await ready('Revised notes');

  const pending = hold = Promise.withResolvers();
  try {
    await action('Refresh');
    await waitFor(() => !hold);
    await click('#panel .panel-top button');
    await click('#commands');
    assert(await js($ => !$('#panel-body').inert && !!$('#panel-body input[aria-label="Find a command"]')));
  } finally { pending.resolve(); }
  await click('#panel .panel-top button');
  await click('#scheduled-tasks');
  await ready('Revised notes');
  assert(await js($ => !$('#panel .error') && $('#banner').hidden));
  await action('Delete');
  await confirm();
  await ready('No scheduled tasks yet.');
  assert.equal(task, null);
  assert.equal(calls.filter(c => c.method === 'DELETE').length, 1);
  assert.equal(calls.filter(c => c.route === `${job}/run`).length, 1);
  for (const req of calls) {
    assert.equal(req.scope, undefined);
    assert.equal(req.query, '');
    if (req.method === 'POST' || req.method === 'PATCH') assert.equal(req.type, 'application/json');
    else assert.equal(req.body, '');
    assert.doesNotMatch(req.body, /targetUserId|agentId|sessionKey/);
  }
  assert.deepEqual(gateway.completions, []);
});
