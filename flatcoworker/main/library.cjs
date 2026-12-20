'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID } = require('node:crypto');
const { Message, MiB } = require('./gateway.cjs');

// A personal profile belongs to exactly one provider, endpoint and key. No raw
// credentials, attachment bytes, tool results or managed messages go into it.
class Library {
  #secret;
  #file;
  #items = [];
  #favorites = [];
  #selected;

  constructor(directory, { provider, address, key }) {
    if (!provider || !address) throw new Message('A personal connection is required.');
    if (!key) return; // Keyless local servers get in-memory sessions only.
    const bytes = Buffer.from(hkdfSync('sha256', key, `${provider}:${address}`, 'FlatCoworker/workbench/v1', 48));
    this.#secret = bytes.subarray(0, 32);
    this.#file = path.join(directory, `history-${bytes.subarray(32).toString('hex')}.bin`);
    if (!fs.existsSync(this.#file)) return;
    try {
      const data = fs.readFileSync(this.#file);
      const decrypt = createDecipheriv('aes-256-gcm', this.#secret, data.subarray(0, 12));
      decrypt.setAuthTag(data.subarray(12, 28));
      const stored = JSON.parse(Buffer.concat([decrypt.update(data.subarray(28)), decrypt.final()]).toString());
      // Earlier test builds stored the session array without profile preferences.
      this.#items = Array.isArray(stored) ? stored : stored.items;
      this.#favorites = stored.favorites ?? [];
      if (!Array.isArray(this.#items) || !Array.isArray(this.#favorites)) throw new Error('Invalid history');
    } catch {
      throw new Message('Could not unlock the local session library. The original file was not changed.');
    }
  }

  close() { this.#secret?.fill(0); this.#items = []; this.#favorites = []; this.#selected = undefined; this.#file = undefined; }

  #commit(items, favorites = this.#favorites) {
    const json = JSON.stringify({ items, favorites });
    if (Buffer.byteLength(json) > 32 * MiB) throw new Message('Local history is full. Export and delete older sessions to make space.');
    if (this.#file) {
      const temp = `${this.#file}.${randomUUID()}`;
      try {
        const iv = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', this.#secret, iv);
        const body = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
        fs.writeFileSync(temp, Buffer.concat([iv, cipher.getAuthTag(), body]), { mode: 0o600, flag: 'wx' });
        fs.renameSync(temp, this.#file);
      } catch {
        fs.rmSync(temp, { force: true });
        throw new Message('Unable to save session history. Check available disk space.');
      }
    }
    this.#items = items;
    this.#favorites = favorites;
  }

  favorite(id) {
    const favorites = this.#favorites.includes(id) ? this.#favorites.filter(value => value !== id) : [id, ...this.#favorites];
    if (favorites.length > 30) throw new Message('Remove a favorite before adding another.');
    this.#commit(this.#items, favorites);
    return [...favorites];
  }

  get current() { return this.#items.find(item => item.id === this.#selected); }
  get folder() { return this.current?.root; }

  saved() {
    return this.#items.flatMap(({ id, name, turns }) => turns.flatMap((turn, index) =>
      turn.saved ? [{ id, name, index, excerpt: turn.answer.slice(0, 200) }] : []));
  }

  state(query = '') {
    const term = String(query).slice(0, 240).trim().toLowerCase();
    const items = this.#items.filter(item => !term || item.name.toLowerCase().includes(term) || item.project?.toLowerCase().includes(term) ||
      item.turns.some(turn => turn.question.toLowerCase().includes(term) || turn.answer.toLowerCase().includes(term)));
    // A resumed session or a fork can contain turns older than another session.
    const lastUsed = new Map();
    for (const { turns } of this.#items) {
      for (const { model, time } of turns) lastUsed.set(model, Math.max(time, lastUsed.get(model) ?? 0));
    }
    return {
      persistent: !!this.#file,
      favorites: [...this.#favorites],
      recentModels: [...lastUsed.keys()].sort((a, b) => lastUsed.get(b) - lastUsed.get(a)).slice(0, 5),
      current: this.#selected,
      items: items.map(({ id, name, project, updated, pinned, stage, turns, model }) => ({
        id, name, project, updated, pinned, stage, model, total: turns.length,
        saved: turns.filter(turn => turn.saved).length,
      })),
    };
  }

  #get(id) {
    const item = this.#items.find(entry => entry.id === id);
    if (!item) throw new Message('This session is no longer available.');
    return item;
  }

  select(id) {
    const item = id ? this.#get(id) : null;
    this.#selected = item?.id;
    return item?.turns || [];
  }

  record(input, answer, folder, activity) {
    const { text, model, mode = 'chat', local = [] } = input;
    const now = Date.now();
    const item = this.current || {
      id: randomUUID(), name: text.trim().split('\n')[0].slice(0, 90), pinned: false,
      project: folder?.name, root: folder?.root, stage: 'Active', turns: [],
    };
    if (item.root !== folder?.root) throw new Message('The project changed during this session. Start a new session.');
    const turn = { question: text, answer, model, mode, time: now, files: local.map(file => file.path), activity };
    const updated = { ...item, model, updated: now, turns: [...item.turns, turn] };
    this.#commit([updated, ...this.#items.filter(other => other.id !== item.id)]);
    this.#selected = item.id;
    return turn;
  }

  change(id, action, value) {
    const item = this.#get(id);
    const copy = { ...item };
    switch (action) {
      case 'rename':
        if (typeof value !== 'string' || !value.trim() || value.length > 90) throw new Message('Use a title of 1 to 90 characters.');
        copy.name = value.trim();
        break;
      case 'pin': copy.pinned = !item.pinned; break;
      case 'stage':
        if (!['Backlog', 'Active', 'Done'].includes(value)) throw new Message('Choose a board column.');
        copy.stage = value;
        break;
      case 'save':
        if (!Number.isInteger(value) || !item.turns[value]) throw new Message('Select an existing reply.');
        copy.turns = item.turns.map((turn, i) => i === value ? { ...turn, saved: !turn.saved } : turn);
        break;
      case 'fork':
        if (!Number.isInteger(value) || !item.turns[value]) throw new Message('Select an existing reply.');
        copy.id = randomUUID();
        copy.updated = Date.now();
        copy.name = `Branch: ${item.name}`.slice(0, 90);
        copy.stage = 'Active';
        copy.turns = item.turns.slice(0, value + 1);
        copy.model = copy.turns.at(-1).model;
        this.#commit([copy, ...this.#items]);
        return copy.id;
      case 'delete':
        this.#commit(this.#items.filter(other => item !== other));
        if (id === this.#selected) this.#selected = undefined;
        return;
      default: throw new Message('Unknown session action.');
    }
    this.#commit(this.#items.map(other => item === other ? copy : other));
  }

  markdown(id) {
    const item = this.#get(id);
    return [`# ${item.name}`, ...item.turns.flatMap(turn => [
      `## You\n\n${turn.question}`, `## FlatCoworker (${turn.model})\n\n${turn.answer}`,
    ])].join('\n\n') + '\n';
  }
}

module.exports = { Library };
