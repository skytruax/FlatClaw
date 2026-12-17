import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { credentials, Gateway } from '../main/gateway.cjs';
import { Direct, directCredentials } from '../main/direct.cjs';
import { Chat } from '../main/chat.cjs';
import { keychain } from '../main/keychain.cjs';
import { start, newKey } from './server.mjs';

const input = { text: 'Check pricing', model: 'company', space: 'team', paths: ['Bid A.csv'] };

test('Synthetic uses its fixed chat endpoint and never offers tools or sends device credentials', async t => {
  const login = directCredentials({ provider: 'synthetic', model: 'syn:large:text', address: 'https://example.invalid', key: 'test-only' });
  const api = new Direct(login);
  const chat = new Chat(api, assert.fail, assert.fail);
  assert(!JSON.stringify(api.view()).includes(login.key));
  const send = { text: 'Write a brief', model: login.model, paths: [], local: [] };
  await assert.rejects(chat.send({ ...send, space: 'team' }), /Shared files/);
  await assert.rejects(chat.send({ ...send, paths: ['secret.txt'] }), /Only local/);
  await assert.rejects(chat.send({ ...send, local: [{path:'large.csv',bytes:new Uint8Array(262145)}] }), /smaller file/);
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ choices: [{ message: { content: 'Ready' } }] }));
  assert.equal(await chat.send(send), 'Ready');
  const [url, options] = request.mock.calls[0].arguments;
  assert.equal(url, 'https://api.synthetic.new/openai/v1/chat/completions');
  assert.deepEqual(options.headers, { authorization: 'Bearer test-only', 'content-type': 'application/json' });
  assert.equal(options.redirect, 'error');
  const data = JSON.parse(options.body);
  assert.equal(data.model, login.model);
  assert.equal(data.tools, undefined);
  request.mock.mockImplementation(async () => Response.json({ error: login.key }, {status: 401}));
  await assert.rejects(chat.send(send), error => /Access denied/.test(error.message) && !error.message.includes(login.key));
});

test('direct profiles validate endpoints, reject device keys and round-trip in secure storage', t => {
  const opts = { provider: 'custom', address: 'http://127.0.0.1:11434/v1/', model: 'vendor/model:7b', key: '' };
  assert.equal(directCredentials(opts).address, 'http://127.0.0.1:11434/v1');
  for (const address of ['http://example.invalid', 'https://user@example.invalid/v1', 'https://example.invalid/v1?a=b', 'file:///tmp', 'https://example.invalid/v1/chat/completions']) {
    assert.throws(() => directCredentials({ ...opts, address }));
  }
  assert.throws(() => directCredentials({ ...opts, key: newKey() }), /device key/);
  assert.throws(() => directCredentials({ ...opts, provider: 'synthetic' }), /API key/);
  const login = directCredentials({ ...opts, provider: 'openai', key: 'test-only' });
  assert.equal(login.address, 'https://api.openai.com/v1');
  const dir = mkdtempSync(join(tmpdir(), 'direct-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = keychain(join(dir,'saved'), { isEncryptionAvailable: () => true,
    encryptString: data => Buffer.from(data), decryptString: bytes => bytes.toString() }, 'darwin');
  store.save(login);
  assert.deepEqual(store.load(), login);
  store.clear();
  assert.equal(store.load(), null);
});
async function connected(t, confirm = () => true) {
  const state = await start(t);
  const client = new Gateway(credentials(state.address, state.key), e => { state.refused = e.status; });
  await client.refresh();
  const chat = new Chat(client, confirm, message => { state.warning = message; });
  return { client, state, chat };
}

test('only HTTPS or loopback and a complete device key; no redirects', async t => {
  const key = newKey();
  assert.equal(credentials('example.invalid', key).address, 'https://example.invalid');
  for (const url of ['http://server.invalid', 'https://user@example.invalid', 'https://example.invalid/abc', 'file:///example']) {
    assert.throws(() => credentials(url, key));
  }
  assert.throws(() => credentials('localhost', 'not a key'));
  const state = await start(t);
  state.redirect = true;
  await assert.rejects(new Gateway(credentials(state.address, state.key)).refresh(), /Could not reach/);
  assert.deepEqual(state.requests, ['/session']);
});

test('refuse plaintext fallback, protect the complete login and delete on disconnect', t => {
  const dir = mkdtempSync(join(tmpdir(), 'coworker-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'device.bin');
  const login = credentials('test.invalid', newKey());
  let encrypted;
  const fake = {
    isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'basic_text',
    encryptString: data => { encrypted = data; return Buffer.from('opaque'); }, decryptString: () => encrypted,
  };
  const store = keychain(file, fake, 'linux');
  assert.equal(store.save(login), false);
  assert.equal(existsSync(file), false);
  fake.getSelectedStorageBackend = () => 'gnome_libsecret';
  assert.equal(store.save(login), true);
  assert.equal(readFileSync(file, 'utf8'), 'opaque');
  assert.deepEqual(store.load(), login);
  store.clear();
  assert.equal(store.load(), null);
});

test('session projection, conditional refresh and authenticated workspace files', async t => {
  const { client, state } = await connected(t);
  const view = client.view();
  assert(!JSON.stringify(view).includes(state.key));
  assert(!('instructions' in view));
  assert.deepEqual(view.services, ['office']);
  assert.equal(await client.refresh(), false);
  assert.equal((await client.spaces())[1].id, 'team');
  assert.equal((await client.files('team', ''))[0].name, 'Bid A.csv');
  const name = 'Quotes & cost/price #2.csv';
  await client.upload('team', name, Buffer.from('raw'));
  assert.equal(state.files.get(name), 'raw');
  await assert.rejects(client.upload('team', name, Buffer.from('different')), /name is taken/);
  await assert.rejects(client.files('team', '../other'), /Invalid/);
  assert.deepEqual(state.downloads, []);
  assert.equal(state.devices.size, 1);
  assert.match([...state.devices][0], /^[\da-f-]{36}$/);
  state.revoked = true;
  await assert.rejects(client.spaces(), /revoked/);
  assert.equal(state.refused, 401);
});

test('Kilo projects the assigned model, rules, chosen files and confirmed MCP exchange into gateway requests', async t => {
  const { state, chat } = await connected(t, (service, name, args) => {
    assert.equal(service, 'office');
    assert.equal(name, 'lookup');
    assert.deepEqual(args, { quote: 42 });
    return true;
  });
  assert.match(await chat.send(input), /42/);
  assert.deepEqual(state.downloads, ['Bid A.csv']);
  assert.deepEqual(state.methods, ['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
  assert.equal(state.completions[0].model, 'company');
  assert.equal(state.completions[0].stream, false);
  assert(!('stream_options' in state.completions[0]));
  assert.equal(state.completions[0].parallel_tool_calls, false);
  // Kilo's OpenAI projection removes nullable alternatives from the MCP schema.
  assert.deepEqual(state.completions[0].tools, [{ type: 'function', function: {
    name: 't0_office_lookup', description: 'office: Look up a quote',
    parameters: { type: 'object', properties: { quote: { type: 'integer' } } },
  } }]);
  assert.match(state.completions[0].messages[0].content, /Use full sentences/);
  assert.match(state.completions[0].messages[1].content, /Chosen file data/);
  assert.deepEqual(state.completions[1].messages.slice(-2), [
    { role: 'assistant', content: null, tool_calls: [{ id: 'request', type: 'function',
      function: { name: 't0_office_lookup', arguments: '{"quote":42}' } }] },
    { role: 'tool', tool_call_id: 'request', content: 'Quote: 42' },
  ]);
  assert(!JSON.stringify(state.completions).includes('Unselected'));
  assert(!JSON.stringify(state.completions).includes(state.key));
  await chat.send({ ...input, space: 'personal', paths: [] });
  assert(!JSON.stringify(state.completions[2]).includes('Chosen file data'));
});

test('invalid batches cannot prompt or run, including inherited names and over-budget requests', async t => {
  let prompts = 0;
  const { chat, state } = await connected(t, () => { prompts++; return true; });
  const valid = { type: 'function', id: 'request', function: { name: 't0_office_lookup', arguments: '{}' } };
  for (const bad of [
    { ...valid, function: { name: 'constructor', arguments: '{}' } },
    { ...valid, providerExecuted: true },
    ...['[1]', '{', 'null', JSON.stringify({ text: 'x'.repeat(4000) })].map(args =>
      ({ ...valid, function: { ...valid.function, arguments: args } })),
  ]) {
    state.batch = [valid, { ...bad, id: 'other' }];
    await assert.rejects(chat.send(input), /unavailable|details/);
  }
  state.batch = Array(7).fill(valid);
  await assert.rejects(chat.send(input), /six company/);
  assert.equal(prompts, 0);
  assert.deepEqual(state.calls, []);
});

test('stopping during confirmation cancels dispatch; MCP refusals survive Effect without replay', async t => {
  const { promise, resolve } = Promise.withResolvers();
  const { chat, state } = await connected(t, () => { resolve(); return approval.promise; });
  const approval = Promise.withResolvers();
  const pending = chat.send(input);
  await promise;
  chat.stop();
  approval.resolve(true);
  await assert.rejects(pending, /Stopped/);
  assert.deepEqual(state.calls, []);
  state.toolFailure = [403, 'tool_not_allowed', 'Company tool access changed.'];
  await assert.rejects(chat.send(input), { status: 403, message: 'Company tool access changed.' });
  assert.equal(state.calls.length, 1);
  assert.equal(state.completions.length, 2);
});

test('denied, unknown and queued tools are never retried', async t => {
  let allow = false;
  const { state, chat } = await connected(t, () => allow);
  assert.match(await chat.send(input), /declined/);
  assert.equal(state.calls.length, 0);
  allow = true;
  state.unavailable = 'not_listed';
  await assert.rejects(chat.send(input), /unavailable/);
  assert.equal(state.calls.length, 0);
  state.unavailable = null;
  state.result = 'Not done yet. This needs approval (FC-123).';
  assert.equal(await chat.send(input), state.result);
  assert.equal(state.calls.length, 1);
  assert.equal(state.completions.length, 3);
});

test('reject unassigned model and unsupported files before download; inline images only', async t => {
  const { state, chat } = await connected(t);
  await assert.rejects(chat.send({ ...input, model: 'other' }), /assigned/);
  await assert.rejects(chat.send({ ...input, paths: ['other.pdf'] }), /plain text/);
  await assert.rejects(chat.send({ ...input, paths: ['other.png'] }), /images/);
  assert.deepEqual(state.downloads, []);
  state.files.set('other.png', 'image bytes');
  state.noTool = true;
  await chat.send({ ...input, model: 'images', paths: ['other.png'] });
  assert.equal(state.completions[0].messages[1].content[2].image_url.url, 'data:image/png;base64,aW1hZ2UgYnl0ZXM=');
  assert(!('tools' in state.completions[0]));
  assert.deepEqual(state.methods, []);
});

test('stop cancels a turn and a policy refusal requests a refresh', async t => {
  const { state, chat } = await connected(t);
  const pending = chat.send(input);
  chat.stop();
  await assert.rejects(pending, /Stopped/);
  state.fail = [403, 'model_not_allowed', 'Choose a different model.'];
  await assert.rejects(chat.send(input), /different model/);
  assert.equal(state.refused, 403);
});
