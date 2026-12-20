'use strict';

const { randomUUID } = require('node:crypto');
const { setTimeout: wait } = require('node:timers/promises');

const MiB = 1024 * 1024;
const panel = '7.9.3'; // FlatCode v1 wire compatibility, not the desktop version.
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
const validName = name => typeof name === 'string' && name && !/[/\\\x00-\x1f]/.test(name) && name !== '.' && name !== '..';

// Only errors intentionally written for the user can cross the IPC boundary.
class Message extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function credentials(address, key, device = randomUUID()) {
  const input = String(address).trim();
  const url = URL.parse(input.includes('://') ? input : `https://${input}`);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url?.hostname);
  if (!url || (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash || !validId(device)) {
    throw new Message('Enter just the HTTPS address of your FlatClaw server, without a page or sign-in details.');
  }
  if (typeof key !== 'string' || !/^flatcode_[\w-]{10}_[\w-]{43}$/.test(key.trim())) {
    throw new Message('Paste the full device token issued for this computer by your FlatClaw administrator.');
  }
  return { address: url.origin, key: key.trim(), device };
}

function policy(data) {
  const config = data?.config;
  const models = Object.entries(config?.provider?.flatclaw?.models ?? {}).filter(([id]) => validId(id))
    .map(([id, m]) => ({ id, name: String(m.name || id), tools: m.tool_call !== false,
      images: m.attachment === true && m.modalities?.input?.includes('image') === true }));
  const model = models.find(m => `flatclaw/${m.id}` === config.model)?.id;
  if (!model) throw new Message('No assigned model is available. Ask your administrator to check your FlatClaw access.');
  // Never run configuration, load a plugin, or follow a server-specified URL.
  const services = Object.entries(config.mcp ?? {}).filter(([id, s]) => validId(id) && s?.type === 'remote' &&
    s.enabled === true && s.url === '${FLATCODE}/mcp/' + id).map(([id]) => id);
  return {
    user: String(data.user?.name || 'You'), company: String(data.server?.name || 'FlatClaw'),
    notice: String(data.notice || ''), instructions: String(data.instructions || ''),
    model, models, services,
  };
}

async function readBody(response, limit) {
  if (!response.body) return Buffer.alloc(0);
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new Message('The response is too large. Choose a smaller file or ask for less at once.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

function json(text) {
  try { return JSON.parse(text); }
  catch { throw new Message('Unexpected reply from FlatClaw. Check the address and your network connection.'); }
}

function fileRoute(space, path) {
  if (!validId(space) || typeof path !== 'string' || (path !== '' && !path.split('/').every(validName))) {
    throw new Message('Invalid workspace or file name.');
  }
  return `/workspaces/${space}?path=${encodeURIComponent(path)}`;
}

class Gateway {
  #login;
  #lifetime = new AbortController();
  #etag;
  #refreshing;
  constructor(login, refused) {
    this.#login = login;
    this.refused = refused;
  }

  get address() { return this.#login.address; }
  get signal() { return this.#lifetime.signal; }
  close() {
    this.#lifetime.abort();
    this.#login = this.rules = null;
  }

  view() {
    const { instructions, ...publicRules } = this.rules;
    return { ...publicRules, address: this.address, remembered: this.remembered };
  }

  async request(route, { body, headers, signal, binary = false, limit = 8 * MiB, timeout = 30_000 } = {}) {
    const combined = AbortSignal.any([this.signal, AbortSignal.timeout(timeout), ...(signal ? [signal] : [])]);
    try {
      combined.throwIfAborted();
      const { address, key, device } = this.#login;
      const response = await fetch(`${address}/api/flatcode/v1${route}`, {
        method: body == null ? 'GET' : 'POST', redirect: 'error', signal: combined,
        headers: { ...headers, authorization: `Bearer ${key}`, 'x-flatcode-panel': panel, 'x-flatcode-device': device },
        body,
      });
      const status = response.status;
      if (status === 304 && route === '/session' && this.rules) return null;
      if (!response.ok) {
        if (status === 401) {
          const error = new Message('This device key is invalid, expired or revoked. Ask your administrator for a new key.', 401);
          this.refused(error);
          throw error;
        }
        const raw = (await readBody(response, 64 * 1024)).toString('utf8');
        let details;
        if (response.headers.get('content-type')?.includes('application/json')) details = json(raw)?.error;
        const after = Number(response.headers.get('retry-after'));
        const fallback = status === 409 ? 'That file already exists. Rename your copy and upload it again.'
          : status === 413 ? 'This request is too large. Try a smaller file or a new chat.'
          : `FlatClaw returned ${status}. Check the address or try again.`;
        let text = String(details?.message || fallback).replaceAll(key, '[redacted]').slice(0, 500);
        if (status === 426) text = 'Please update FlatCoworker, then connect again.';
        if (status === 429 && after > 0) text += ` Try again in ${after} seconds.`;
        const error = new Message(text, status, details?.code);
        error.retryAfter = after;
        if (status === 403 || status === 426) this.refused(error, route);
        throw error;
      }
      const bytes = await readBody(response, limit);
      combined.throwIfAborted();
      if (binary) return bytes;
      if (!bytes.length && (status === 202 || status === 204)) return null;
      const text = bytes.toString('utf8');
      if (route.startsWith('/mcp/') && response.headers.get('content-type')?.startsWith('text/event-stream')) {
        for (const event of text.split(/\r?\n\r?\n/)) {
          const data = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5)).join('\n');
          if (data && json(data)?.id != null) return json(data);
        }
        throw new Message('The company connection returned an incomplete reply.');
      }
      const result = json(text);
      if (route === '/session') this.#etag = response.headers.get('etag');
      return result;
    } catch (error) {
      if (error instanceof Message) throw error;
      if (this.signal.aborted || signal?.aborted) throw new Message('Stopped.');
      if (combined.aborted) throw new Message('FlatClaw took too long to respond. Please try again.');
      throw new Message('Could not reach FlatClaw. Check the address, network and server certificate.');
    }
  }

  async refresh() {
    if (this.#refreshing) return this.#refreshing;
    this.#refreshing = this.request('/session', {
      headers: this.#etag ? { 'if-none-match': this.#etag } : {}, timeout: 15_000,
    }).then(data => {
      if (!data) return false;
      this.rules = policy(data);
      return true;
    }).finally(() => { this.#refreshing = null; });
    return this.#refreshing;
  }

  async spaces(signal) {
    const { workspaces } = await this.request('/workspaces', { signal });
    if (!Array.isArray(workspaces)) throw new Message('Could not list your workspaces.');
    return workspaces.filter(s => validId(s?.id)).map(s => ({ id: s.id, name: String(s.name || s.id) }));
  }

  async files(space, folder) {
    const { files } = await this.request(fileRoute(space, folder));
    if (!Array.isArray(files)) throw new Message('Could not list this folder.');
    return files.filter(f => validName(f?.name) && f.path === (folder ? `${folder}/${f.name}` : f.name))
      .map(({ path, name, size, directory }) => ({ path, name, size, directory: Boolean(directory) }));
  }

  async upload(space, path, bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length > 50 * MiB || !path) throw new Message('Choose a file up to 50 MB.');
    await this.request(fileRoute(space, path), {
      body: bytes, headers: { 'content-type': 'application/octet-stream' }, timeout: 120_000, binary: true,
    });
  }

  download(space, path, signal, limit = 50 * MiB) {
    return this.request(`${fileRoute(space, path)}&download=1`, { binary: true, signal, limit, timeout: 120_000 });
  }

  async complete({ model, messages, tools }, signal) {
    // Keep only Kilo's model input. The desktop reads one JSON response, not SSE.
    const body = JSON.stringify({ model, messages, stream: false, ...(tools?.length && { tools, parallel_tool_calls: false }) });
    if (Buffer.byteLength(body) > 8 * MiB) throw new Message('This chat is too large. Start a new chat or attach smaller files.');
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.request('/openai/chat/completions', {
          body, signal, timeout: 180_000, headers: { 'content-type': 'application/json' },
        });
      } catch (e) {
        if (e.status !== 429 || e.code !== 'busy' || attempt >= 2 || e.retryAfter > 30) throw e;
        await wait(Math.max(1, e.retryAfter || 1) * 1000, null, { signal });
      }
    }
  }
}

module.exports = { credentials, Gateway, Message, MiB, readBody };
