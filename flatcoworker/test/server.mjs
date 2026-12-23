import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';

export function newKey() {
  return `flatcode_${randomBytes(5).toString('hex')}_${randomBytes(32).toString('base64url')}`;
}

export async function start(t) {
  const key = newKey();
  const state = {
    key, devices: new Set(), methods: [], requests: [], downloads: [], completions: [], calls: [],
    scopes: [], policies: new Map(), projectFiles: new Map(), catalogs: new Map(), rpc: [],
    spaces: [{ id: 'personal', name: 'My files' }, { id: 'team', name: 'Estimating' }],
    files: new Map([['Bid A.csv', 'Chosen file data'], ['Schedule.txt', 'Unselected file data']]),
    session: {
      server: { name: 'Example Company' }, user: { name: 'Demo User' }, instructions: 'Use full sentences.',
      config: {
        model: 'flatclaw/company', provider: { flatclaw: { models: {
          company: { name: 'Company model', tool_call: true },
          images: { name: 'Images', tool_call: false, attachment: true, modalities: { input: ['text', 'image'] } },
        } } },
        mcp: {
          office: { type: 'remote', url: '${FLATCODE}/mcp/office', enabled: true },
          disabled: { type: 'remote', url: '${FLATCODE}/mcp/disabled', enabled: false },
          external: { type: 'remote', url: 'https://invalid.example/', enabled: true },
          local: { type: 'local', enabled: true },
        },
      },
    },
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, state.address);
    if (state.memberPage && !url.pathname.startsWith('/api/flatcode/v1/')) return state.memberPage(req, res, url);
    if (state.review && url.pathname === '/login') {
      state.review.push({ path: req.url, method: req.method, hasAuth: !!req.headers.authorization,
        hasDevice: !!req.headers['x-flatcode-device'], hasScope: !!req.headers['x-flatclaw-workspace'] });
      return res.writeHead(200, { 'content-type': 'text/html' }).end('<title>Review</title>Sign in');
    }
    const route = url.pathname.replace(/^\/api\/flatcode\/v1/, '');
    state.requests.push(route);
    const scope = req.headers['x-flatclaw-workspace'];
    state.scopes.push({ route, scope, optIn: req.headers['x-flatclaw-flatcrates'], tag: req.headers['if-none-match'] });
    const respond = (body, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    const refuse = (status, code, message) => respond({ error: { code, message } }, status);
    if (state.revoked || req.headers.authorization !== `Bearer ${key}`) return refuse(401, 'unknown_key', 'Invalid key');
    state.devices.add(req.headers['x-flatcode-device']);
    if (req.headers['x-flatcode-panel'] !== '7.9.3') return refuse(426, 'panel_too_old', 'Update');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString();
    if (route === '/approvals') {
      if (state.inbox) return state.inbox({method:req.method, scope, query:url.search, body}, respond);
      return respond({pending:[],resolved:[],incomplete:false,truncated:false});
    }
    if (state.schedule && route.startsWith('/scheduled-tasks')) {
      return state.schedule({ method: req.method, route, body, scope, query: url.search, type: req.headers['content-type'] }, respond);
    }
    if (route === '/session') {
      if (state.redirect) return res.writeHead(302, { location: '/unexpected' }).end();
      if (scope && !state.policies.has(scope)) return refuse(403, 'policy', 'Not assigned');
      if (state.holdPolicy) await state.holdPolicy.promise;
      const etag = state.etag || '"v1"';
      if (req.headers['if-none-match'] === etag) return res.writeHead(304).end();
      res.setHeader('etag', etag);
      return respond(scope ? state.policies.get(scope) : state.session);
    }
    if (route === '/workspaces') return respond({ workspaces: state.spaces });
    if (route === '/workspaces/personal' && !state.projectFiles.has('personal')) {
      if (state.holdListing) await state.holdListing.promise;
      return respond({ files: [] });
    }
    const files = route === '/workspaces/team' ? state.files : state.projectFiles.get(route.slice('/workspaces/'.length));
    if (files) {
      const path = url.searchParams.get('path');
      if (req.method === 'POST') {
        if (files.has(path)) return refuse(409, 'exists', 'That name is taken.');
        if (req.headers['content-type'] !== 'application/octet-stream') return refuse(400, 'body', 'Use a raw upload.');
        files.set(path, body);
        return respond({}, 201);
      }
      if (url.searchParams.has('download')) {
        state.downloads.push(path);
        return res.end(files.get(path));
      }
      return respond({ files: [...files].map(([name, data]) => ({ path: name, name, directory: false, size: data.length })) });
    }
    if (route.startsWith('/mcp/')) {
      const service = route.slice('/mcp/'.length);
      const entries = state.catalogs.get(service);
      if (!entries && service !== 'office') return refuse(403, 'policy', 'Not assigned');
      const { id, method, params } = JSON.parse(body);
      state.methods.push(method);
      state.rpc.push({ scope, service, method, params });
      const rpc = result => respond({ jsonrpc: '2.0', id, result });
      if (method === 'initialize') return rpc({ protocolVersion: params.protocolVersion });
      if (req.headers['mcp-protocol-version'] !== '2025-06-18') return refuse(400, 'protocol', 'Unexpected MCP protocol');
      if (method === 'notifications/initialized') return res.writeHead(202).end();
      if (method === 'tools/list' && entries) {
        state.onList?.(service);
        const first = params.cursor ? Number(params.cursor.slice(7)) : 0;
        const end = first + 32;
        return rpc({ tools: entries.slice(first, end), nextCursor: end < entries.length ? `cursor-${end}` : undefined });
      }
      if (method === 'tools/list') return rpc({ tools: [{ name: 'lookup', description: 'Look up a quote',
        inputSchema: { type: 'object', properties: { quote: { anyOf: [{ type: 'integer' }, { type: 'null' }] } } } }] });
      if (method === 'tools/call') {
        state.calls.push(params);
        if (state.holdTool) await state.holdTool.promise;
        if (state.toolFailure) return refuse(...state.toolFailure);
        if (state.toolResult) return rpc(state.toolResult);
        if (state.pdf && route === '/mcp/essentials' && params.name === 'create_pdf') {
          return rpc({ content: [{ type: 'text', text: 'PDF prepared for local saving.' },
            { type: 'resource', resource: { uri: 'flatclaw://document/report.pdf', mimeType: 'application/pdf', blob: state.pdf.toString('base64') } }] });
        }
        return rpc({ content: [{ type: 'text', text: state.result || 'Quote: 42' }] });
      }
    }
    if (route === '/openai/chat/completions') {
      const input = JSON.parse(body);
      state.completions.push(input);
      if (state.holdCompletion) await state.holdCompletion.promise;
      if (state.fail) return refuse(...state.fail);
      if (state.complete) return respond({ choices: [{ message: state.complete(input) }] });
      const tool = !state.noTool && input.messages.at(-1).role === 'user';
      const message = tool ? { role: 'assistant', content: null, tool_calls: state.batch ?? [{ id: 'request', type: 'function',
        function: { name: state.unavailable || input.tools?.[0]?.function.name, arguments: '{ "quote": 42 }' } }] }
        : { role: 'assistant', content: 'The quote is **42**. <img src=x> [link](https://example.invalid)' };
      return respond({ choices: [{ message, finish_reason: tool ? 'tool_calls' : 'stop' }] });
    }
    refuse(404, 'unknown', 'Unexpected route');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  state.address = `http://127.0.0.1:${server.address().port}`;
  t.after(() => { server.close(); server.closeAllConnections(); });
  return state;
}
