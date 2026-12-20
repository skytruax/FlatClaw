'use strict';

const { isUtf8 } = require('node:buffer');
const { createHash, randomUUID } = require('node:crypto');
const { constants, lstatSync, realpathSync } = require('node:fs');
const { link, lstat, open, opendir, realpath, rename, unlink } = require('node:fs/promises');
const { basename, dirname, isAbsolute, join, resolve, sep } = require('node:path');
const { Message, MiB } = require('./gateway.cjs');

const writing = new Set();
const stats = { bigint: true };
const same = (a, b) => a.dev === b.dev && a.ino === b.ino;
const unchanged = (a, b) => same(a, b) && a.size === b.size && a.ctimeNs === b.ctimeNs && a.mtimeNs === b.mtimeNs;
const versionOf = text => createHash('sha256').update(text).digest('hex');
const invalid = () => new Message('Choose a regular file or folder inside this workspace. Hidden, private and linked items are unavailable.');
const conflict = () => new Message('This file changed or was removed. Reopen it before saving, or choose a new name.', 409);
const tooLarge = () => new Message('Choose a text file up to 1 MiB.');
const notText = () => new Message('Only plain UTF-8 text can be opened or saved.');

function failure(error) {
  if (error instanceof Message) return error;
  if (error.code === 'EEXIST') return new Message('That name already exists. Choose a different name.', 409);
  if (error.code === 'ENOENT') return new Message('The file or folder was not found. Refresh the folder and try again.', 404, 'ENOENT');
  return new Message('Could not access this item. Check the folder and its permissions.');
}

// Entries can be private, unreadable or gone by the time a directory scan reaches them.
function skipEntry(error) {
  if (!(error instanceof Message) && !['ENOENT', 'EACCES', 'EPERM', 'EBUSY', 'ELOOP', 'ENOTDIR', 'EISDIR'].includes(error.code)) throw error;
}

const sensitive = /(?:^|[. _-])(?:env(?:rc)?|(?:client)?secrets?|credentials?|passwords?|passwd|(?:access|refresh|auth)?tokens?|(?:api|private|secret)[ _-]?keys?|service[ _-]?accounts?|id_(?:rsa|dsa|ecdsa|ed25519)|authorized_keys|known_hosts|netrc|kubeconfig)(?:[. _-]|$)/i;
const keyFile = /\.(?:pem|key|p8|p12|pfx|ppk|jks|keystore|kdbx?|gpg|ovpn|tfstate|asar)(?:\.|$)|^o?auth2?\.json$/i;
const device = /^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9]|lpt[0-9]) *(?:\.|$)/i;
const generated = /^(?:node_modules|bower_components|vendor|dist|build|out|target|coverage|venv|__pycache__|pods|bin|obj|cache|appdata|library)$/i;
const document = /^(?:readme|license|makefile|dockerfile)$|\.(?:txt|text|md|mdx|markdown|rst|adoc|tex|log|csv|tsv|json[cl5]?|ndjson|ya?ml|toml|ini|conf|cfg|xml|html?|s?css|less|[cm]?[jt]sx?|vue|svelte|py|rb|go|rs|java|kt|swift|cs|c|h|[ch]pp|php|lua|r|sql|sh|bash|ps1)$/i;

function allowed(name) {
  // Reject platform aliases as well as separators, device names and NTFS data streams.
  if (!name || name.length > 255 || !name.isWellFormed()) return false;
  const normalized = name.normalize('NFKC');
  if (/^\.|[. ]$|[<>:"/\\|?*\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufffd]|~\d/.test(normalized)) return false;
  return !device.test(normalized) && !sensitive.test(normalized) && !keyFile.test(normalized);
}

function parts(path) {
  if (typeof path !== 'string' || !path || path.length > 1024) throw invalid();
  const names = path.split('/');
  if (names.length > 32 || !names.every(allowed)) throw invalid();
  return names;
}

function validate(text) {
  if (typeof text !== 'string') throw notText();
  if (text.length > MiB || Buffer.byteLength(text) > MiB) throw tooLarge();
  if (!text.isWellFormed() || /[\x00-\x08\x0e-\x1f]/.test(text)) throw notText();
}

async function readText(file, info, editing = false) {
  if (!info.isFile()) throw invalid();
  if (info.size > BigInt(MiB)) throw tooLarge();
  const flags = editing ? constants.O_RDWR : constants.O_RDONLY;
  const handle = await open(file, flags | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!unchanged(info, await handle.stat(stats))) throw conflict();
    // Bound the actual read, not just the stat: another program can grow a file.
    const bytes = Buffer.allocUnsafe(Number(info.size) + 1);
    let used = 0;
    while (used < bytes.length) {
      const { bytesRead } = await handle.read(bytes, used, bytes.length - used);
      if (!bytesRead) break;
      used += bytesRead;
    }
    if (used !== bytes.length - 1 || !unchanged(info, await handle.stat(stats))) throw conflict();
    const data = bytes.subarray(0, used);
    if (!isUtf8(data)) throw notText();
    const text = data.toString('utf8'); // Preserve a leading BOM, line endings and final newline.
    validate(text);
    return text;
  } finally { await handle.close(); }
}

class Folder {
  #anchor;

  constructor(root) {
    try {
      if (typeof root !== 'string' || !isAbsolute(root)) throw invalid();
      const selected = resolve(root);
      this.#anchor = lstatSync(selected, stats);
      if (!this.#anchor.isDirectory()) throw invalid();
      const canonical = realpathSync.native(selected);
      if (!basename(canonical) || canonical.split(sep).some(name => /^\.(?:git|ssh|aws|gnupg|kube|azure|docker|config)$/i.test(name)) ||
          !same(this.#anchor, lstatSync(canonical, stats))) throw invalid();
      Object.defineProperty(this, 'root', { value: canonical });
      this.name = basename(canonical);
    } catch (error) { throw failure(error); }
  }

  async #inspect(file) {
    const info = await lstat(file, stats);
    // Check every component, including junctions and aliases back into the workspace.
    if (info.dev !== this.#anchor.dev || (!info.isDirectory() && !(info.isFile() && info.nlink === 1n)) ||
        await realpath(file) !== file) throw invalid();
    return info;
  }

  async #directory(names) {
    let directory = this.root;
    if (!same(this.#anchor, await this.#inspect(directory))) throw invalid();
    for (const name of names) {
      directory = join(directory, name);
      if (!(await this.#inspect(directory)).isDirectory()) throw invalid();
    }
    return directory;
  }

  async #file(path) {
    const names = parts(path);
    const name = names.pop();
    return join(await this.#directory(names), name);
  }

  async #entries(path) {
    const names = path === '' ? [] : parts(path);
    const directory = await this.#directory(names);
    const entries = [];
    let seen = 0;
    for await (const item of await opendir(directory)) {
      if (++seen > 500) throw new Message('Too many items in this folder. Choose a smaller folder.');
      if ((!item.isFile() && !item.isDirectory()) || !allowed(item.name)) continue;
      const child = path ? `${path}/${item.name}` : item.name;
      if (child.length <= 1024 && names.length < 32) entries.push({ path: child, name: item.name, directory: item.isDirectory() });
    }
    entries.sort((a, b) => b.directory - a.directory || a.name.localeCompare(b.name));
    return { directory, entries };
  }

  async list(path = '') {
    try {
      const { directory, entries } = await this.#entries(path);
      const result = [];
      for (const item of entries) {
        try {
          const info = await this.#inspect(join(directory, item.name));
          if (item.directory === info.isDirectory()) result.push({ ...item, size: item.directory ? 0 : Number(info.size) });
        } catch (error) { skipEntry(error); }
      }
      return result;
    } catch (error) { throw failure(error); }
  }

  async read(path) {
    try {
      const file = await this.#file(path);
      const text = await readText(file, await this.#inspect(file));
      return { path, text, version: versionOf(text) };
    } catch (error) { throw failure(error); }
  }

  async write(path, text, version) {
    validate(text);
    if (version !== null && (typeof version !== 'string' || version.length !== 64 || !/^[a-f0-9]+$/.test(version))) throw conflict();
    try {
      const file = await this.#file(path);
      const key = file.normalize().toLowerCase();
      if (writing.has(key)) throw conflict();
      writing.add(key);
      try {
        await this.#save(path, file, text, version);
        return { path, text, version: versionOf(text) };
      } finally { writing.delete(key); }
    } catch (error) {
      if (version !== null && error.code === 'ENOENT') throw conflict();
      throw failure(error);
    }
  }

  async #save(path, file, text, version) {
    const previous = version === null ? null : await this.#inspect(file);
    if (previous && !previous.isFile()) throw invalid();
    const temporary = join(dirname(file), `.flatcoworker-${randomUUID()}.tmp`);
    const handle = await open(temporary, 'wx', 0o600);
    let staged, renamed = false;
    try {
      try {
        staged = await handle.stat(stats);
        if (!same(staged, await this.#inspect(temporary))) throw invalid();
        await handle.writeFile(text);
        await handle.sync();
        if (previous) {
          if (versionOf(await readText(file, previous, true)) !== version) throw conflict();
          await handle.chmod(Number(previous.mode & 0o777n));
        }
      } finally { await handle.close(); }

      await this.#file(path);
      if (!same(staged, await this.#inspect(temporary))) throw conflict();
      if (!previous) {
        // Publish complete contents exclusively; rename alone would replace a racing create.
        await link(temporary, file);
      } else {
        if (!unchanged(previous, await this.#inspect(file))) throw conflict();
        await rename(temporary, file);
        renamed = true;
      }
    } finally {
      if (!renamed) {
        await this.#file(path);
        if (staged && same(staged, await lstat(temporary, stats))) await unlink(temporary);
      }
    }
  }

  async search(query) {
    if (typeof query !== 'string' || query.length > 200 || !query.trim() || !query.isWellFormed() || /[\r\n\0]/.test(query)) {
      throw new Message('Enter a single line of search text up to 200 characters.');
    }
    // Escape all syntax and match the original string so Unicode case folding cannot shift offsets.
    const needle = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu');
    const results = [];
    const directories = [''];
    let files = 0, remaining = 8 * MiB;
    try {
      for (const parent of directories) {
        let entries;
        try { ({ entries } = await this.#entries(parent)); }
        catch (error) {
          if (!parent) throw error;
          skipEntry(error);
          continue;
        }
        for (const { path, name, directory } of entries) {
          if (directory) {
            if (!generated.test(name) && directories.length < 64 && path.split('/').length <= 8) directories.push(path);
            continue;
          }
          if (!document.test(name)) continue;
          if (++files > 256 || !remaining) return results;
          let text;
          try {
            const file = await this.#file(path);
            const info = await this.#inspect(file);
            if (info.size > BigInt(Math.min(remaining, MiB))) continue;
            remaining -= Number(info.size);
            text = await readText(file, info);
          } catch (error) {
            skipEntry(error);
            continue;
          }
          if (!needle.test(text)) continue;
          let line = 0;
          for (const [, content] of text.matchAll(/([^\r\n]*)(?:\r\n?|\n|$)/g)) {
            line++;
            const index = content.search(needle);
            if (index < 0) continue;
            const start = Math.max(0, Math.min(index - 80, content.length - 320));
            results.push({ path, line, text: content.slice(start, start + 320).toWellFormed() });
            if (results.length >= 80) return results;
          }
        }
      }
      return results;
    } catch (error) { throw failure(error); }
  }
}

module.exports = { Folder };
