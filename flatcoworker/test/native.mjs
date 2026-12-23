import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, readFile, rmdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { test } from 'node:test';
import { start } from './server.mjs';
import { openDesktop, pickFirstFolder } from './window.mjs';
import { publicMcp } from './public-mcp.mjs';

const fileTools = ['list_workspace_files', 'read_workspace_file', 'list_files', 'read_file', 'search_files', 'create_file', 'edit_file'];

test('reply links open in the default browser only on user activation', async t => {
  const { js, waitFor, click, activate, opened, fill, navigation } = await openDesktop(t, { captureLinks: true });
  const gateway = await start(t);
  const meeting = 'https://meet.example/view/demo?t=441.29&lang=en#notes';
  const docs = 'http://docs.example/guide_(intro)';
  const source = 'https://source.example/page';
  const credentials = new URL('https://user@example.org/');
  credentials.password = 'fixture';
  gateway.complete = () => ({ role: 'assistant', content: [
    `[**Meeting**](${meeting} "not the real address") and ${docs}. See <${source}>.`,
    '`https://code.example/` ![preview](https://images.example/pixel) <img src=x>',
    '[local](/login) [script](javascript:alert(1)) [file](file:///tmp/demo) [custom](other:example)',
    `[credentials](${credentials}) https://user@example.org/ [ipc](http://ipc.localhost/upload)`,
    '```\nhttps://code.example/block\n```',
  ].join('\n\n') });
  await fill('#address', gateway.address);
  await fill('#key', gateway.key);
  await click('#sign-in');
  await navigation();
  await fill('#prompt', 'Find sources');
  await click('#send');
  await waitFor(() => js($ => !!$('.prose') && $('#stop').hidden));
  assert.deepEqual(await js(() => Array.from(document.querySelectorAll('.prose a'), link => link.href)), [meeting, docs, source]);
  assert.equal(await js($ => $('.prose a').title), meeting);
  assert(await js($ => !$('.prose img, .prose script') && !!$('.prose code')));
  await click('.prose a'); // A script's click() is not a trusted input event.
  await fill('#prompt', 'Unsent draft');
  await activate('.prose a strong');
  await waitFor(async () => (await readFile(opened, 'utf8')).length > 0);
  assert.equal(await readFile(opened, 'utf8'), `${meeting}\n`);
  await activate('.prose a:nth-of-type(2)', '\uE007'); // WebDriver Enter
  await waitFor(async () => (await readFile(opened, 'utf8')).includes(docs));
  assert.equal(await readFile(opened, 'utf8'), `${meeting}\n${docs}\n`);
  assert.equal(await js($ => $('#prompt').value), 'Unsent draft');
  assert.equal(gateway.completions.length, 1);
});

test('native FlatCoworker: offline, personal streaming, managed approval and revocation', async t => {
  const { js, waitFor, click, fill, content, profile, navigation, openTeam } = await openDesktop(t);
  const marker = join(profile, 'remember-v1');
  const ctrlK = () => js($ => $('#prompt').dispatchEvent(new KeyboardEvent('keydown', {
    key: 'k', ctrlKey: true, bubbles: true, cancelable: true,
  })));
  const choices = () => js(() => [...document.querySelectorAll('#panel[open] .model-choice')].map(n => n.value));

  const gateway = await start(t);
  const requests = [];
  const delta = content => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
  let stream;
  const server = createServer(async (req, res) => {
    const route = `${req.method} ${req.url}`;
    requests.push({ route, headers: req.headers, body: await text(req) });
    if (route === 'GET /v1/models') {
      return res.writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ data: [{ id: 'local-review' }, { id: 'local-editor' }] }));
    }
    if (route !== 'POST /v1/chat/completions') return res.writeHead(404).end();
    // Hold the response open until the renderer displays the first chunk or the user stops it.
    stream = res;
    res.writeHead(200, { 'content-type': 'text/event-stream' }).write(delta('Personal'));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });

  async function connect(address, key) {
    assert(await js($ => !$('#remember').checked && !$('#key').value && !$('#address').value));
    await fill('#address', address);
    if (key) await fill('#key', key);
    await click('#sign-in');
  }
  async function personal(key, returning = false) {
    await click('#personal-route');
    await fill('#provider', 'custom');
    await fill('#model-id', 'initial');
    await connect(`http://127.0.0.1:${server.address().port}/v1`, key);
    await waitFor(() => js($ => !!$('#desk.direct #switch:enabled') && !$('#welcome').open));
    assert.equal(await content('#model-title'), 'initial');
    assert(await js($ => !$('.agent-actions').offsetWidth));
    assert(await js($ => $('#reasoning').hidden && !$('#reasoning select')));
    await navigation();
    assert(await js($ => !$('#key').value && !$('#sidebar').offsetWidth));
    if (!returning) assert(await js($ => !$('#history [aria-current=false]')));
  }
  async function sendPersonal() {
    await click('#send');
    await waitFor(() => js($ => $('#thread .stream')?.textContent === 'Personal'));
    stream.end(delta(' reply') + 'data: [DONE]\n\n');
    await waitFor(() => js($ => !!$('#thread .prose') && $('#stop').hidden));
    assert.equal(await content('#thread .prose'), 'Personal reply');
  }

  assert.deepEqual(await js(() => performance.getEntriesByType('resource').filter(r => r.name.endsWith('/engine.js'))), []);
  assert.equal(await content('#key-label'), 'Device token');
  assert(await js($ => $('#gateway-route').getAttribute('aria-pressed') === 'true' && $('#key').type === 'password'
    && !$('#key').value && !$('#remember').checked && $('#recover').hidden && $('#provider-field').hidden));
  await fill('#key', gateway.key);
  await click('#personal-route');
  assert(await js($ => !$('#key').value));
  await click('#offline');
  assert(await js($ => !$('.agent-actions').offsetWidth));
  await ctrlK();
  assert(await js($ => !$('#welcome').open && $('#desk.blank #offline-help').offsetWidth > 0
    && !$('#choose-model').offsetWidth && !$('#panel').open && !$('#thread').textContent));
  await fill('#prompt', 'Personal notes');
  await click('#new-session');
  await navigation();
  assert.equal(await js($ => $('#prompt').value), '');
  await click('#history [title="Personal notes"]');
  await navigation();
  assert.equal(await js($ => $('#prompt').value), 'Personal notes');
  await click('#send');
  await personal('fake-personal');
  await ctrlK();
  assert.equal(requests.length, 0);
  await click('#panel[open] .load-models');
  await waitFor(() => js($ => !!$('.model-choice[value="local-review"]')));
  assert.equal(requests[0].route, 'GET /v1/models');
  await fill('#panel input', 'REVIEW');
  assert.deepEqual(await choices(), ['local-review']);
  await click('.favorite');
  await waitFor(() => js($ => !!$('.favorite[aria-pressed=true]')));
  await click('.model-choice');
  await waitFor(() => js($ => !$('#panel').open && $('#model-title').textContent === 'local-review'));
  await sendPersonal();
  const first = JSON.parse(requests[1].body);
  assert.equal(first.model, 'local-review');
  assert.equal(first.stream, true);
  assert(!Object.hasOwn(first, 'reasoning_effort'));
  assert.match(requests[1].body, /Personal notes/);
  await ctrlK();
  assert.equal(await content('#panel .model-list h3'), 'Favorites');
  assert.equal((await choices())[0], 'local-review');
  await click('#panel [title="Close panel"]');

  await fill('#prompt', 'Cancel this draft');
  await click('#send');
  await waitFor(() => js($ => $('#thread .stream')?.textContent === 'Personal'));
  await click('#stop[title="Stop"]');
  await waitFor(() => stream.destroyed && js($ => $('#stop').hidden && !$('.stream')));
  assert.equal(await js($ => $('#prompt').value), 'Cancel this draft');
  assert.doesNotMatch(await content('#thread'), /Cancel this draft/);
  await click('#new-session');
  await navigation();
  assert.equal(await content('#thread'), '');
  await fill('#prompt', 'Second personal draft');
  await fill('#search-chat', 'Cancel this draft');
  await waitFor(() => js($ => !$('#history [title="Second personal draft"]')));
  await click('#history [title="Personal notes"]');
  await navigation();
  assert.match(await content('#thread'), /Personal reply/);
  assert.equal(await js($ => $('#prompt').value), 'Cancel this draft');
  assert.equal(requests.length, 3);
  assert.deepEqual(gateway.requests, []);

  // A directory instead of a marker forces cleanup to fail without touching a keyring.
  await mkdir(marker);
  await click('#switch');
  await click('#popup[open] #buttons .primary');
  await waitFor(() => js($ => !!$('#welcome[open] #gateway-route[aria-pressed=true]') && !!$('#desk.blank')));
  await waitFor(async () => (await content('#login-message')).includes('system keychain'));
  assert.doesNotMatch(await content('#login-message'), /fake-personal|remember-v1/);
  await rmdir(marker);
  assert(await js($ => !$('#thread').textContent && !$('#prompt').value));
  await connect(gateway.address, gateway.key);
  await waitFor(() => js($ => $('#space').value === 'personal' && !$('#switch').disabled));
  await openTeam('#team-projects [value="team"]');
  await waitFor(() => js($ => !!$('#files button[title="Attach Bid A.csv"]') && !$('#switch').disabled));
  assert.equal(await content('#space-name'), 'Estimating');
  await navigation();
  assert.doesNotMatch(await content('#rail'), /Personal notes|Second personal draft|Cancel this draft/);
  assert.equal(await content('#model-title'), 'Company model');
  await ctrlK();
  await waitFor(() => js($ => !!$('#panel[open] .model-choice')));
  assert.deepEqual((await choices()).sort(), ['company', 'images']);
  assert(await js($ => !$('#panel .favorite, #panel .load-models, #panel .primary')));
  await click('.model-choice[value="company"]');
  await click('#files button[title="Attach Bid A.csv"]');
  await fill('#prompt', 'Check the company quote');
  await click('#send');
  await waitFor(() => js($ => !!$('#review[open] #preview pre')));
  assert.match(await content('#review-title'), /lookup.*office/i);
  assert.deepEqual(JSON.parse(await content('#preview pre')), { quote: 42 });
  assert.deepEqual(gateway.calls, []);
  await click('#review[open] #approve');
  await waitFor(() => js($ => !$('#review').open && !!$('.prose strong') && $('#stop').hidden));
  assert.equal(await content('.prose strong'), '42');
  assert.deepEqual(gateway.downloads, ['Bid A.csv']);
  assert.deepEqual(gateway.calls, [{ name: 'lookup', arguments: { quote: 42 } }]);
  assert.equal(gateway.completions.length, 2);
  assert.equal(gateway.completions[0].model, 'company');
  assert.match(JSON.stringify(gateway.completions[0].messages), /Chosen file data/);
  assert.doesNotMatch(JSON.stringify(gateway.completions), /Personal notes|Personal reply|Cancel this draft|Unselected file data/);
  assert.deepEqual(gateway.completions[1].messages.at(-1), { role: 'tool', tool_call_id: 'request', content: 'Quote: 42' });

  await fill('#prompt', 'Do not authorize the next lookup');
  await click('#send');
  await waitFor(() => js($ => !!$('#review[open] #preview pre')));
  await click('#decline');
  await waitFor(() => js($ => !$('#review').open && $('#stop').hidden));
  assert.equal(gateway.calls.length, 1);
  assert.match(await content('#thread'), /declined/i);

  gateway.result = 'Not done yet. Pending approval in FlatClaw.';
  await fill('#prompt', 'Request a review');
  await click('#send');
  await waitFor(() => js($ => !!$('#review[open] #preview pre')));
  await click('#approve');
  await waitFor(() => js($ => !$('#review').open && $('#stop').hidden));
  assert.match(await content('#thread'), /Not done yet/);
  assert.equal(gateway.calls.length, 2);
  assert.equal(gateway.completions.length, 4);

  gateway.fail = [429, 'limit_reached', 'Do not expose server diagnostics'];
  await fill('#prompt', 'Budget-limited draft');
  await click('#send');
  await waitFor(() => js($ => $('#stop').hidden && $('#banner').textContent.includes('weekly token limit')));
  assert.doesNotMatch(await content('#banner'), /diagnostics/);
  assert.equal(await js($ => $('#prompt').value), 'Budget-limited draft');
  assert.equal(gateway.completions.length, 5);
  gateway.fail = null;

  gateway.etag = '"services-changed"';
  gateway.session.config.mcp = {};
  await click('#refresh');
  await waitFor(() => js($ => !$('#desk').inert && $('#count').textContent === '0'));
  assert.equal(await content('#model-title'), 'Company model');
  assert.equal(await js($ => $('#prompt').value), 'Budget-limited draft');

  gateway.etag = '"v2"';
  gateway.session.config.model = 'flatclaw/images';
  delete gateway.session.config.provider.flatclaw.models.company;
  await fill('#prompt', 'Keep this draft unsent');
  await click('#send');
  await waitFor(() => js($ => $('#model-title').textContent === 'Choose model' && $('#stop').hidden));
  await click('#send');
  await waitFor(() => js($ => !!$('#panel[open] .model-choice')));
  assert.deepEqual(await choices(), ['images']);
  assert.equal(gateway.completions.length, 5);
  assert.equal(await js($ => $('#prompt').value), 'Keep this draft unsent');
  await click('.model-choice[value="images"]');

  await click('#files button[title="Attach Schedule.txt"]');
  assert.match(await content('#attached'), /Schedule\.txt/);
  await fill('#prompt', 'Unsent company draft');
  await mkdir(marker);
  gateway.revoked = true;
  await click('#refresh');
  await waitFor(() => js($ => !!$('#welcome[open] #sign-in:enabled')));
  await waitFor(async () => (await content('#login-message')).includes('system keychain'));
  assert.match(await content('#login-message'), /revoked.*system keychain/i);
  // A rejected connection takes the same login error path as a revoked saved device.
  await connect(gateway.address, gateway.key);
  await waitFor(() => js($ => !$('#sign-in').disabled && $('#login-message').textContent.includes('system keychain')));
  assert.match(await content('#login-message'), /revoked.*system keychain/i);
  assert(!String(await content('#login-message')).includes(gateway.key));
  await rmdir(marker);
  assert(await js($ => !$('#prompt').value && !$('#key').value && !$('#thread').textContent
    && !$('#attached').textContent && !$('#files').textContent && !$('#model-title').textContent));
  assert.doesNotMatch(await content('#rail'), /Estimating|company quote|Unsent company draft/);
  await personal();
  assert.equal(requests.length, 3);
  await fill('#prompt', 'Fresh start');
  await sendPersonal();
  assert.equal(requests.length, 4);
  const traffic = JSON.stringify(requests);
  for (const marker of [gateway.key, gateway.session.instructions, ...gateway.files.keys(), ...gateway.files.values(),
    'Check the company quote', 'Unsent company draft', 'Quote: 42', 'The quote is', 'Budget-limited draft']) {
    assert(!traffic.includes(marker), 'Managed data reached the personal endpoint');
  }
  for (const [i, { headers, body }] of requests.entries()) {
    assert.equal(headers.authorization, i < 3 ? 'Bearer fake-personal' : undefined);
    assert(!Object.keys(headers).some(name => /^x-flat(code|claw)-/.test(name)));
    if (body) assert.equal(JSON.parse(body).tools, undefined);
  }
  const fresh = JSON.parse(requests[3].body);
  assert.deepEqual(fresh.messages.map(m => m.role).filter(role => role !== 'system'), ['user']);
  assert.match(requests[3].body, /Fresh start/);
  assert.doesNotMatch(requests[3].body, /fake-personal|Personal notes|Personal reply|Cancel this draft/);
  await click('#switch');
  await click('#popup[open] #buttons .primary');
  await waitFor(() => js($ => !!$('#welcome[open] #gateway-route[aria-pressed=true]') && !!$('#desk.blank')));
  await personal('fake-personal', true);
  assert.doesNotMatch(await content('#history'), /Second personal draft|Fresh start|company quote/);
  await click('#history [title="Personal notes"]');
  await navigation();
  assert.match(await content('#thread'), /Personal reply/);
  assert.equal(await js($ => $('#prompt').value), '');
  assert.equal(requests.length, 4);
});

test('Gateway projects isolate sessions, drafts, attachments and model context until disconnect', async t => {
  const { js, waitFor, click, fill, content, navigation, resize, openTeam } = await openDesktop(t);
  const gateway = await start(t);
  gateway.noTool = true;
  async function connect() {
    await fill('#address', gateway.address);
    await fill('#key', gateway.key);
    await click('#sign-in');
    await waitFor(() => js($ => $('#space').value === 'personal' && !$('#switch').disabled));
    await openTeam('#team-projects [value="team"]');
    await waitFor(() => js($ => !!$('#files [title="Attach Bid A.csv"]') && !$('#switch').disabled));
    await navigation();
  }
  async function send(message) {
    const count = gateway.completions.length;
    await fill('#prompt', message);
    await click('#send');
    await waitFor(() => gateway.completions.length > count && js($ => $('#stop').hidden && !!$('#thread .answer')));
  }
  async function select(selector) {
    await click(selector);
    await navigation();
  }
  await connect();
  await resize(800, 570);
  await waitFor(() => js(() => innerWidth <= 800 && innerHeight <= 570));
  await navigation();
  await click('#toggle');
  await navigation();
  assert(await js($ => !$('#sidebar').offsetWidth && !$('#editor').offsetWidth));
  assert(await js($ => $('#pick-folder').offsetWidth && $('#new-project').offsetWidth));
  await click('#toggle');
  await send('First team question');
  await fill('#prompt', 'Team follow-up');
  await click('#files [title="Attach Schedule.txt"]');
  await select('#new-session');
  assert.equal(await content('#attached'), '');
  await send('Second team question');
  assert.doesNotMatch(JSON.stringify(gateway.completions[1]), /First team|Team follow-up/);
  await select('#history [title="First team question"]');
  assert.match(await content('#thread'), /First team question/);
  assert.doesNotMatch(await content('#thread'), /Second team/);
  assert.equal(await js($ => $('#prompt').value), 'Team follow-up');
  assert.match(await content('#attached'), /Schedule.txt/);
  await select('#quick-chat');
  assert.equal(await content('#thread'), '');
  assert.equal(await content('#attached'), '');
  assert.equal(await js($ => $('#prompt').value), '');
  assert.doesNotMatch(await content('#history'), /team question/);
  await send('My separate question');
  assert.doesNotMatch(JSON.stringify(gateway.completions[2]), /team question|Schedule|Team follow-up/);
  await fill('#prompt', 'My own draft');
  await click('#team-projects [value="team"]');
  await navigation();
  assert.equal(await js($ => $('#prompt').value), 'Team follow-up');
  assert.match(await content('#attached'), /Schedule.txt/);
  assert.deepEqual(gateway.downloads, []);
  assert.equal(gateway.completions.length, 3);
  await click('#attached button');
  await send('Continue the first');
  const messages = JSON.stringify(gateway.completions[3].messages);
  assert.match(messages, /First team question/);
  assert.doesNotMatch(messages, /Second team question|My separate question|My own draft/);
  await fill('#prompt', 'Remove me');
  const team = gateway.spaces.pop();
  await click('#refresh');
  await waitFor(() => js($ => $('#prompt').value === 'My own draft' && !$('#team-projects [value="team"]')));
  await navigation();
  assert.match(await content('#thread'), /My separate question/);
  assert.doesNotMatch(await content('#desk'), /team question|Remove me/);
  gateway.spaces.push(team);
  await click('#refresh');
  await waitFor(() => js($ => !$('#desk').inert && !!$('#team-projects [value="team"] .join-label')));
  assert(!gateway.requests.includes('/workspaces/personal'));
  await openTeam('#team-projects [value="team"]');
  await navigation();
  assert.equal(await js($ => $('#space').value), 'team');
  assert.equal(await content('#thread'), '');
  assert.doesNotMatch(await content('#history'), /team question|Remove me/);
  await fill('#prompt', 'Revoked before send');
  gateway.spaces.pop();
  await click('#send');
  await waitFor(() => js($ => $('#stop').hidden && !$('#team-projects [value="team"]')));
  assert.equal(await js($ => $('#prompt').value), '');
  assert.equal(await content('#thread'), '');
  assert.equal(gateway.completions.length, 4);
  await click('#account');
  await click('#popup[open] .primary');
  await waitFor(() => js($ => !!$('#desk.blank')));
  gateway.spaces.push(team);
  await click('[data-provider="flatclaw"]');
  await connect();
  await select('#quick-chat');
  assert.equal(await content('#thread'), '');
  assert.equal(await js($ => $('#prompt').value), '');
  assert.doesNotMatch(await content('#history'), /My separate question|My own draft/);
  assert.equal(gateway.completions.length, 4);
});

test('Portal onboarding, explicit team selection and two models in the same conversation', async t => {
  const { js, click, fill, navigation, waitFor, content, resize, openTeam } = await openDesktop(t);
  const gateway = await start(t);
  const id = `crate-${'f'.repeat(32)}`;
  gateway.session.user.id = '2'.repeat(64);
  gateway.session.workspaceId = 'personal';
  gateway.session.config.mcp = {};
  gateway.spaces.unshift({ id, kind: 'flatcrate', name: 'Design group' });
  const policy = structuredClone(gateway.session);
  policy.workspaceId = id;
  policy.config.provider.flatclaw.models.second = { name: 'Second model', tool_call: true };
  policy.modelSources = { company: 'primary', second: 'synthetic' };
  policy.config.mcp.slack = { type: 'remote', enabled: true, oauth: false, url: '${FLATCODE}/mcp/slack' };
  gateway.catalogs.set('slack', [{ name: 'read_thread', inputSchema: { type: 'object', properties: { channel_id: { type: 'string' } } } }]);
  gateway.policies.set(id, policy);
  gateway.projectFiles.set(id, new Map([['design.txt', 'Explicit attachment contents']]));
  gateway.complete = ({ messages, tools, model }) => messages.at(-1).role === 'user'
    ? { role: 'assistant', content: null, tool_calls: [{ id: 'action', type: 'function',
        function: { name: tools[0].function.name, arguments: JSON.stringify({ channel_id: 'C123' }) } }] }
    : { role: 'assistant', content: `Answer from ${model}` };
  assert.match(await content('#provider-help'), /Portal.*FlatCrates.*New key/);
  assert.equal(gateway.requests.length, 0);
  await fill('#address', gateway.address);
  await fill('#key', gateway.key);
  await click('#sign-in');
  await waitFor(() => js($ => $('#space').value === 'personal' && !$('#switch').disabled));
  await resize(800, 570);
  await navigation();
  assert.equal(await content('#team-count'), '2 teams');
  assert.match(await content('#empty-help'), /open a local folder/);
  assert.equal(await content('.team-shortcuts button'), 'Design group');
  assert(gateway.scopes.every(s => !s.scope && !s.route.includes(id) && !s.route.includes('/team')));
  assert.deepEqual(gateway.rpc, []);
  await click('#connections');
  assert((await content('#details')).includes(`${gateway.address}/me/flatcrates`));
  assert(!(await content('#details')).includes(gateway.key));
  // Intercept even the test clipboard write. No external browser or account is opened.
  await js(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: text => { window.setupCopy = text; } } }) && true);
  await click('#copy-setup');
  assert.equal(await js(() => window.setupCopy), `${gateway.address}/me/flatcrates#connections`);
  await click('#buttons .outlined');
  await fill('#prompt', 'Personal draft');
  await openTeam('.team-shortcuts button');
  await navigation();
  await waitFor(() => js($ => !!$('#files [title="Attach design.txt"]')));
  assert.equal(await js($ => $('#prompt').value), '');
  assert.match(await content('#managed-home'), /Slack/);
  await click('#connections');
  assert.match(await content('.connected-service'), /Slack.*Connected/s);
  assert.doesNotMatch(await content('#details'), /Fireflies/);
  await click('#buttons .outlined');
  assert.deepEqual(gateway.rpc, []);
  const send = async model => {
    await click('#send');
    await waitFor(() => js($ => $('#review').open));
    assert.equal(await content('#review-title'), 'Send read_thread to slack?');
    await click('#approve');
    await waitFor(() => js(($, m) => $('#stop').hidden && $('#thread').textContent.includes(`Answer from ${m}`), model));
  };
  await fill('#prompt', 'Team opening');
  await send('company');
  await fill('#prompt', 'Team follow-up');
  await click('#files [title="Attach design.txt"]');
  const prior = await content('#thread');
  const calls = gateway.rpc.length;
  await click('#choose-model');
  await waitFor(() => js($ => !!$('.model-choice[value="second"]')));
  assert.match(await content('#panel-body'), /keeps this project/);
  await click('.model-choice[value="second"]');
  assert.equal(await content('#model-title'), 'Second model');
  assert.equal(await content('#thread'), prior);
  assert.equal(await js($ => $('#space').value), id);
  assert.equal(await js($ => $('#prompt').value), 'Team follow-up');
  assert.match(await content('#attached'), /design.txt/);
  assert.equal(await content('#count'), '1');
  assert.equal(gateway.completions.length, 2);
  assert.equal(gateway.rpc.length, calls);
  assert.deepEqual(gateway.downloads, []);
  await send('second');
  assert.deepEqual(gateway.completions.map(c => c.model), ['company', 'company', 'second', 'second']);
  const context = JSON.stringify(gateway.completions[2].messages);
  assert.match(context, /Team opening.*Answer from company.*Team follow-up.*Explicit attachment contents/);
  assert.doesNotMatch(context, /Personal draft/);
  assert.deepEqual(gateway.downloads, ['design.txt']);
  assert.equal(gateway.calls.length, 2);
  assert.deepEqual(gateway.calls[0], gateway.calls[1]);
  assert(gateway.rpc.every(r => r.service === 'slack' && r.scope === id));
  assert.equal(gateway.devices.size, 1);
  assert.equal(await js(() => document.querySelectorAll('#history .history-entry').length), 1);
  assert.match(await content('#history'), /2 replies/);
  assert(!gateway.requests.some(route => route.startsWith('/me/') || route.includes('oauth')));
  await click('#quick-chat');
  await navigation();
  assert.equal(await js($ => $('#prompt').value), 'Personal draft');
  assert.equal(await content('#thread'), '');
  assert.doesNotMatch(await content('#managed-home'), /Slack/);
});

test('team-only account waits for a choice and explains missing tools without opening Portal', async t => {
  const { js, fill, click, waitFor, content, navigation, openTeam } = await openDesktop(t);
  const gateway = await start(t);
  const id = `crate-${'e'.repeat(32)}`;
  gateway.session.user.id = '3'.repeat(64);
  gateway.session.workspaceId = 'personal';
  gateway.session.config.mcp = {};
  gateway.spaces = [{ id, name: 'Restricted team', kind: 'flatcrate' }];
  gateway.policies.set(id, { ...gateway.session, workspaceId: id });
  gateway.projectFiles.set(id, new Map());
  await fill('#address', gateway.address);
  await fill('#key', gateway.key);
  await click('#sign-in');
  await waitFor(() => js($ => !!$('.team-shortcuts button') && !$('#switch').disabled));
  assert(await js($ => $('#prompt').readOnly && !$('#space').value));
  assert.deepEqual(gateway.requests, ['/session', '/workspaces']);
  await openTeam('.team-shortcuts button');
  await navigation();
  assert.match(await content('#managed-home'), /No (tools|service connections).*Portal/);
  await click('#connections');
  assert.match(await content('#details'), /needs authorization/);
  assert.deepEqual(gateway.completions, []);
  assert.deepEqual(gateway.rpc, []);
  assert(!gateway.requests.some(route => route.startsWith('/me/')));
});

test('Connections names active services, separates built-ins, and refreshes without provider calls', async t => {
  const { js, click, fill, waitFor, content, navigation, openTeam } = await openDesktop(t);
  const gateway = await start(t);
  const id = `crate-${'f'.repeat(32)}`;
  gateway.session.workspaceId = 'personal';
  gateway.session.user.id = '1'.repeat(64);
  gateway.session.config.mcp = {};
  const team = structuredClone(gateway.session);
  team.workspaceId = id;
  const service = id => ({ type: 'remote', enabled: true, oauth: false, url: '${FLATCODE}/mcp/' + id });
  team.config.mcp = { fireflies: service('fireflies'), essentials: service('essentials'), slack: { ...service('slack'), enabled: false } };
  team.connectionAccess = { fireflies: 'read', slack: 'write', office: gateway.key };
  team.builtInTools = ['create_pdf', 'run_python', gateway.key];
  gateway.spaces.push({ id, kind: 'flatcrate', name: 'Meetings', files: 'write' });
  gateway.projectFiles.set(id, new Map());
  gateway.policies.set(id, team);
  await fill('#address', gateway.address);
  await fill('#key', gateway.key);
  await click('#sign-in');
  await waitFor(() => js($ => !!$('.team-shortcuts button') && !$('#switch').disabled));
  await navigation();
  assert(await js($ => $('#count').hidden));
  assert.match(await content('#managed-home'), /Team services are separate/);
  assert.equal(await content('#quick-chat'), 'Chat');
  assert.equal(await content('#space-kind'), 'Chat');
  assert.equal(await content('#privacy'), 'This chat has no project files.');
  await fill('#prompt', 'Private draft');
  await click('#connections');
  assert.equal(await content('#popup h2'), 'Connections');
  const spaced = () => js($ => {
    const row = $('.connected-service');
    const name = row.querySelector('strong').getBoundingClientRect();
    const mode = row.querySelector('small').getBoundingClientRect();
    const status = row.querySelector('.connection-status').getBoundingClientRect();
    return (mode.left >= name.right + 8 || mode.top >= name.bottom + 1) &&
      Math.max(name.right, mode.right) < status.left && status.right <= row.getBoundingClientRect().right;
  });
  async function checkThemes() {
    for (const media of ['not all', 'all']) {
      await js(($, value) => { $('#dark-theme').media = value; }, media);
      assert.ok(await spaced(), `Name and access label must be separate (dark theme: ${media})`);
    }
  }
  assert.match(await content('#details'), /Meetings.*Show services.*Set up/s);
  assert.match(await content('#details'), /Browse integrations.*read-only/);
  assert(!gateway.scopes.some(r => r.scope));
  const check = '.connection-team button:first-of-type';
  await click(check);
  await waitFor(() => js($ => !!$('.team-services .connected-service')));
  assert.match(await content('.team-services'), /Fireflies.*Read only.*Connected/s);
  await checkThemes();
  assert.doesNotMatch(await content('#details'), /Slack|office|Built-in tools/i);
  assert.ok(!(await content('#details')).includes(gateway.key));
  assert.equal(await js($ => $('#space').value), 'personal');
  assert(await js($ => $('#count').hidden));
  assert.deepEqual(gateway.scopes.filter(r => r.scope).map(r => [r.route, r.scope, r.tag]), [['/session', id, undefined]]);
  gateway.policies.delete(id);
  await click(check);
  await waitFor(() => js($ => $('.team-services').textContent.includes('Team access changed')));
  assert.doesNotMatch(await content('#details'), /Fireflies/);
  assert.equal(await js($ => $('#prompt').value), 'Private draft');
  gateway.policies.set(id, team);
  await openTeam('.connection-team button:last-of-type');
  await navigation();
  assert.equal(await content('#count'), '1');
  await click('#connections');
  assert.match(await content('.connected-service'), /Fireflies.*Read only.*Connected/s);
  assert.match(await content('#details'), /Built-in tools.*PDF creation, Python calculations/s);
  assert.doesNotMatch(await content('#details'), /Slack|office/i);
  assert.ok(!(await content('#details')).includes(gateway.key));
  team.connectionAccess.fireflies = 'write';
  gateway.etag = '"v2"';
  await click('#buttons button:nth-child(2)');
  await waitFor(() => js($ => $('#popup').open && $('.connected-service')?.textContent.includes('Read & write')));
  await checkThemes();
  await js($ => {
    $('.connected-service strong').textContent = 'A custom integration with a long service name';
    $('#popup').style.width = '320px';
  });
  await checkThemes();
  await js($ => $('#popup').style.removeProperty('width'));
  delete team.config.mcp.fireflies;
  gateway.etag = '"v3"';
  await click('#buttons button:nth-child(2)');
  await waitFor(() => js($ => $('#popup').open && $('#count').textContent === '0'));
  assert.doesNotMatch(await content('#details'), /Fireflies/);
  assert.match(await content('#details'), /No service connections/);
  assert.deepEqual(gateway.rpc, []);
});

test('a folderless chat distinguishes a Figma reader from an unassigned service after refresh', async t => {
  const { js, click, fill, navigation, waitFor, content } = await openDesktop(t);
  const gateway = await start(t);
  gateway.session.user.id = '1'.repeat(64);
  gateway.session.workspaceId = 'personal';
  gateway.session.config.mcp = { figma: { type: 'remote', enabled: true, url: '${FLATCODE}/mcp/figma' } };
  gateway.session.connectionAccess = { figma: 'read' };
  gateway.catalogs.set('figma', [{ name: 'get_figma_data', description: 'Read Figma file data',
    inputSchema: { type: 'object', properties: { fileKey: { type: 'string' } } } }]);
  gateway.noTool = true;
  await fill('#address', gateway.address);
  await fill('#key', gateway.key);
  await click('#sign-in');
  await waitFor(() => js($ => $('#space').value === 'personal' && !$('#switch').disabled));
  await navigation();
  const ask = async () => {
    const before = gateway.completions.length;
    await fill('#prompt', 'Can you read my Figma?');
    await click('#send');
    await waitFor(() => gateway.completions.length > before && js($ => $('#stop').hidden));
    return gateway.completions.at(-1);
  };
  assert.equal(await content('#count'), '1');
  const first = await ask();
  assert.match(first.messages[0].content, /personal.*figma \(read only\)/i);
  assert.doesNotMatch(first.messages[0].content, /Only explicitly attached files/);
  assert.match(first.tools[0].function.description, /Read Figma file data/);
  assert.match(await content('.tool-summary summary'), /1 tool offered \/ No tools called/);
  await click('.tool-summary summary');
  assert.match(await content('.tool-summary li'), /figma \/ get_figma_data/);
  gateway.session.config.mcp = {};
  gateway.etag = '"removed"';
  await click('#refresh');
  await waitFor(() => js($ => $('#count').hidden && !$('#desk').inert));
  const second = await ask();
  assert.doesNotMatch(second.messages[0].content, /figma/i);
  assert.match(second.messages[0].content, /Connections > Team Projects > Show services/);
  assert.equal(second.tools?.length ?? 0, 0);
  assert.equal(await content('.answer:last-child .tool-summary'), 'No tools offered for this reply');
  assert.equal(gateway.calls.length, 0, 'capability questions need no data access');
});

test('can you search the web for beetle: folderless Gateway web tools survive deferred selection and honor opt-out', async t => {
  const { js, click, fill, navigation, waitFor, content } = await openDesktop(t);
  const gateway = await start(t);
  const question = 'can you search the web for beetle';
  const route = id => ({ type: 'remote', enabled: true, url: '${FLATCODE}/mcp/' + id });
  const policy = gateway.session;
  policy.user.id = '1'.repeat(64);
  policy.workspaceId = 'personal';
  policy.builtInTools = ['web_search', 'web_fetch'];
  policy.config.mcp = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`extra_${i}`, route(`extra_${i}`)]));
  policy.config.mcp.essentials = route('essentials');
  gateway.catalogs.set('extra_0', [{ name: 'lookup', inputSchema: { type: 'object' } }]);
  const builtins = policy.builtInTools.map((name, i) => {
    const key = i ? 'url' : 'query';
    return { name, _meta: { 'flatclaw/automatic': true }, inputSchema: { type: 'object', additionalProperties: false,
      properties: { [key]: { type: 'string' } }, required: [key] } };
  });
  gateway.catalogs.set('essentials', builtins);
  gateway.result = 'Public beetle result';
  const call = (id, name, args) => ({ role: 'assistant', content: null,
    tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
  const alias = (tools, name) => tools.find(t => t.function.description.startsWith(`essentials: ${name}.`))?.function.name;
  gateway.complete = ({ messages, tools }) => {
    const last = messages.at(-1);
    if (last.role === 'user') return call('search', alias(tools, 'web_search'), { query: 'beetle' });
    if (last.tool_call_id === 'search') return call('select', 'find_company_tools', { service: 'extra_0' });
    if (last.tool_call_id === 'select') return call('page', alias(tools, 'web_fetch'), { url: 'https://example.org/beetle' });
    return { role: 'assistant', content: 'Beetles' };
  };
  await fill('#address', gateway.address);
  await fill('#key', gateway.key);
  await click('#sign-in');
  await waitFor(() => js($ => $('#space').value === 'personal' && !$('#switch').disabled));
  await navigation();
  assert.match(await content('#managed-home'), /search the web/);
  await click('#connections');
  assert.match(await content('#details'), /Web search, Public page reading/);
  await click('#popup [title="Close"]');
  async function send(text) {
    const before = gateway.completions.length;
    await fill('#prompt', text);
    await click('#send');
    await waitFor(() => gateway.completions.length > before && js($ => $('#review').open || $('#stop').hidden));
    return gateway.completions.slice(before);
  }
  const requests = await send(question);
  assert.equal(requests.length, 4);
  assert.deepEqual(gateway.calls, [{ name: 'web_search', arguments: { query: 'beetle' } },
    { name: 'web_fetch', arguments: { url: 'https://example.org/beetle' } }]);
  assert.deepEqual(gateway.rpc.filter(r => r.method === 'tools/list').map(r => r.service),
    ['essentials', 'essentials', 'extra_0', 'essentials']);
  for (const { messages, tools } of requests) {
    const system = messages[0].content;
    assert.match(system, /web_search.*query.*web_fetch.*url.*untrusted/s);
    for (const name of policy.builtInTools) assert.ok(system.includes(alias(tools, name)));
    assert.doesNotMatch(JSON.stringify(tools), /flatclaw\/automatic/);
  }
  await click('#auto-approve');
  await click('#auto-lookups');
  await click('#panel-body .primary');
  await waitFor(() => js($ => !$('#panel').open));
  gateway.complete = ({ messages, tools }) => messages.at(-1).role === 'user'
    ? call('selector', 'find_company_tools', { service: 'essentials', query: 'websearch' })
    : call('use', alias(tools, 'web_search'), { query: 'beetle' });
  const [, selected] = await send(question);
  assert.deepEqual(JSON.parse(selected.messages.at(-1).content).enabled, [alias(selected.tools, 'web_search')]);
  assert.equal(await content('#review-title'), 'Send web_search to essentials?');
  await click('#decline');
  await waitFor(() => js($ => $('#stop').hidden));
  assert.equal(gateway.calls.length, 2);

  // A fresh list takes precedence over any previous session or tool guidance.
  gateway.catalogs.set('essentials', []);
  gateway.complete = () => ({ role: 'assistant', content: 'No public web tool' });
  const [disabled] = await send(question);
  assert.doesNotMatch(disabled.messages[0].content, /web_search|web_fetch/);
  assert.deepEqual(disabled.tools.map(t => t.function.name), ['find_company_tools']);
});

test('new Marketplace assignments show setup status and inspect only the active workspace catalog', async t => {
  const { js, click, fill, navigation, waitFor, content } = await openDesktop(t);
  const gateway = await start(t);
  const team = `crate-${'f'.repeat(32)}`;
  const route = id => ({ type: 'remote', enabled: true, url: '${FLATCODE}/mcp/' + id });
  const policy = gateway.session;
  policy.user.id = '2'.repeat(64);
  policy.workspaceId = 'personal';
  policy.config.mcp = { essentials: route('essentials') };
  policy.builtInTools = ['count_text'];
  policy.connectionIssues = { fresh_addon: 'connect', missing: 'unavailable', paused: 'disabled', unrelated: 'invalid' };
  policy.connectionNames = { fresh_addon: 'Catalog Reader', missing: 'Offline service', paused: 'Paused service', unrelated: 'OUT_OF_SCOPE' };
  gateway.noTool = true;
  const entry = name => ({ name, inputSchema: { type: 'object' } });
  gateway.catalogs.set('essentials', [entry('count_text')]);
  gateway.spaces = [gateway.spaces[0], { id: team, name: 'Operations', kind: 'flatcrate' }];
  gateway.policies.set(team, { ...policy, workspaceId: team, connectionIssues: { figma: 'connect' },
    connectionNames: { figma: 'Figma' }, config: { ...policy.config, mcp: { fireflies: route('fireflies') } } });
  await fill('#address', gateway.address);
  await fill('#key', gateway.key);
  await click('#sign-in');
  await waitFor(() => js($ => $('#space').value === 'personal' && !$('#switch').disabled));
  await navigation();
  await click('#pick-folder');
  await pickFirstFolder('Choose a project folder');
  await waitFor(() => js($ => $('#local-name').textContent === 'Local' && !$('#desk').inert));
  await navigation();
  await click('#connections');
  const info = await content('.connection-list');
  assert.equal(await content('#popup h2'), 'Connections for Local');
  assert.match(info, /local projects use personal services/);
  assert.match(info, /Catalog Reader.*Connect in Portal/s);
  assert.match(info, /Offline service.*Check setup in Portal/s);
  assert.match(info, /Paused service.*Disabled by admin/s);
  assert.doesNotMatch(info, /OUT_OF_SCOPE|Figma|Fireflies/);
  assert.ok(await js($ => $('#count').hidden && !$('.connected-service')));
  await click('.connection-team button');
  await waitFor(() => js($ => !!$('.team-services .service-issue')));
  assert.match(await content('.team-services'), /Fireflies.*Connected.*Figma.*Connect in Portal/s);
  assert.ok(await js($ => !$('.team-services .service-tools')));
  assert.deepEqual(gateway.rpc, []);
  await click('.service-tools summary');
  await waitFor(() => js($ => $('.service-tools li')?.textContent === 'count_text'));
  assert.ok(gateway.rpc.every(r => !r.scope && r.service === 'essentials' && r.method !== 'tools/call'));
  await click('#popup [title="Close"]');
  await fill('#prompt', 'Can you use Catalog Reader?');
  await click('#send');
  await waitFor(() => js($ => !!$('.answer') && $('#stop').hidden));
  const request = gateway.completions.at(-1);
  assert.match(request.messages[0].content, /Assigned but not callable: fresh_addon \(connect your account/);
  assert.doesNotMatch(request.messages[0].content, /figma|fireflies|OUT_OF_SCOPE/i);
  assert.ok(request.tools.some(t => t.function.name === 'list_files'));
  assert.equal(request.tools.filter(t => t.function.description.startsWith('essentials:')).length, 1);
  assert.match(request.tools[0].function.description, /count_text/);
  assert.doesNotMatch(JSON.stringify(request.tools), /figma|fireflies|fresh_addon/);

  policy.connectionIssues = {};
  policy.config.mcp.fresh_addon = route('fresh_addon');
  policy.connectionAccess = { fresh_addon: 'read' };
  gateway.catalogs.set('fresh_addon', [entry('bash'), ...Array.from({ length: 35 }, (_, i) => entry(`find_record_${i}`))]);
  gateway.etag = '"connected"';
  await click('#refresh');
  await waitFor(() => js($ => !$('#desk').inert && !$('#count').hidden));
  await click('#connections');
  assert.match(await content('.connected-service'), /Catalog Reader.*Read only/s);
  await click('.service-tools summary');
  await waitFor(() => js($ => $('.service-tools summary').textContent === '35 tools'));
  assert.doesNotMatch(await content('.service-tools'), /bash|cursor-|inputSchema/);
  await fill('.service-tools input', 'record_34');
  assert.equal(await content('.service-tools ul'), 'find_record_34');
  assert.equal(gateway.rpc.filter(r => r.service === 'fresh_addon' && r.method === 'tools/list').length, 2);
  assert.equal(gateway.completions.length, 1);
  assert.equal(gateway.calls.length, 0);
  await click('#popup [title="Close"]');
  await fill('#prompt', 'Which integrations can I use?');
  await click('#send');
  await waitFor(() => gateway.completions.length === 2 && js($ => $('#stop').hidden));
  assert.match(await content('.answer:last-child .tool-summary'), /Tool search enabled \/ No tools called/);
  assert.match(gateway.completions.at(-1).messages[0].content, /fresh_addon \(read only\)/);
  assert.deepEqual(gateway.calls, []);
  await click('#connections');
  const before = gateway.rpc.length;
  delete policy.config.mcp.fresh_addon;
  gateway.etag = '"unassigned"';
  await click('.connected-service .service-tools summary');
  await waitFor(() => js($ => $('.connection-status').textContent === 'Check failed'));
  assert.match(await content('.connected-service'), /Refresh/);
  assert.equal(gateway.rpc.length, before, 'a withdrawn assignment cannot be inspected');
  await click('#buttons .outlined:nth-last-child(2)');
  await waitFor(() => js($ => $('#popup').open && !$('.connected-service') && $('#count').hidden));
  assert.doesNotMatch(await content('#details'), /Catalog Reader|find_record/);
});

test('121 public services: scoped discovery, team grants and opt-in tool reviews', publicMcp);

test('six assigned services: bounded search, scoped approval, stale capabilities and direct isolation', async t => {
  const { js, click, fill, navigation, waitFor, content, openTeam } = await openDesktop(t);
  const gateway = await start(t);
  const crate = `crate-${'c'.repeat(32)}`;
  const matrix = [
    ['figma', 'get_figma_data', { fileKey: 'design' }, 15],
    ['fireflies', 'get_summary', { transcriptId: 'meeting' }, 24],
    ['google', 'search_gmail_messages', { query: 'fixture' }, 145],
    ['jira', 'confluence_get_page', { page_id: '100' }, 78],
    ['lucidchart', 'search_documents', { keywords: 'diagram' }, 40],
    ['slack', 'read_thread', { channel_id: 'C123', message_ts: '123.456' }, 33],
  ];
  gateway.session.workspaceId = 'personal';
  gateway.session.user.id = '1'.repeat(64);
  delete gateway.session.config.mcp.office;
  const policy = structuredClone(gateway.session);
  policy.workspaceId = crate;
  policy.workspaceRevision = 'workspace-marker';
  policy.toolRevision = 'credential-marker';
  policy.connectionAccess = { figma: 'read' };
  gateway.spaces.push({ id: crate, kind: 'flatcrate', name: 'Demo' });
  gateway.policies.set(crate, policy);
  gateway.projectFiles.set(crate, new Map());
  const remote = id => ({ type: 'remote', enabled: true, oauth: false, url: '${FLATCODE}/mcp/' + id });
  policy.config.mcp.untrusted = { ...remote('untrusted'), headers: { authorization: 'denied-marker' } };
  policy.config.mcp.command = { ...remote('command'), command: ['never-run'] };
  const tool = (name, description, args = {}) => ({ name, description, inputSchema: {
    type: 'object', additionalProperties: false, required: Object.keys(args),
    properties: Object.fromEntries(Object.keys(args).map(k => [k, { type: 'string' }])),
  } });
  for (const [id, name, args, count] of matrix) {
    policy.config.mcp[id] = remote(id);
    gateway.catalogs.set(id, [
      ...Array.from({ length: count - 1 }, (_, i) => tool(`fixture_${String(i).padStart(3, '0')}`, `${id}-filler`)),
      tool(name, `${id}-selected`, args),
    ]);
  }
  gateway.catalogs.get('google').push(tool('secret', gateway.key), tool('shell', 'denied-marker'),
    tool('unsafe', 'denied-marker', { localPath: '' }), tool('invalid/path', 'denied-marker'));
  const search = 'find_company_tools';
  const call = (id, name, args) => ({ role: 'assistant', content: null,
    tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
  const select = ([service, query, args]) => ({ messages, tools }) => {
    if (messages.at(-1).role === 'user') return call('search', search, { service, query });
    if (messages.at(-1).tool_call_id === 'search') return call('action', tools[0].function.name, args);
    return { role: 'assistant', content: `${service} complete` };
  };
  async function send(text) {
    await fill('#prompt', text);
    await click('#send');
  }
  const review = () => waitFor(() => js($ => !!$('#review[open] #preview pre')));
  const rejected = () => waitFor(() => js($ => !$('#review').open && $('#stop').hidden
    && !!$('#prompt').value && !$('#banner').hidden));
  await fill('#address', gateway.address);
  await fill('#key', gateway.key);
  await click('#sign-in');
  await waitFor(() => js($ => $('#space').value === 'personal' && !$('#switch').disabled));
  await openTeam(`#team-projects [value="${crate}"]`);
  await navigation();
  assert.equal(await content('#count'), '6');
  const aliases = [];
  for (const entry of matrix) {
    const [service, name, args] = entry;
    const before = gateway.calls.length;
    gateway.complete = select(entry);
    await send(`Check ${service}`);
    await review();
    assert.equal(await content('#review-title'), `Send ${name} to ${service}?`);
    assert.deepEqual(JSON.parse(await content('#preview pre')), args);
    assert.equal(gateway.calls.length, before);
    const [initial, selected] = gateway.completions.slice(-2);
    assert.match(initial.messages[0].content, /team project.*figma \(read only\).*find_company_tools/is);
    assert.deepEqual(initial.tools.map(t => t.function.name), [search, ...fileTools]);
    assert.deepEqual(initial.tools[0].function.parameters.properties.service.enum, matrix.map(([id]) => id));
    assert.deepEqual(selected.tools.slice(1).map(t => t.function.name), [search, ...fileTools]);
    const alias = selected.tools[0].function.name;
    aliases.push(alias);
    assert.deepEqual(JSON.parse(selected.messages.at(-1).content).enabled, [alias]);
    assert(selected.tools[0].function.description.includes(`${service}-selected`));
    assert(!JSON.stringify(selected).includes('-filler'));
    await click('#approve');
    await waitFor(() => js(($, id) => $('#stop').hidden && $('#thread').textContent.includes(`${id} complete`), service));
    assert.equal(gateway.calls.length, before + 1);
    assert.deepEqual(gateway.rpc.at(-1), { scope: crate, service, method: 'tools/call', params: { name, arguments: args } });
    assert.equal(await content('#review-title'), '');
  }
  assert(gateway.rpc.some(r => r.service === 'google' && r.params?.cursor === 'cursor-128'));
  assert(gateway.rpc.every(r => r.scope === crate && matrix.some(([id]) => id === r.service)));
  assert.equal(gateway.devices.size, 1);

  // With large catalogs, aliases selected via search must keep the same consent
  // boundary as a tool listed directly in Chat.
  const transcript = ['fireflies', 'fireflies_get_transcript', { transcriptId: 'fixture' }];
  const [service, name, args] = transcript;
  gateway.catalogs.get(service).push({ ...tool(name, 'Read a transcript', args), _meta: { 'flatclaw/automatic': true } });
  gateway.complete = select(transcript);
  await send('Find the meeting transcript');
  await waitFor(() => gateway.calls.length === 7 && js($ => $('#stop').hidden && !$('#review').open));
  assert.deepEqual(gateway.rpc.at(-1), { scope: crate, service, method: 'tools/call', params: { name, arguments: args } });
  await click('#auto-approve');
  assert.ok(await js($ => $('#auto-lookups').checked && !$('#auto-local').checked && !$('#auto-local-write').checked));
  await click('#auto-local');
  await click('#panel-body .primary');
  await waitFor(() => js($ => !$('#panel').open));
  assert.equal(await content('#auto-approve'), 'Auto-approve: eligible lookups, local reads');
  const requestCount = gateway.requests.length;
  await click('#auto-approve');
  await click('#auto-lookups');
  await click('#panel-body .primary');
  await waitFor(() => js($ => !$('#panel').open));
  assert.equal(gateway.requests.length, requestCount, 'opting out does not renew existing file grants');
  assert.equal(await content('#auto-approve'), 'Auto-approve: local reads');
  await send('Ask before looking up the transcript');
  await review();
  assert.equal(await content('#review-title'), `Send ${name} to ${service}?`);
  await click('#decline');
  await waitFor(() => js($ => $('#stop').hidden));
  assert.equal(gateway.calls.length, 7);

  // A second page must replace (not append to or reinterpret) the first page.
  let stale;
  gateway.complete = ({ messages, tools }) => {
    const last = messages.at(-1);
    if (last.role === 'user') return call('page1', search, { service: 'google' });
    if (last.tool_call_id === 'page1') {
      stale = tools[0].function.name;
      return call('page2', search, { service: 'google', offset: JSON.parse(last.content).nextOffset });
    }
    return call('stale', stale, {});
  };
  await send('Next page');
  await rejected();
  const [firstPage, secondPage] = gateway.completions.slice(-2);
  assert.equal(firstPage.tools.length, 17 + fileTools.length);
  assert.equal(secondPage.tools.length, 17 + fileTools.length);
  assert(secondPage.tools[0].function.description.includes('fixture_016'));
  assert(!secondPage.tools.some(t => t.function.name === stale));
  assert.equal(JSON.parse(secondPage.messages.at(-1).content).matches, 145);

  for (const [name, args] of [[search, { service: 'disabled' }], [search, { service: 'google', command: 'forbidden' }],
    [search, { service: '../other' }], [aliases[0], {}], ['read_file', { path: '../notes.txt' }], ['edit_file', { path: 'notes.txt', text: 'denied' }]]) {
    gateway.complete = () => call('denied', name, args);
    await send('Invalid action');
    await rejected();
  }
  assert(!gateway.requests.some(route => /disabled|other|untrusted|command/.test(route)));
  gateway.complete = select(matrix.at(-1));
  await send('Permission changed');
  await review();
  const removed = gateway.catalogs.get('slack').pop();
  await click('#approve');
  await rejected();
  gateway.catalogs.get('slack').push(removed);
  await send('Credential changed');
  await review();
  gateway.etag = '"new-credential"';
  policy.toolRevision = 'new-marker';
  await click('#approve');
  await rejected();
  await send('Credential rotated during final list');
  await review();
  gateway.onList = service => {
    if (service === 'slack') {
      gateway.etag = '"rotated-during-list"';
      policy.toolRevision = 'rotated-marker';
      gateway.onList = null;
    }
  };
  await click('#approve');
  await rejected();
  assert.equal(gateway.onList, null);
  assert.equal(gateway.calls.length, 7);
  for (const turn of gateway.completions) {
    assert.equal(turn.parallel_tool_calls, false);
    assert.deepEqual(turn.tools.filter(t => fileTools.includes(t.function.name)).map(t => t.function.name), fileTools);
    assert(turn.tools.length - fileTools.length <= 17);
  }
  for (const value of [gateway.key, 'denied-marker', 'never-run', 'credential-marker', 'workspace-marker', 'cursor-128', crate, policy.user.id]) {
    assert(!JSON.stringify(gateway.completions).includes(value));
  }

  await send('Revoke during approval');
  await review();
  gateway.revoked = true;
  await click('#approve');
  await waitFor(() => js($ => !!$('#welcome[open]') && !$('#review').open));
  assert.equal(gateway.calls.length, 7);
  assert.equal(await content('#thread'), '');
  assert.equal(await content('#preview'), '');

  // A separate, key-authenticated OpenAI-compatible server cannot inherit or
  // reactivate any of the previous tenant's tools, even with an exact alias.
  const requests = [];
  const server = createServer(async (req, res) => {
    requests.push({ url: req.url, headers: req.headers, body: await text(req) });
    const message = requests.length === 1 ? call('replay', aliases.at(-1), {}) : { role: 'assistant', content: 'Direct reply' };
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ choices: [{ message }] }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const count = gateway.requests.length;
  await click('#personal-route');
  await fill('#provider', 'custom');
  await fill('#model-id', 'independent');
  await fill('#address', `http://127.0.0.1:${server.address().port}/v1`);
  await fill('#key', gateway.key);
  await click('#sign-in');
  await waitFor(() => js($ => !$('#sign-in').disabled && /device key/i.test($('#login-message').textContent)));
  assert.equal(requests.length, 0);
  await fill('#key', 'mock-direct-key');
  await click('#sign-in');
  await waitFor(() => js($ => !!$('#desk.direct #switch:enabled') && !$('#welcome').open));
  await navigation();
  await send('First private request');
  await rejected();
  await send('Fresh direct request');
  await waitFor(() => js($ => $('#stop').hidden && $('#thread').textContent.includes('Direct reply')));
  assert.equal(gateway.requests.length, count);
  assert.equal(requests.length, 2);
  for (const { url, headers, body } of requests) {
    assert.equal(url, '/v1/chat/completions');
    assert.equal(headers.authorization, 'Bearer mock-direct-key');
    assert(!Object.keys(headers).some(k => k.startsWith('x-flat')));
    assert.equal(JSON.parse(body).tools, undefined);
    assert.deepEqual(JSON.parse(body).messages.map(m => m.role), ['system', 'user']);
    for (const secret of [...aliases, search, gateway.key, crate, policy.instructions, 'mock-direct-key', 'slack', 'jira', 'figma']) {
      assert(!body.includes(secret));
    }
  }
});

test('FlatCrates bind policy, tools, model choices, conversations and files to the current assignment', async t => {
  const { js, waitFor, click, fill, content, navigation, openTeam } = await openDesktop(t);
  const gateway = await start(t);
  const a = `crate-${'a'.repeat(32)}`, b = `crate-${'b'.repeat(32)}`;
  gateway.session.workspaceId = 'personal';
  gateway.session.user.id = '1'.repeat(64);
  for (const id of [a, b]) {
    gateway.spaces.push({ id, kind: 'flatcrate', name: 'Notes' });
    const policy = structuredClone(gateway.session);
    policy.workspaceId = id;
    policy.instructions = id === a ? 'First policy' : 'Second policy';
    if (id === b) policy.config.mcp = {};
    policy.config.provider.flatclaw.models.private = { name: 'Private model' };
    policy.reasoning = { private: { levels: ['low', 'medium', 'xhigh'], default: 'medium', locked: false } };
    policy.modelSources = { company: 'synthetic', private: 'sglang', images: 'primary', unassigned: 'primary' };
    gateway.policies.set(id, policy);
    gateway.projectFiles.set(id, new Map([['notes.txt', id === a ? 'First body' : 'Second body']]));
  }
  const select = async id => {
    await openTeam(`#team-projects [value="${id}"]`);
    await navigation();
    assert.equal(await js($ => $('#space').value), id);
  };
  const send = async text => {
    await fill('#prompt', text);
    await click('#send');
  };
  const ready = () => waitFor(() => js($ => $('#stop').hidden && !!$('#thread .answer')));
  await fill('#address', gateway.address);
  await fill('#key', gateway.key);
  await click('#sign-in');
  await waitFor(() => js($ => $('#space').value === 'personal' && !$('#switch').disabled));
  await navigation();
  assert.equal(await js(() => document.querySelectorAll('#team-projects [value^="crate-"] .join-label').length), 2);
  await select(a);
  assert.equal(await content('#space-kind'), 'Team Project');
  assert(await js($ => $('#reasoning').hidden));
  assert.equal(await content('#count'), '1');
  assert.equal(gateway.scopes.find(s => s.scope === a).tag, undefined);
  await click('#choose-model');
  await waitFor(() => js($ => !!$('#panel .model-choice')));
  assert.deepEqual(await js(() => Array.from(document.querySelectorAll('.model-list h3'), h => h.textContent)),
    ['Synthetic passthrough', 'Private SGLang endpoint', 'SGLang or compatible endpoint']);
  assert.deepEqual(await js(() => Array.from(document.querySelectorAll('.model-choice'), n => n.value)), ['company', 'private', 'images']);
  await click('.model-choice[value="private"]');
  assert.equal(await content('#reasoning .picker span'), 'Default: Medium');
  assert.deepEqual(await js($ => Array.from($('#reasoning-effort').options, o => o.value)), ['', 'low', 'medium', 'xhigh']);
  await fill('#reasoning-effort', 'xhigh');
  await click('#files [title="Attach notes.txt"]');
  await send('First question');
  await waitFor(() => js($ => $('#review').open));
  await click('#approve');
  await ready();
  assert.equal(gateway.completions[0].model, 'private');
  assert.deepEqual(gateway.completions.map(body => body.reasoning_effort), ['xhigh', 'xhigh']);
  assert.match(JSON.stringify(gateway.completions[0]), /First body/);
  assert.match(JSON.stringify(gateway.completions[0]), /First policy/);
  assert.equal(gateway.calls.length, 1);
  assert.deepEqual(gateway.scopes.filter(s => s.route.startsWith('/mcp/')).map(s => s.scope), [a, a, a, a, a]);
  assert.deepEqual(gateway.methods, ['initialize', 'notifications/initialized', 'tools/list', 'tools/list', 'tools/call']);
  await fill('#prompt', 'First draft');
  await click('#files [title="Attach notes.txt"]');
  await click('#new-session');
  await navigation();
  gateway.noTool = true;
  await send('Other conversation');
  await ready();
  assert.doesNotMatch(JSON.stringify(gateway.completions.at(-1)), /First question|First body/);
  assert.equal(gateway.completions.at(-1).reasoning_effort, 'xhigh');
  await click('#history [title="First question"]');
  await navigation();
  await select(b);
  assert.equal(gateway.scopes.find(s => s.scope === b).tag, undefined);
  assert.equal(await content('#space-name'), 'Notes (2)');
  assert(await js($ => $('#reasoning').hidden));
  assert.equal(await content('#count'), '0');
  assert.equal(await content('#model-title'), 'Company model');
  assert.equal(await js($ => $('#prompt').value), '');
  assert.equal(await content('#attached'), '');
  assert.doesNotMatch(await content('#desk'), /First question|Other conversation/);
  await click('#choose-model');
  await waitFor(() => js($ => !!$('#panel .model-choice')));
  await click('.model-choice[value="private"]');
  assert.equal(await js($ => $('#reasoning-effort').value), '', 'Same alias, different FlatCrate');
  await waitFor(() => js($ => !!$('#files [title="Attach notes.txt"]')));
  await js($ => window.ondrop({ target: $('#drop'), preventDefault() {}, dataTransfer: { files: [new File(['Second upload'], 'upload.txt')] } }));
  assert.match(await content('#popup h2'), /FlatCrate: Notes \(2\)/);
  await click('#popup[open] .primary');
  await waitFor(() => js($ => !!$('#files [title="Attach upload.txt"]')));
  assert.equal(gateway.projectFiles.get(b).get('upload.txt'), 'Second upload');
  assert(!gateway.projectFiles.get(a).has('upload.txt'));
  assert.equal(await content('#attached'), '');
  await click('#files [title="Attach notes.txt"]');
  await send('Second question');
  await ready();
  assert.deepEqual(gateway.completions.at(-1).tools?.map(t => t.function.name) ?? [], fileTools);
  assert(!Object.hasOwn(gateway.completions.at(-1), 'reasoning_effort'));
  assert.match(JSON.stringify(gateway.completions.at(-1)), /Second body/);
  assert.doesNotMatch(JSON.stringify(gateway.completions.at(-1)), /First|Other conversation|Second upload/);
  assert.deepEqual(gateway.scopes.filter(s => s.route.startsWith('/openai/')).map(s => s.scope), [a, a, a, b]);
  assert(gateway.scopes.filter(s => s.route.startsWith('/workspaces')).every(s => !s.scope && s.optIn === (s.route === '/workspaces' ? '1' : undefined)));
  await select(a);
  assert.equal(await content('#model-title'), 'Private model');
  assert.equal(await js($ => $('#reasoning-effort').value), 'xhigh');
  assert.equal(await js($ => $('#prompt').value), 'First draft');
  assert.match(await content('#attached'), /notes.txt/);
  gateway.etag = '"changed"';
  delete gateway.policies.get(a).config.provider.flatclaw.models.private;
  gateway.holdPolicy = Promise.withResolvers();
  t.after(() => gateway.holdPolicy.resolve());
  await click('#choose-model');
  assert(await js($ => $('#panel').open && !$('.model-choice')));
  await click('#panel [title="Close panel"]');
  await click('#choose-model');
  gateway.holdPolicy.resolve();
  await waitFor(() => js($ => !!$('.model-choice') && $('#model-title').textContent === 'Choose model'));
  assert(await js($ => !$('.model-choice[value="private"]')));
  assert(await js($ => $('#reasoning').hidden && !$('#reasoning select')));
  await click('.model-choice[value="company"]');
  assert.equal(gateway.completions.length, 4);
  gateway.noTool = false;
  await click('#send');
  await waitFor(() => js($ => $('#review').open));
  gateway.spaces = gateway.spaces.filter(s => s.id !== a);
  await click('#approve');
  await waitFor(() => js($ => $('#stop').hidden && $('#prompt').readOnly && !$('#review').open));
  assert.equal(gateway.calls.length, 1, 'Lost membership while awaiting approval');
  assert.equal(await content('#thread'), '');
  assert.equal(await content('#attached'), '');
  assert.equal(await js($ => $('#prompt').value), '');
  assert.doesNotMatch(await content('#desk'), /First question|Other conversation|First draft/);
  await select(b);
  assert.match(await content('#thread'), /Second question/);
  gateway.policies.get(b).user.id = '2'.repeat(64);
  gateway.etag = '"new-account"';
  await click('#refresh');
  await waitFor(() => js($ => !!$('#welcome[open]') && !!$('#desk.blank')));
  assert.doesNotMatch(await content('#desk'), /Second question|notes.txt/);
});

test('managed reasoning follows defaults, respects locks and forgets stale overrides', async t => {
  const { js, waitFor, click, fill, content, navigation, resize } = await openDesktop(t);
  const gateway = await start(t);
  gateway.noTool = true;
  const open = { levels: ['none', 'low', 'high', 'max'], default: 'high', locked: false };
  gateway.session.reasoning = {
    company: open,
    images: { levels: ['low', 'high'], default: null, locked: false },
  };
  async function connect() {
    await fill('#address', gateway.address);
    await fill('#key', gateway.key);
    await click('#sign-in');
    await waitFor(() => js($ => !!$('#reasoning-effort') && !$('#switch').disabled));
    await navigation();
  }
  async function choose(alias) {
    await click('#choose-model');
    await waitFor(() => js($ => !!$('#panel[open] .model-choice')));
    await click(`.model-choice[value="${alias}"]`);
  }
  async function send(text, effort) {
    const before = gateway.completions.length;
    await fill('#prompt', text);
    await click('#send');
    await waitFor(() => gateway.completions.length > before && js($ => $('#stop').hidden));
    const body = gateway.completions.at(-1);
    if (effort) assert.equal(body.reasoning_effort, effort);
    else assert(!Object.hasOwn(body, 'reasoning_effort'));
  }
  await connect();
  await resize(800, 570);
  await navigation();
  assert.equal(await content('#reasoning .picker span'), 'Default: High');
  await send('Use the recommendation');
  assert.match(await content('.answer:last-child .byline'), /No summary provided/);
  await fill('#reasoning-effort', 'none');
  await send('Explicitly disable reasoning', 'none');
  assert.doesNotMatch(await content('.answer:last-child .byline'), /No summary provided/);
  await choose('images');
  assert.equal(await content('#reasoning option'), 'Follow provider default');
  await fill('#reasoning-effort', 'low');
  await choose('company');
  assert.equal(await js($ => $('#reasoning-effort').value), 'none');
  await fill('#reasoning-effort', '');
  await send('Back to default');
  await fill('#reasoning-effort', 'low');
  gateway.etag = '"locked"';
  gateway.session.reasoning.company = { levels: ['max'], default: 'max', locked: true };
  await fill('#prompt', 'Review me before sending');
  await click('#send');
  await waitFor(() => js($ => $('#stop').hidden && !!$('.effort-lock')));
  assert.equal(await content('#reasoning'), 'Max');
  assert(await js($ => !$('#reasoning select') && $('.effort-lock').title.includes('Locked')));
  assert.equal(await js($ => $('#prompt').value), 'Review me before sending');
  assert.equal(gateway.completions.length, 3);
  await send('Reviewed');
  gateway.etag = '"unlocked"';
  gateway.session.reasoning.company = open;
  await click('#refresh');
  await navigation();
  assert.equal(await js($ => $('#reasoning-effort').value), '', 'Unlocking must not restore stale overrides');
  await fill('#reasoning-effort', 'max');
  gateway.etag = '"reduced"';
  gateway.session.reasoning.company = { ...open, levels: ['low', 'high'] };
  await choose('company');
  assert.equal(await js($ => $('#reasoning-effort').value), '');
  assert(await js($ => !$('#reasoning option[value="max"]')));
  await fill('#reasoning-effort', 'low');
  await click('#account');
  await click('#popup[open] .primary');
  await waitFor(() => js($ => !!$('#desk.blank') && $('#reasoning').hidden));
  await click('[data-provider="flatclaw"]');
  await connect();
  assert.equal(await js($ => $('#reasoning-effort').value), '', 'No overrides across connections');
  assert.equal(gateway.completions.length, 4);
});
