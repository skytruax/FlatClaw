'use strict';

const { Message, MiB, readBody } = require('./gateway.cjs');

const endpoints = new Map([
  ['synthetic', 'https://api.synthetic.new/openai/v1'],
  ['openai', 'https://api.openai.com/v1'],
]);

function directCredentials({ provider, address, model, key }) {
  if (provider !== 'custom' && !endpoints.has(provider)) throw new Message('Choose a provider.');
  const url = URL.parse(provider === 'custom' ? String(address).trim() : endpoints.get(provider));
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url?.hostname);
  if (!url || (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash || /\/chat\/completions\/?$/.test(url.pathname)) {
    throw new Message('Enter the HTTPS API base URL, including its version but not /chat/completions. HTTP is only allowed on this device.');
  }
  if (typeof model !== 'string' || !/^[\w.:/@+-]{1,200}$/.test(model.trim())) throw new Message('Enter a valid chat model ID.');
  if (typeof key !== 'string' || !/^[\x21-\x7e]{0,4096}$/.test(key.trim()) || (!key.trim() && provider !== 'custom')) {
    throw new Message('Enter the API key provided by your model provider.');
  }
  if (key.trim().startsWith('flatcode_')) throw new Message('A FlatClaw device key cannot be used with another provider.');
  return { provider, address: url.href.replace(/\/+$/, ''), key: key.trim(), model: model.trim() };
}

// Direct connections have no Portal session, tool transport or workspace API.
class Direct {
  #key;
  #lifetime = new AbortController();
  constructor({ address, key, model, provider }) {
    this.#key = key;
    this.address = address;
    const name = provider === 'synthetic' ? 'Synthetic' : provider === 'openai' ? 'OpenAI' : new URL(address).host;
    this.rules = {
      direct: true, provider, company: name, user: 'Personal chat', services: [],
      model, models: [{ id: model, name: model, tools: false, images: false }],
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
  async complete({ messages }, signal) {
    const body = JSON.stringify({ model: this.rules.model, messages, stream: false });
    if (Buffer.byteLength(body) > 8 * MiB) throw new Message('Start a new chat or use smaller attachments.');
    const combined = AbortSignal.any([signal, this.signal, AbortSignal.timeout(180_000)]);
    try {
      const response = await fetch(`${this.address}/chat/completions`, {
        method: 'POST', redirect: 'error', signal: combined, body,
        headers: { 'content-type': 'application/json', ...(this.#key && { authorization: `Bearer ${this.#key}` }) },
      });
      if (!response.ok) {
        await response.body?.cancel();
        if ([401, 403].includes(response.status)) throw new Message('Access denied. Check your API key and model access.', response.status, 'provider_key');
        if (response.status === 429) throw new Message('The provider rate limit or quota was reached. Check your plan or retry later.');
        throw new Message(`Provider returned ${response.status}. Check the API base URL and model ID.`);
      }
      const bytes = await readBody(response, 8 * MiB);
      return JSON.parse(bytes.toString('utf8'));
    } catch (error) {
      if (error instanceof Message) throw error;
      if (signal.aborted || this.signal.aborted) throw new Message('Stopped.');
      if (combined.aborted) throw new Message('The provider took too long to respond.');
      if (error instanceof SyntaxError) throw new Message('Expected a Chat Completions response. Check the API base URL.');
      throw new Message('Could not reach the provider. Check the address and network connection.');
    }
  }
}

module.exports = { Direct, directCredentials };
