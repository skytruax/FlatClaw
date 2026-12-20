import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { Direct, directCredentials } from '../main/direct.cjs';
import { Message, MiB } from '../main/gateway.cjs';

const bounded = { timeout: 5_000 };
const key = 'test-only-secret';
const model = 'syn:large:text';
const messages = [{ role: 'user', content: 'Look it up.' }];
const tools = [{ type: 'function', function: {
  name: 'lookup', description: 'Look up an item', parameters: { type: 'object', properties: { item: { type: 'integer' } } },
} }];
const call = { type: 'function', id: 'first', function: { name: 'lookup', arguments: '{"item":42}' } };
const answer = { choices: [{ message: { role: 'assistant', content: 'Ready' }, finish_reason: 'stop' }] };
const json = (res, data, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
const sse = res => res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
const frame = (delta, finish_reason = null) => `data:${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`;

async function provider(t, reply, token = key) {
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
    requests.push({ url: req.url, method: req.method, auth: req.headers.authorization, body });
    reply(res, req);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = `http://127.0.0.1:${server.address().port}/v1`;
  const api = new Direct(directCredentials({ provider: 'custom', address, model, key: token }));
  t.after(() => { api.close(); server.close(); server.closeAllConnections(); });
  return { api, requests, address };
}

test('explicit authenticated model discovery and manual selection stay on the original connection', bounded, async t => {
  const data = [{ id: 'vendor/model:7b', name: key }, { id: 'vendor/model:7b' }, { id: model }, { id: key },
    null, { id: 42 }, { id: 'not a model' }, { id: 'x'.repeat(201) }, ...Array.from({ length: 250 }, (_, i) => ({ id: `m${i}` }))];
  const { api, requests, address } = await provider(t, (res, req) => json(res, req.method === 'GET' ? { data } : answer));
  assert.equal(requests.length, 0);
  const ids = await api.models();
  assert.deepEqual(requests, [{ url: '/v1/models', method: 'GET', auth: `Bearer ${key}`, body: undefined }]);
  assert.deepEqual(ids.slice(0, 3), [model, 'vendor/model:7b', 'm0']);
  assert.equal(ids.length, 200);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(api.rules.models.map(m => m.id), ids);
  for (const invalid of ['', '  ', 'x\ny', 'x?key', 'x'.repeat(201), null, {}]) {
    assert.throws(() => api.setModel(invalid), /valid chat model ID/);
  }
  assert.equal(api.rules.model, model);
  const manual = 'org/unlisted@v1+new';
  api.setModel(` ${manual} `);
  api.setModel(manual);
  assert.equal(api.rules.model, manual);
  assert.equal(api.rules.models.filter(m => m.id === manual).length, 1);
  assert.equal(api.rules.models.length, 200);
  assert.equal(api.view().address, address);
  assert(!JSON.stringify(api.view()).includes(key));
  assert.equal(requests.length, 1);
  assert.deepEqual(await api.complete({ messages, tools: [], stream: true, stream_options: { include_usage: true } }, t.signal), answer);
  assert.deepEqual(requests[1], { url: '/v1/chat/completions', method: 'POST', auth: `Bearer ${key}`,
    body: { model: manual, messages, stream: false } });
  assert.equal((await api.models())[0], manual);
});

test('Kilo function schemas and tool messages round-trip in JSON, including a JSON answer to a stream request', bounded, async t => {
  const assistant = { role: 'assistant', content: null, tool_calls: [call] };
  const request = { choices: [{ message: assistant, finish_reason: 'tool_calls' }] };
  const { api, requests } = await provider(t, res => json(res, requests.length === 1 ? request : answer), '');
  const input = { model: 'vendor/model', messages, tools, tool_choice: { type: 'function', function: { name: 'lookup' } } };
  assert.deepEqual(await api.complete(input, t.signal), request);
  assert.deepEqual(requests[0].body, { ...input, stream: false });
  assert.equal(requests[0].auth, undefined);
  const followup = [...messages, assistant, { role: 'tool', tool_call_id: call.id, content: 'Found' }];
  const deltas = [];
  assert.deepEqual(await api.complete({ messages: followup }, t.signal, text => deltas.push(text)), answer);
  assert.deepEqual(deltas, ['Ready']);
  assert.deepEqual(requests[1].body, { model, messages: followup, stream: true });
  assert.equal(requests.length, 2);
});

test('SSE delivers text before EOF across split UTF-8, CRLF and multi-line events, stopping at [DONE]', bounded, async t => {
  const middle = Buffer.from('data: {"choices":[{"delta":{"content":"\u96ea"}}]}\r\n\r\ndata: {"choices":[\r');
  const split = middle.indexOf('\u96ea') + 1;
  let response;
  const { api, requests } = await provider(t, res => {
    response = sse(res);
    const first = '\ufeff: keepalive\r\n\r\n' + frame({ role: 'assistant', reasoning_content: 'private' }) + frame({ content: 'A' });
    response.write(Buffer.concat([Buffer.from(first), middle.subarray(0, split)]));
  });
  const deltas = [];
  const result = await api.complete({ messages }, t.signal, text => {
    deltas.push(text);
    // Each write depends on the previous delta, and the server deliberately leaves the connection open.
    if (deltas.length === 1) response.write(middle.subarray(split));
    if (deltas.length === 2) response.write('\ndata: {"delta":{"content":"B"},"finish_reason":"stop"}]}\r\n\r\n' +
      'data: {"choices":[],"usage":{"total_tokens":4}}\n\ndata: [DONE]\n\n' + frame({ content: 'ignored' }));
  });
  assert.deepEqual(deltas, ['A', '\u96ea', 'B']);
  assert.deepEqual(result.choices, [{ index: 0, message: { role: 'assistant', content: 'A\u96eaB' }, finish_reason: 'stop' }]);
  assert.deepEqual(result.usage, { total_tokens: 4 });
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].body, { model, messages, stream: true });
});

test('SSE assembles interleaved function calls by index without emitting arguments as text', bounded, async t => {
  const { api, requests } = await provider(t, res => sse(res).end(
    frame({ tool_calls: [
      { index: 1, id: 'second', type: 'function', function: { name: 'lookup', arguments: '{"item":' } },
      { index: 0, id: 'first', type: 'function', function: { name: 'look', arguments: '{"it' } },
    ] }) + frame({ tool_calls: [{ index: 0, function: { name: 'up', arguments: 'em":42}' } }] }) +
    frame({ tool_calls: [{ index: 1, function: { arguments: '1}' } }] }, 'tool_calls').trimEnd()));
  const input = { model, messages, tools, tool_choice: 'auto' };
  const result = await api.complete(input, t.signal, assert.fail);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].body, { ...input, stream: true });
  assert.equal(result.choices[0].finish_reason, 'tool_calls');
  assert.deepEqual(result.choices[0].message, { role: 'assistant', content: null, tool_calls: [call,
    { type: 'function', id: 'second', function: { name: 'lookup', arguments: '{"item":1}' } },
  ] });
});

test('stop prevents buffered deltas, and closing cancels discovery and future requests', bounded, async t => {
  const stop = new AbortController();
  const { api, requests } = await provider(t, (res, req) => {
    if (req.method === 'GET') { res.write('{"data":['); api.close(); }
    else sse(res).write(frame({ content: 'first' }) + frame({ content: 'second' }));
  });
  const deltas = [];
  await assert.rejects(api.complete({ messages }, stop.signal, text => { deltas.push(text); stop.abort(); }), /Stopped/);
  assert.deepEqual(deltas, ['first']);
  await assert.rejects(api.complete({ messages }, stop.signal), /Stopped/);
  await assert.rejects(api.models(), /Stopped/);
  await assert.rejects(api.complete({ messages }, t.signal), /Stopped/);
  assert.equal(requests.length, 2);
});

test('the completion deadline covers a stalled stream after the first token', bounded, async t => {
  const { api, requests } = await provider(t, res => sse(res).write(frame({ content: 'first' })));
  const deadline = new AbortController();
  const timeout = t.mock.method(AbortSignal, 'timeout', () => deadline.signal);
  const deltas = [];
  await assert.rejects(api.complete({ messages }, t.signal, text => {
    deltas.push(text);
    setImmediate(() => deadline.abort());
  }), /too long/);
  assert.deepEqual(deltas, ['first']);
  assert.equal(timeout.mock.calls[0].arguments[0], 180_000);
  assert.equal(requests.length, 1);
});

test('redirects, key errors and unsupported streams never expose the provider response or replay a turn', bounded, async t => {
  let status = 307;
  let failure = { error: { message: `Streaming not supported: ${key}` } };
  const { api, requests } = await provider(t, res => {
    if (status === 307) return res.writeHead(status, { location: '/wrong' }).end();
    json(res, failure, status);
  });
  await assert.rejects(api.models(), /Could not reach/);
  await assert.rejects(api.complete({ messages }, t.signal, assert.fail), /Could not reach/);
  for (const [code, pattern] of [[401, /Access denied/], [403, /Access denied/], [429, /rate limit/], [400, /streaming/], [200, /streaming/]]) {
    status = code;
    await assert.rejects(api.complete({ messages }, t.signal, assert.fail), error => {
      assert(error instanceof Message);
      assert.match(error.message, pattern);
      assert(!error.message.includes(key));
      if (code === 401 || code === 403) assert.equal(error.code, 'provider_key');
      return true;
    });
  }
  failure = { choices: [{ finish_reason: 'error', message: { content: key } }] };
  await assert.rejects(api.complete({ messages }, t.signal, assert.fail), /streaming/);
  assert.equal(requests.length, 8);
  assert(requests.slice(1).every(r => r.url === '/v1/chat/completions' && r.body.stream));
});

test('malformed, truncated, unsafe or oversized SSE fails closed without a retry', bounded, async t => {
  let payload;
  const { api, requests } = await provider(t, res => sse(res).end(payload));
  for (const [index, [data, pattern]] of [
    [`data: {"error":{"message":"${key}"}}\n\n`, /streaming/],
    [`event: error\ndata: ${key}\n\n`, /streaming/],
    [`data: ${key}\n\n`, /valid Chat/],
    [Buffer.from([0xc3, 0x28]), /valid Chat/],
    [frame({ tool_calls: [{ index: 0, ...call }] }), /before the reply was complete/],
    [frame({ tool_calls: [{ index: 1000000, ...call }] }, 'tool_calls'), /tool details/],
    [frame({ tool_calls: [{ index: 0, ...call, providerExecuted: true }] }, 'tool_calls'), /tool details/],
    [Buffer.alloc(8 * MiB + 1, 'x'), /too large/],
  ].entries()) {
    payload = data;
    await assert.rejects(api.complete({ messages, tools }, t.signal, assert.fail), error =>
      error instanceof Message && pattern.test(error.message) && !error.message.includes(key));
    assert.equal(requests.length, index + 1);
  }
});
