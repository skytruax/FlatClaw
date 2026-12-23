import assert from 'node:assert/strict';
import { test } from 'node:test';
import { start } from './server.mjs';
import { openDesktop } from './window.mjs';

test('Gateway-marked private operations and review submissions do not ask twice or replay', async t => {
  const gateway = await start(t);
  const { js, waitFor, fill, click, content, navigation } = await openDesktop(t);
  gateway.session.workspaceId = 'personal';
  gateway.session.user.id = '1'.repeat(64);
  gateway.session.config.mcp = { private: { type: 'remote', enabled: true, url: '${FLATCODE}/mcp/private' } };
  const args = { name: 'fixture' };
  const action = { name: 'save_draft', inputSchema: { type: 'object', required: ['name'],
    properties: { name: { type: 'string' } }, additionalProperties: false }, _meta: { 'flatclaw/authorized': true } };
  gateway.catalogs.set('private', [action]);
  gateway.complete = ({ tools, messages }) => ({ role: 'assistant', content: null, tool_calls: [{
    id: messages.at(-1).role === 'user' ? 'first' : 'duplicate', type: 'function',
    function: { name: tools[0].function.name, arguments: JSON.stringify(args) },
  }] });
  await fill('#address', gateway.address);
  await fill('#key', gateway.key);
  await click('#sign-in');
  await waitFor(() => js($ => $('#space').value === 'personal' && !$('#switch').disabled));
  await navigation();
  async function submit(text, manual = false) {
    const before = gateway.completions.length;
    await fill('#prompt', text);
    await click('#send');
    await waitFor(() => gateway.completions.length > before && js($ => $('#review').open || $('#stop').hidden));
    assert.equal(await js($ => $('#review').open), manual);
    return gateway.completions.length - before;
  }
  assert.equal(await submit('Save a private draft'), 2);
  assert.deepEqual(gateway.calls, [{ name: action.name, arguments: args }]);
  assert.match(await content('#thread'), /not sent again/);
  await click('#auto-approve');
  await click('#auto-lookups');
  await click('#panel-body .primary');
  await waitFor(() => js($ => !$('#panel').open));
  await submit('Review a new draft locally', true);
  await click('#decline');
  await waitFor(() => js($ => $('#stop').hidden));
  assert.equal(gateway.calls.length, 1);

  const review = { 'flatclaw/requiresApproval': true };
  action._meta = { ...review, private: 'do-not-forward' };
  const ref = 'FC-00112233445566778899';
  gateway.result = `Not done yet. This action needs approval (${ref}).`;
  assert.equal(await submit('Propose a new draft'), 1);
  assert.equal(gateway.calls.length, 2);
  assert.deepEqual(gateway.calls[1], { name: action.name, arguments: args, _meta: review });
  assert.match(await content('.answer:last-child .prose'), /Not done yet.*human approval/);
  assert.ok(await js(($, id) => !!$(`.review-request[title$="${id}"]`), ref));
  assert.doesNotMatch(JSON.stringify(gateway.completions), /flatclaw\/|do-not-forward/);
});

test('admin-authorized writes recheck, execute once without lookup consent and stop on holds or unconfirmed results', async t => {
  const gateway = await start(t);
  const { js, waitFor, fill, click, content, openTeam, navigation } = await openDesktop(t);
  const scope = `crate-${'a'.repeat(32)}`;
  gateway.session.workspaceId = 'personal';
  gateway.session.user.id = '1'.repeat(64);
  gateway.session.config.mcp = {};
  const team = { ...structuredClone(gateway.session), workspaceId: scope, connectionAccess: { jira: 'write' } };
  team.config.mcp.jira = { type: 'remote', enabled: true, url: '${FLATCODE}/mcp/jira' };
  gateway.policies.set(scope, team);
  gateway.spaces.push({ id: scope, kind: 'flatcrate', name: 'Project', files: 'read' });
  gateway.projectFiles.set(scope, new Map());
  const marker = { 'flatclaw/automaticWrite': true, private: 'private-marker' };
  const write = { name: 'jira_create_issue', inputSchema: { type: 'object', required: ['summary'],
    properties: { summary: { type: 'string' } }, additionalProperties: false }, _meta: marker };
  const args = { summary: 'private-argument' };
  gateway.catalogs.set('jira', [write]);
  gateway.complete = ({ tools }) => ({ role: 'assistant', content: null, tool_calls: [0, 1].map(index => ({
    id: String(index).repeat(32), type: 'function', function: { name: tools[0].function.name, arguments: JSON.stringify(args) },
  })) });
  await fill('#address', gateway.address);
  await fill('#key', gateway.key);
  await click('#sign-in');
  await waitFor(() => js($ => !!$('.team-shortcuts button') && !$('#switch').disabled));
  await openTeam(`#team-projects [value="${scope}"]`);
  await navigation();
  await click('#auto-approve');
  assert.ok(await js($ => $('#auto-lookups').checked));
  await click('#auto-lookups');
  await click('#panel-body .primary');
  await waitFor(() => js($ => !$('#panel').open));
  assert.equal(await js(() => localStorage.getItem('flatcoworker:auto-lookups')), 'false');

  async function submit(text, manual = false) {
    const before = gateway.completions.length;
    await fill('#prompt', text);
    await click('#send');
    await waitFor(() => gateway.completions.length > before && js($ => $('#review').open || $('#stop').hidden));
    assert.equal(await js($ => $('#review').open), manual);
    assert.equal(gateway.completions.length, before + 1);
  }
  gateway.result = 'Created Jira issue [TEST-123](https://example.atlassian.net/browse/TEST-123).';
  await submit('Create a test issue');
  assert.equal(gateway.calls.length, 1);
  const id = gateway.calls[0]._meta['flatclaw/writeId'];
  assert.match(id, /^[a-f0-9]{32}$/);
  assert.notEqual(id, '0'.repeat(32));
  assert.deepEqual(gateway.calls[0], { name: write.name, arguments: args, _meta: { 'flatclaw/writeId': id } });
  assert.ok(gateway.rpc.every(r => r.service === 'jira' && r.scope === scope));
  assert.deepEqual(gateway.methods.slice(-3), ['tools/list', 'tools/list', 'tools/call']);
  assert.match(await content('#thread'), /Completed \(auto-approved\): create issue \/ jira/);
  assert.match(await content('#thread .prose'), /Created Jira issue.*TEST-123/);
  async function followUp(text) {
    const count = await js(() => document.querySelectorAll('#thread .answer').length);
    const before = [gateway.completions.length, gateway.rpc.length];
    await fill('#prompt', text);
    await click('#send');
    await waitFor(() => js(($, n) => $('#stop').hidden && document.querySelectorAll('#thread .answer').length === n + 1, count));
    assert.deepEqual([gateway.completions.length, gateway.rpc.length], before);
    return content('.answer:last-child .prose');
  }
  assert.match(await followUp('What is the ticket link?'), /TEST-123/);

  const ref = 'FC-A1B2C3D4E5F67890ABCD';
  gateway.result = `Not done yet. This action needs approval (${ref}). Review at https://private-url.invalid/`;
  await submit('Submit a different issue');
  assert.equal(gateway.calls.length, 2);
  assert.notEqual(gateway.calls[1]._meta['flatclaw/writeId'], id);
  assert.match(await content('#thread'), /Awaiting human approval/);
  assert.ok(await js(($, reference) => !!$(`.review-request[title$="${reference}"]`), ref));
  const item = {source:'gateway', service:'jira', at:123, reference:ref};
  const receipt = 'Created Jira issue [DEMO-42](https://demo.atlassian.net/browse/DEMO-42).';
  for (const [decision, question, expected, rejection] of [
    ['pending','I approved it',/Pending human approval/], ['approved','Did it go through?',/execution is not confirmed/],
    ['failed','Did you create the ticket?',/failure/], ['denied','What happened?',/Denied/],
    ['failed','What happened?',/issue type/,'jira_type'],
    ['expired','check again',/Expired/], ['missing','status',/Not found/],
    ['unavailable','try again',/verify this request/], ['done',`What's the ticket link for ${ref}?`,/DEMO-42/],
  ]) {
    gateway.inbox = (req, reply) => {
      assert.deepEqual(req, {method:'GET',scope:undefined,query:'',body:''});
      if (decision === 'unavailable') return reply({},503);
      return reply({pending:decision === 'pending' ? [item] : [],
        resolved:['pending','missing'].includes(decision) ? [] : [{...item,decision,rejection,executionSummary:receipt,composedRequest:'private-approval'}],
        incomplete:false,truncated:false});
    };
    const answer = await followUp(question);
    assert.match(answer,expected);
    assert.ok(answer.includes(ref));
    assert.equal(answer.includes('DEMO-42'), decision === 'done');
  }
  assert.equal(await js($ => $('.answer:last-child .prose a').href), 'https://demo.atlassian.net/browse/DEMO-42');
  assert.doesNotMatch(await content('#thread'), /Awaiting human approval|private-approval/);

  gateway.result = 'private-diagnostic';
  await submit('Create an additional issue');
  assert.equal(gateway.calls.length, 3);
  assert.match(JSON.stringify(gateway.completions.at(-1)), /DEMO-42/);
  assert.doesNotMatch(JSON.stringify(gateway.completions.at(-1)), /Not done yet|I approved it/);
  assert.match(await followUp('Did it work?'), /could not be confirmed/);
  assert.match(await content('#thread'), /Unconfirmed.*could not be confirmed.*do not try again/s);
  assert.doesNotMatch(await content('#thread'), /private-|flatclaw\/|[a-f0-9]{32}/);
  assert.doesNotMatch(JSON.stringify(gateway.completions), /private-|flatclaw\//);

  write._meta = { 'flatclaw/automaticWrite': 'true' };
  gateway.result = 'Not done yet. Pending approval in FlatClaw.';
  await submit('Request another issue for review', true);
  await click('#approve');
  await waitFor(() => js($ => $('#stop').hidden));
  assert.deepEqual(gateway.calls[3], { name: write.name, arguments: args });

  write._meta = marker;
  gateway.toolResult = {isError:true, _meta:{'flatclaw/rejection':'jira_fields'}, content:[{type:'text',text:'private-diagnostic'}]};
  await submit('Create a separate issue');
  assert.match(await content('.answer:last-child .prose'), /required fields/);
  assert.doesNotMatch(await content('#thread'), /private-diagnostic/);
  delete gateway.toolResult;
  let lists = 0;
  gateway.onList = () => { if (++lists === 2) delete write._meta; };
  await submit('Create only if still authorized');
  assert.equal(lists, 2);
  assert.equal(gateway.calls.length, 5, 'a revoked automatic write must not be submitted');
});
