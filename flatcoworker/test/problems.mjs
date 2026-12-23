import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { json } from 'node:stream/consumers';
import { test } from 'node:test';
import { newKey } from './server.mjs';
import { openDesktop } from './window.mjs';

// The Gateway's fixed sentences for a failed call (mcp/public/problems.mjs).
const refused = "The tool did not accept these arguments. Check them against the tool's input and try again. Details: arguments/quote must be 42";
const credential = "The provider refused the saved credential or its permissions for this request. Check this service's connection in the Portal.";

test('a refused argument list returns to the model, any other failure ends the turn with its reason', async t => {
  const key = newKey(), calls = [], completions = [];
  const outcomes = [refused, undefined, credential];
  const tool = { name: 'lookup', description: 'Look up a quote', inputSchema: { type: 'object', additionalProperties: false,
    required: ['quote'], properties: { quote: { type: 'integer' } } } };
  const server = createServer(async (req, res) => {
    const route = req.url.replace(/^\/api\/flatcode\/v1/, '');
    const send = body => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (req.headers.authorization !== `Bearer ${key}`) return res.writeHead(401).end();
    if (route === '/workspaces') return send({ workspaces: [{ id: 'personal', name: 'My files' }] });
    if (route === '/session') return send({ config: {
      model: 'flatclaw/company', provider: { flatclaw: { models: { company: { name: 'Company', tool_call: true } } } },
      mcp: { office: { type: 'remote', enabled: true, url: '${FLATCODE}/mcp/office' } },
    } });
    if (route === '/openai/chat/completions') {
      const input = await json(req);
      completions.push(input);
      const last = input.messages.at(-1);
      const ask = quote => ({ role: 'assistant', content: null, tool_calls: [{ id: `call${completions.length}`, type: 'function',
        function: { name: input.tools[0].function.name, arguments: JSON.stringify({ quote }) } }] });
      const message = last.role === 'user' ? ask(41)
        : String(last.content).includes('did not accept these arguments') ? ask(42)
        : { role: 'assistant', content: 'Corrected reply' };
      return send({ choices: [{ message }] });
    }
    if (route === '/mcp/office') {
      const { method, id, params } = await json(req);
      const rpc = result => send({ jsonrpc: '2.0', id, result });
      if (method === 'initialize') return rpc({ protocolVersion: params.protocolVersion });
      if (method === 'notifications/initialized') return res.writeHead(202).end();
      if (method === 'tools/list') return rpc({ tools: [tool] });
      if (method === 'tools/call') {
        calls.push(params);
        const problem = outcomes.shift();
        return rpc(problem ? { isError: true, content: [{ type: 'text', text: problem }] } : { content: [{ type: 'text', text: 'Quote: 42' }] });
      }
    }
    res.writeHead(404).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });

  const { js, waitFor, fill, click, content } = await openDesktop(t);
  await fill('#address', `http://127.0.0.1:${server.address().port}`);
  await fill('#key', key);
  await click('#sign-in');
  await waitFor(() => js($ => !$('#welcome').open && !$('#desk').inert && !$('#switch').disabled));
  const approve = async quote => {
    await waitFor(() => js(($, quote) => {
      const preview = $('#review[open] #preview pre');
      return !!preview && JSON.parse(preview.textContent).quote === quote;
    }, quote));
    assert.equal(await content('#review-title'), 'Send lookup to office?');
    await click('#approve');
  };

  // The model sends a wrong argument, reads why it was refused and corrects it in the same turn.
  await fill('#prompt', 'Check the quote');
  await click('#send');
  await approve(41);
  await approve(42);
  await waitFor(() => js($ => $('#thread').textContent.includes('Corrected reply') && $('#stop').hidden));
  assert.deepEqual(calls, [{ name: 'lookup', arguments: { quote: 41 } }, { name: 'lookup', arguments: { quote: 42 } }]);
  assert.equal(completions.length, 3);
  assert.deepEqual(completions[1].messages.at(-1), { role: 'tool', tool_call_id: 'call1', content: `lookup failed. ${refused}` });
  assert.deepEqual(completions[2].messages.at(-1), { role: 'tool', tool_call_id: 'call2', content: 'Quote: 42' });

  // A refused credential is for the member to fix. The turn ends and shows the reason.
  await fill('#prompt', 'Check it again');
  await click('#send');
  await approve(41);
  await waitFor(() => js(($, text) => $('#thread').textContent.includes(text) && $('#stop').hidden, credential));
  assert.equal(calls.length, 3);
  assert.equal(completions.length, 4);
});
