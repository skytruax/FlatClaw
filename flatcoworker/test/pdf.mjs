import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { json } from 'node:stream/consumers';
import { test } from 'node:test';
import { newKey } from './server.mjs';
import { openDesktop, pickFirstFolder } from './window.mjs';

test('Linux: PDF review and native save cancellation stop the turn', { skip: process.platform !== 'linux' }, async t => {
  assert.match(process.env.XAUTHORITY || '', /xvfb-run\./);
  const key = newKey(), calls = [], completions = [];
  const args = { title: 'Quarterly report', text: 'Example text' };
  const resource = { uri: 'flatclaw://document/report.pdf', mimeType: 'application/pdf',
    blob: Buffer.from('%PDF-1.7\n% private fixture\n%%EOF\n').toString('base64') };
  const tool = { name: 'create_pdf', inputSchema: { type: 'object', additionalProperties: false,
    required: ['title', 'text'], properties: { title: { type: 'string' }, text: { type: 'string' } } } };
  const server = createServer(async (req, res) => {
    const route = req.url.replace(/^\/api\/flatcode\/v1/, '');
    const send = body => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (req.headers.authorization !== `Bearer ${key}`) return res.writeHead(401).end();
    if (route === '/workspaces') return send({ workspaces: [{ id: 'personal', name: 'My files' }] });
    if (route === '/session') return send({ config: {
      model: 'flatclaw/company', provider: { flatclaw: { models: { company: { name: 'Company', tool_call: true } } } },
      mcp: { essentials: { type: 'remote', enabled: true, url: '${FLATCODE}/mcp/essentials' } },
    } });
    if (route === '/openai/chat/completions') {
      const input = await json(req);
      completions.push(input);
      const message = calls.length ? { role: 'assistant', content: 'Follow-up reply' }
        : { role: 'assistant', content: null, tool_calls: [{ id: 'document', type: 'function',
          function: { name: input.tools[0].function.name, arguments: JSON.stringify(args) } }] };
      return send({ choices: [{ message }] });
    }
    if (route === '/mcp/essentials') {
      const { method, id, params } = await json(req);
      const rpc = result => send({ jsonrpc: '2.0', id, result });
      if (method === 'initialize') return rpc({ protocolVersion: params.protocolVersion });
      if (method === 'notifications/initialized') return res.writeHead(202).end();
      if (method === 'tools/list') return rpc({ tools: [tool] });
      if (method === 'tools/call') {
        calls.push(params);
        return rpc({ content: [{ type: 'text', text: 'PDF prepared for local saving.' }, { type: 'resource', resource }] });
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
  for (const decision of ['decline', 'approve']) {
    await fill('#prompt', `Prepare a PDF: ${decision}`);
    await click('#send');
    await waitFor(() => js($ => !!$('#review[open] #preview pre')));
    assert.equal(await content('#review-title'), 'Send create_pdf to essentials?');
    assert.deepEqual(JSON.parse(await content('#preview pre')), args);
    assert.deepEqual(calls, []);
    await click(`#${decision}`);
    if (decision === 'approve') await pickFirstFolder('Save PDF', true);
    const outcome = decision === 'approve' ? 'PDF save canceled' : 'You declined';
    await waitFor(() => js(($, text) => $('#thread').textContent.includes(text) && $('#stop').hidden, outcome));
  }
  assert.deepEqual(calls, [{ name: 'create_pdf', arguments: args }]);
  assert.equal(completions.length, 2);
  await fill('#prompt', 'What happened?');
  await click('#send');
  await waitFor(() => js($ => $('#thread').textContent.includes('Follow-up reply')));
  assert.equal(completions.length, 3);
  const context = JSON.stringify(completions[2].messages);
  assert.match(context, /PDF save canceled/);
  for (const value of [resource.uri, resource.blob, 'PDF prepared', 'PDF saved']) {
    assert(!context.includes(value));
    assert(!(await content('#thread')).includes(value));
  }
});
