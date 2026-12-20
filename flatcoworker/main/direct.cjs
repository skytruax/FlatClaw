'use strict';

const { Message, MiB, readBody } = require('./gateway.cjs');

const endpoints = new Map([
  ['synthetic', 'https://api.synthetic.new/openai/v1'],
  ['openai', 'https://api.openai.com/v1'],
]);
const modelPattern = /^[\w.:/@+-]{1,200}$/;
const modelLimit = 200;
const streamError = 'The provider reported a streaming error. Check that this model supports streaming.';

function modelId(value) {
  if (typeof value !== 'string' || !modelPattern.test(value.trim())) throw new Message('Enter a valid chat model ID.');
  return value.trim();
}

// These are the inputs the direct transport accepts. Providers decide which models support them.
const descriptor = id => ({ id, name: id, tools: true, images: true });

function directCredentials({ provider, address, model, key }) {
  if (provider !== 'custom' && !endpoints.has(provider)) throw new Message('Choose a provider.');
  const url = URL.parse(provider === 'custom' ? String(address).trim() : endpoints.get(provider));
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url?.hostname);
  if (!url || (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash || /\/chat\/completions\/?$/.test(url.pathname)) {
    throw new Message('Enter the HTTPS API base URL, including its version but not /chat/completions. HTTP is only allowed on this device.');
  }
  model = modelId(model);
  if (typeof key !== 'string' || !/^[\x21-\x7e]{0,4096}$/.test(key.trim()) || (!key.trim() && provider !== 'custom')) {
    throw new Message('Enter the API key provided by your model provider.');
  }
  if (key.trim().startsWith('flatcode_')) throw new Message('A FlatClaw device key cannot be used with another provider.');
  return { provider, address: url.href.replace(/\/+$/, ''), key: key.trim(), model };
}

// A network chunk need not end on a UTF-8 character, line, or SSE event boundary.
async function* events(body) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0, pending = '', cr = false, data = '';
  function* feed(text) {
    if (!text) return;
    const lines = text.split(/\r\n?|\n/);
    if (cr && text.startsWith('\n')) lines.shift();
    cr = text.endsWith('\r');
    lines[0] = pending + lines[0];
    pending = lines.pop();
    for (const line of lines) {
      if (/^event:\s*error\s*$/.test(line)) throw new Message(streamError);
      if (line.startsWith('data:')) data += line.slice(5) + '\n';
      if (!line && data) {
        const payload = data.trim();
        data = '';
        if (payload) yield payload;
      }
    }
  }
  for await (const chunk of body) {
    bytes += chunk.byteLength;
    if (bytes > 8 * MiB) throw new Message('The response is too large. Ask for less at once.');
    yield* feed(decoder.decode(chunk, { stream: true }));
  }
  yield* feed(decoder.decode() + '\n\n');
}

function appendTool(calls, part, position) {
  const index = part?.index ?? position;
  const name = part?.function?.name;
  const args = part?.function?.arguments;
  if (!part || !Number.isInteger(index) || index < 0 || index >= 128 || part.providerExecuted ||
      (part.type != null && part.type !== 'function') ||
      [part.id, name, args].some(value => value != null && typeof value !== 'string')) {
    throw new Message('The provider returned invalid tool details.');
  }
  const call = calls[index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } };
  if (part.id && part.id !== call.id) call.id += part.id;
  if (name && name !== call.function.name) call.function.name += name;
  call.function.arguments += args ?? '';
}

async function readStream(body, signal, onDelta) {
  const result = { object: 'chat.completion' };
  const message = { role: 'assistant', content: null };
  const calls = [];
  let finish, done = false, seen = false;
  for await (const data of events(body)) {
    signal.throwIfAborted();
    if (data === '[DONE]') { done = true; break; }
    const chunk = JSON.parse(data);
    if (chunk?.error || !Array.isArray(chunk?.choices)) throw new Message(streamError);
    for (const field of ['id', 'model', 'created', 'usage']) {
      if (chunk[field] != null) result[field] = chunk[field];
    }
    // Chat requests one choice. Ignore other alternatives and usage-only chunks.
    const choice = chunk.choices.find(c => c && (c.index ?? 0) === 0);
    if (!choice) continue;
    seen = true;
    const delta = choice.delta ?? {};
    if (choice.finish_reason === 'error' || choice.error || delta.error ||
        (choice.finish_reason != null && typeof choice.finish_reason !== 'string') ||
        (delta.content != null && typeof delta.content !== 'string') ||
        (delta.refusal != null && typeof delta.refusal !== 'string') ||
        (delta.tool_calls != null && !Array.isArray(delta.tool_calls))) throw new Message(streamError);
    finish = choice.finish_reason ?? finish;
    delta.tool_calls?.forEach((part, i) => appendTool(calls, part, i));
    if (delta.refusal) message.refusal = (message.refusal ?? '') + delta.refusal;
    if (delta.content) {
      message.content = (message.content ?? '') + delta.content;
      onDelta(delta.content);
      signal.throwIfAborted();
    }
  }
  // Never hand Chat a partial tool batch after a truncated connection.
  if (!seen || (!done && !finish)) throw new Message('The provider ended the stream before the reply was complete.');
  if (calls.length) {
    const ids = new Set();
    for (const call of calls) {
      if (!call?.id || !call.function.name || ids.has(call.id)) throw new Message('The provider returned invalid tool details.');
      ids.add(call.id);
    }
    message.tool_calls = calls;
  }
  result.choices = [{ index: 0, finish_reason: finish ?? (calls.length ? 'tool_calls' : 'stop'), message }];
  return result;
}

// Direct connections have no Portal session, company tool transport or workspace API.
class Direct {
  #key;
  #lifetime = new AbortController();
  constructor({ address, key, model, provider }) {
    this.#key = key;
    this.address = address;
    const name = provider === 'synthetic' ? 'Synthetic' : provider === 'openai' ? 'OpenAI' : new URL(address).host;
    this.rules = {
      direct: true, provider, company: name, user: 'Personal chat', services: [],
      model, models: [descriptor(model)],
      instructions: 'No company tools or shared workspaces are connected.',
    };
  }
  get signal() { return this.#lifetime.signal; }
  close() {
    this.#lifetime.abort();
    this.#key = null;
  }
  view() {
    const { instructions, ...settings } = this.rules;
    return { ...settings, address: this.address, remembered: this.remembered };
  }
  async models() {
    const result = await this.#request('/models');
    const data = Array.isArray(result) ? result : result?.data;
    if (!Array.isArray(data)) throw new Message('Expected a list of models. Check the API base URL.');
    const ids = new Set([this.rules.model]);
    for (const item of data) {
      const id = typeof item === 'string' ? item : item?.id;
      if (typeof id === 'string' && modelPattern.test(id) && !(this.#key && id.includes(this.#key))) ids.add(id);
      if (ids.size >= modelLimit) break;
    }
    this.rules.models = Array.from(ids, descriptor);
    return [...ids];
  }
  setModel(id) {
    const model = modelId(id);
    this.rules.model = model;
    this.rules.models = [descriptor(model), ...this.rules.models.filter(m => m.id !== model)].slice(0, modelLimit);
  }
  async complete({ model = this.rules.model, messages, tools, tool_choice }, signal, onDelta) {
    const stream = typeof onDelta === 'function';
    // Kilo already projected the messages and functions. Never forward transport options or retry a turn.
    const body = JSON.stringify({ model: modelId(model), messages, stream, ...(tools?.length && { tools, tool_choice }) });
    if (Buffer.byteLength(body) > 8 * MiB) throw new Message('Start a new chat or use smaller attachments.');
    return this.#request('/chat/completions', { body, signal, onDelta: stream ? onDelta : undefined });
  }
  async #request(route, { body, signal, onDelta } = {}) {
    const combined = AbortSignal.any([this.signal, AbortSignal.timeout(body ? 180_000 : 15_000), ...(signal ? [signal] : [])]);
    try {
      combined.throwIfAborted();
      const response = await fetch(`${this.address}${route}`, {
        method: body ? 'POST' : 'GET', redirect: 'error', signal: combined, body,
        headers: { ...(body && { 'content-type': 'application/json' }), ...(this.#key && { authorization: `Bearer ${this.#key}` }) },
      });
      if (!response.ok) {
        await response.body?.cancel();
        if ([401, 403].includes(response.status)) throw new Message('Access denied. Check your API key and model access.', response.status, 'provider_key');
        if (response.status === 429) throw new Message('The provider rate limit or quota was reached. Check your plan or retry later.');
        if (onDelta) throw new Message(`Provider rejected the streaming request (${response.status}). Check the API base URL and that this model supports streaming.`);
        throw new Message(`Provider returned ${response.status}. Check the API base URL and model ID.`);
      }
      if (onDelta && response.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream')) {
        const result = await readStream(response.body, combined, onDelta);
        combined.throwIfAborted();
        return result;
      }
      const bytes = await readBody(response, 8 * MiB);
      combined.throwIfAborted();
      const result = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      const choice = result?.choices?.[0];
      if (result?.error || choice?.error || choice?.finish_reason === 'error' || (onDelta && !choice?.message)) {
        throw new Message(onDelta ? streamError : 'The provider reported an error. Check the API base URL and model access.');
      }
      if (onDelta) {
        const content = choice.message.content;
        if (typeof content === 'string' && content) onDelta(content);
        combined.throwIfAborted();
      }
      return result;
    } catch (error) {
      if (signal?.aborted || this.signal.aborted) throw new Message('Stopped.');
      if (combined.aborted) throw new Message('The provider took too long to respond.');
      if (error instanceof Message) throw error;
      if (error instanceof SyntaxError || error?.code === 'ERR_ENCODING_INVALID_ENCODED_DATA') {
        if (!body) throw new Message('Expected a list of models. Check the API base URL.');
        throw new Message(onDelta ? 'Expected a valid Chat Completions stream. Check the API base URL.' : 'Expected a Chat Completions response. Check the API base URL.');
      }
      throw new Message('Could not reach the provider. Check the address and network connection.');
    }
  }
}

module.exports = { Direct, directCredentials, modelId };
