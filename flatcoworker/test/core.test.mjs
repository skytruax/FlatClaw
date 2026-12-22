import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { run, version } from '../out/native/engine.js';
import { join } from 'node:path';
import { builtExecutable, checkCore } from '../verify-core.mjs';

test('explicit target verification does not fall back to a stale host build', () => {
  for (const triple of ['aarch64-apple-darwin', 'x86_64-apple-darwin', 'x86_64-pc-windows-msvc', 'aarch64-pc-windows-msvc']) {
    assert.equal(builtExecutable({ CARGO_TARGET_DIR: 'target', CARGO_BUILD_TARGET: triple }),
      join('target', triple, 'release', triple.includes('windows') ? 'flatcoworker.exe' : 'flatcoworker'));
  }
});

test('every desktop ships the same project, approval and scheduler UI', async () => {
  const manifest = JSON.parse(await readFile(new URL('../out/native/core.json', import.meta.url)));
  const ui = await readFile(new URL('../out/native/ui.js', import.meta.url), 'utf8');
  assert.equal(createHash('sha256').update(ui).digest('hex'), manifest.uiSha256);
  for (const name of ['linkFolder', 'unlinkFolder', 'setFileApprovals', 'openApprovals', 'scheduledTasks', 'undoEdit', 'openLink', 'flatcoworker:auto-lookups', 'x-render-pdf']) {
    assert.ok(ui.includes(`"${name}"`), `Missing ${name} command`);
  }
  const notices = await readFile(new URL('../out/native/NOTICES.txt', import.meta.url), 'utf8');
  assert.match(notices, /packages\/kilo-vscode webview helpers/);
});

test('packaging rejects old pins, altered bundles and cached executables independently', async () => {
  const pin = JSON.parse(await readFile(new URL('../../flatcode/upstream.json', import.meta.url)));
  const manifest = JSON.parse(await readFile(new URL('../out/native/core.json', import.meta.url)));
  const engine = await readFile(new URL('../out/native/engine.js', import.meta.url));
  const ui = await readFile(new URL('../out/native/ui.js', import.meta.url));
  const binary = Buffer.from(`FlatCoworker/test/KiloCode/${pin.version}/${pin.commit}/${manifest.sha256}/UI/${manifest.uiSha256}`);
  assert.equal(checkCore(pin, manifest, engine, 'test', binary, ui), binary.toString());
  assert.throws(() => checkCore({...pin, commit: '0'.repeat(40)}, manifest, engine, 'test', binary, ui), /upstream/);
  assert.throws(() => checkCore(pin, manifest, engine.subarray(1), 'test', binary, ui), /generated core/);
  assert.throws(() => checkCore(pin, manifest, engine, 'test', binary, ui.subarray(1)), /desktop UI/);
  assert.throws(() => checkCore(pin, manifest, engine, 'test', binary.subarray(0, -1), ui), /native executable/);
});

const turn = { id: 'turn', model: 'company', system: 'Use plain language.',
  history: [{question:'Earlier',answer:'Reply'}], parts:[{type:'text',text:'Get the quote'}],
  tools:[{name:'office',description:'Look up a quote',schema:{type:'object',properties:{quote:{type:'integer'}}}}] };

test('shared pin, notices and engine contract survive FlatCode updates', async () => {
  const pin = JSON.parse(await readFile(new URL('../../flatcode/upstream.json', import.meta.url)));
  assert.equal(version, pin.version);
  const notices = await readFile(new URL('../out/native/NOTICES.txt', import.meta.url), 'utf8');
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

test('computer use returns the private screen after all tool replies', async () => {
  const tools = [{ ...turn.tools[0], name: 'computer_use' }];
  let step = 0;
  const answer = await run({ ...turn, tools }, async (action, id, request) => {
    if (action === 'perform') return { output: 'virtual display', screenshot: 'iVBORw0KGgo=' };
    if (step++ === 0) return { message: { tool_calls: [{ id: 'screen', function: {name: 'computer_use', arguments: '{}'} }] } };
    const [result, image] = request.messages.slice(-2);
    assert.equal(result.role, 'tool');
    assert.equal(result.content, 'virtual display');
    assert.equal(image.role, 'user');
    assert.equal(image.content[1].image_url.url, 'data:image/png;base64,iVBORw0KGgo=');
    return { text: 'Viewed' };
  }, new AbortController().signal);
  assert.equal(answer.text, 'Viewed');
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
