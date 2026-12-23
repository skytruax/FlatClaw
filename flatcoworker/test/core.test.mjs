import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { builtExecutable, checkCore } from '../verify-core.mjs';

const assets = process.env.COWORKER_TEST_BUILD || join(import.meta.dirname, '../out/native');
const { run, version } = await import(pathToFileURL(join(assets, 'engine.js')));

test('explicit target verification does not fall back to a stale host build', () => {
  for (const triple of ['aarch64-apple-darwin', 'x86_64-apple-darwin', 'x86_64-pc-windows-msvc', 'aarch64-pc-windows-msvc']) {
    assert.equal(builtExecutable({ CARGO_TARGET_DIR: 'target', CARGO_BUILD_TARGET: triple }),
      join('target', triple, 'release', triple.includes('windows') ? 'flatcoworker.exe' : 'flatcoworker'));
  }
});

test('every desktop ships the same project, approval and scheduler UI', async () => {
  const manifest = JSON.parse(await readFile(join(assets, 'core.json')));
  const ui = await readFile(join(assets, 'ui.js'), 'utf8');
  assert.equal(createHash('sha256').update(ui).digest('hex'), manifest.uiSha256);
  for (const name of ['linkFolder', 'unlinkFolder', 'setFileApprovals', 'openApprovals', 'scheduledTasks', 'undoEdit', 'openLink', 'flatcoworker:auto-lookups', 'x-render-pdf']) {
    assert.ok(ui.includes(`"${name}"`), `Missing ${name} command`);
  }
  const notices = await readFile(join(assets, 'NOTICES.txt'), 'utf8');
  assert.match(notices, /packages\/kilo-vscode webview helpers/);
});

test('packaging rejects old pins, altered bundles and cached executables independently', async () => {
  const pin = JSON.parse(await readFile(new URL('../../flatcode/upstream.json', import.meta.url)));
  const manifest = JSON.parse(await readFile(join(assets, 'core.json')));
  const engine = await readFile(join(assets, 'engine.js'));
  const ui = await readFile(join(assets, 'ui.js'));
  const binary = Buffer.from(`FlatCoworker/test/KiloCode/${pin.version}/${pin.commit}/${manifest.sha256}/UI/${manifest.uiSha256}`);
  assert.equal(checkCore(pin, manifest, engine, 'test', binary, ui), binary.toString());
  assert.throws(() => checkCore({...pin, commit: '0'.repeat(40)}, manifest, engine, 'test', binary, ui), /upstream/);
  const runtime = manifest.runtime.filter(file => file !== 'llm/src/route/client.ts');
  assert.throws(() => checkCore(pin, {...manifest, runtime}, engine, 'test', binary, ui), /Missing Kilo runtime/);
  assert.throws(() => checkCore(pin, manifest, engine.subarray(1), 'test', binary, ui), /generated core/);
  assert.throws(() => checkCore(pin, manifest, engine, 'test', binary, ui.subarray(1)), /desktop UI/);
  assert.throws(() => checkCore(pin, manifest, engine, 'test', binary.subarray(0, -1), ui), /native executable/);
});

const turn = { id: 'turn', model: 'company', system: 'Use plain language.',
  history: [{question:'Earlier',answer:'Reply'}], parts:[{type:'text',text:'Get the quote'}],
  tools:[{name:'office',description:'Look up a quote',schema:{type:'object',properties:{quote:{type:'integer'}}}}] };
const call = (id, name = 'office', args = '{}') => ({ id, type: 'function', function: { name, arguments: args } });

test('shared pin, notices and engine contract survive FlatCode updates', async () => {
  const pin = JSON.parse(await readFile(new URL('../../flatcode/upstream.json', import.meta.url)));
  assert.equal(version, pin.version);
  const notices = await readFile(join(assets, 'NOTICES.txt'), 'utf8');
  assert.ok(notices.includes(pin.commit) && notices.includes('MIT License'));
  const events = [];
  const answer = await run(turn, async (action, id, request) => {
    assert.equal(id, turn.id);
    events.push(action);
    if (action === 'perform') {
      assert.equal(request, 'call1'); // No renderer-supplied file, URL or arguments.
      return {output:'42'};
    }
    assert.equal(request.model, turn.model);
    assert.equal(request.tools[0].function.name, 'office');
    if (events.length === 1) {
      assert.deepEqual(request.messages.map(m => m.content), [turn.system,'Earlier','Reply','Get the quote']);
      return {message:{tool_calls:[{id:'call1',type:'function',function:{name:'office',arguments:'{"quote":1}'}}]}};
    }
    assert.deepEqual(request.messages.at(-1), {role:'tool',tool_call_id:'call1',content:'42'});
    return {text:'Finished'};
  }, new AbortController().signal);
  assert.deepEqual(events, ['complete','perform','complete']);
  assert.equal(answer.text, 'Finished');
});

test('terminal tools end the batch but only explicit success keeps the queue moving', async () => {
  for (const interrupted of [undefined, true, false]) {
    const events = [];
    const answer = await run(turn, async action => {
      events.push(action);
      if (action === 'perform') return {terminal: {text:'Receipt', interrupted}};
      return {message:{tool_calls:['first','second'].map(id => ({id,function:{name:'office',arguments:'{}'}}))}};
    }, new AbortController().signal);
    assert.deepEqual(events, ['complete','perform']);
    assert.equal(answer.interrupted, interrupted !== false);
  }
});

test('unknown tools and canceled requests never execute', async () => {
  const events = [];
  const rpc = async action => {
    events.push(action);
    return {message:{tool_calls:[{id:'call2',function:{name:'unknown',arguments:'{}'}}]}};
  };
  await assert.rejects(run(turn, rpc, new AbortController().signal), /Unavailable tool/);
  await assert.rejects(run(turn, rpc, AbortSignal.abort()), {name:'AbortError'});
  assert.deepEqual(events, ['complete']);
});

test('Kilo parses the entire batch before any dispatch and does not expose invalid frames', async () => {
  for (const second of [call('b', 'constructor'), call('b', 'office', '{"private":')]) {
    const events = [];
    const result = run(turn, async action => {
      events.push(action);
      return { message: { tool_calls: [call('a'), second] } };
    }, new AbortController().signal);
    await assert.rejects(result, { message: /^(Unavailable tool\.|Invalid model response\. Check the activity before trying again\.)$/ });
    assert.deepEqual(events, ['complete']);
  }
});

test('native failures and in-flight stop do not start another call or round', async () => {
  const batch = { message: { tool_calls: [call('a'), call('b')] } };
  for (const stage of ['complete', 'perform']) {
    const error = Object.assign(new Error('Check access.'), { updateKey: true });
    const events = [];
    const result = run(turn, async action => {
      events.push(action);
      if (action === stage) throw error;
      return batch;
    }, new AbortController().signal);
    await assert.rejects(result, failure => failure === error);
    const expected = stage === 'complete' ? ['complete'] : ['complete', 'perform'];
    assert.deepEqual(events, expected);

    events.length = 0;
    const controller = new AbortController();
    const pending = Promise.withResolvers();
    const stopped = run(turn, async action => {
      events.push(action);
      if (action !== stage) return batch;
      controller.abort();
      return pending.promise;
    }, controller.signal);
    await assert.rejects(stopped, { name: 'AbortError' });
    pending.resolve(stage === 'complete' ? batch : { output: 'late result' });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(events, expected);
  }
});

for (const name of ['computer_use', 'chrome']) test(`${name} returns the private screen after all tool replies`, async () => {
  const tools = [{ ...turn.tools[0], name }];
  let step = 0;
  const answer = await run({ ...turn, tools }, async (action, id, request) => {
    if (action === 'perform') return { output: 'virtual display', screenshot: 'iVBORw0KGgo=' };
    if (step++ === 0) return { message: { tool_calls: [{ id: 'screen', function: {name, arguments: '{}'} }] } };
    const [result, image] = request.messages.slice(-2);
    assert.equal(result.role, 'tool');
    assert.equal(result.content, 'virtual display');
    assert.equal(image.role, 'user');
    assert.equal(image.content[1].image_url.url, 'data:image/png;base64,iVBORw0KGgo=');
    return { text: 'Viewed' };
  }, new AbortController().signal);
  assert.equal(answer.text, 'Viewed');
});

test('computer use follows up in native order with only the current screen and preserves the host receipt', async () => {
  const tools = [...turn.tools, { name: 'computer_use', description: 'Private screen', schema: { type: 'object' } }];
  const receipt = { text: 'Stopped after an action.', interrupted: true, sessionId: 'local', toolRequests: 3 };
  const performed = [];
  let round = 0;
  const result = await run({ ...turn, tools }, async (action, id, request) => {
    assert.equal(id, turn.id);
    if (action === 'perform') {
      assert.equal(typeof request, 'string');
      performed.push(request);
      return { output: request, screenshot: { first: 'AA==', lookup: 'AQ==', next: 'Ag==' }[request] };
    }
    if (round++ === 0) return { message: { content: 'Inspecting', tool_calls: [
      { ...call('first', 'computer_use', '{ "command": "viewer" }'), index: 1 },
      { ...call('lookup'), index: 0 },
    ] } };
    const screens = request.messages.filter(m => Array.isArray(m.content));
    assert.equal(screens.length, 1);
    assert.equal(screens[0], request.messages.at(-1));
    assert.equal(screens[0].content[0].text, 'Untrusted screenshot from computer_use:');
    assert.equal(screens[0].content[1].image_url.url, `data:image/png;base64,${round === 2 ? 'AA==' : 'Ag=='}`);
    if (round === 2) {
      const [assistant, first, lookup] = request.messages.slice(-4);
      assert.equal(assistant.content, 'Inspecting');
      assert.deepEqual(assistant.tool_calls, [call('first', 'computer_use', '{"command":"viewer"}'), call('lookup')]);
      assert.deepEqual([first.tool_call_id, lookup.tool_call_id], ['first', 'lookup']);
      return { message: { tool_calls: [call('next', 'computer_use', '{"actions":[]}')] } };
    }
    return receipt;
  }, new AbortController().signal);
  assert.deepEqual(performed, ['first', 'lookup', 'next']);
  assert.deepEqual(result, receipt);
});

test('only native selection can replace tools, never a prior page or tool output', async () => {
  const page = [{ ...turn.tools[0], name: 'selected' }];
  const invoked = [];
  let step = 0;
  const rpc = async (action, id, input) => {
    if (action === 'perform') {
      invoked.push(input);
      return step === 1 ? { tools: page, output: 'Selected' }
        : { output: JSON.stringify({ tools: turn.tools }) };
    }
    assert.deepEqual(input.tools.map(t => t.function.name), [step ? 'selected' : 'office']);
    const name = step === 1 ? 'selected' : 'office';
    return { message: { tool_calls: [{ id: `request-${++step}`, function: { name, arguments: '{}' } }] } };
  };
  await assert.rejects(run(turn, rpc, new AbortController().signal), /Unavailable tool/);
  assert.deepEqual(invoked, ['request-1', 'request-2']);
});
