'use strict';

const { isUtf8 } = require('node:buffer');
const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const { constants } = require('node:fs');
const { lstat, open, opendir, realpath } = require('node:fs/promises');
const { devNull } = require('node:os');
const { join } = require('node:path');
const { promisify } = require('node:util');
const { Message, MiB } = require('./gateway.cjs');

const run = promisify(execFile);
const unsafe = () => new Message('Cannot safely review this repository or file. Choose a local Git folder and a regular text file.');
const limit = () => new Message('Too much to compare at once. Choose a smaller project or file.');
const oid = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;
const validPath = path => typeof path === 'string' && path.length <= 1024 && path.isWellFormed() &&
  !/[\\:\x00-\x1f\x7f\ufffd\u202a-\u202e\u2066-\u2069]/.test(path) && path.split('/').length <= 32 &&
  path.split('/').every(name => name && name.length <= 255 && !name.startsWith('.'));

async function info(file) {
  try { return await lstat(file); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

// Even raw object commands consult local config, refs and object stores. Do not
// let a gitfile, linked metadata, config include or alternate redirect those reads.
async function repository(root) {
  const dir = join(root, '.git');
  const base = await info(dir);
  if (!base) throw new Message('Open the top-level folder of a Git repository to see changes.');
  if (!base.isDirectory() || base.dev !== (await lstat(root)).dev || await realpath(dir) !== dir) throw unsafe();
  let count = 0, head;
  const dirs = [''];
  for (const relative of dirs) {
    for await (const entry of await opendir(join(dir, relative))) {
      if (++count > 20000) throw limit();
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink() || /^(?:commondir|config\.worktree|sharedindex\..*|objects\/info\/(?:http-)?alternates)$/i.test(name)) throw unsafe();
      if (!relative && !/^(?:HEAD|config|objects|refs|info|index|packed-refs|shallow)$/i.test(name)) continue;
      const path = join(dir, name);
      const stat = await lstat(path);
      if (stat.dev !== base.dev || stat.isSymbolicLink()) throw unsafe();
      if (stat.isDirectory()) {
        if (name.split('/').length > 32) throw limit();
        dirs.push(name);
        continue;
      }
      if (!stat.isFile() || stat.nlink !== 1 || /\.promisor$/i.test(name)) throw unsafe();
      if (!/^(?:HEAD|config)$/i.test(name)) continue;
      if (stat.size > 128 * 1024) throw limit();
      const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const bytes = Buffer.alloc(stat.size + 1);
        if ((await handle.read(bytes)).bytesRead !== stat.size) throw unsafe();
        const text = bytes.toString('utf8', 0, stat.size);
        if (name === 'HEAD') head = text.trimEnd();
        else if (/\[\s*include|partialclone|promisor|refstorage|worktreeconfig|\\\r?\n/i.test(text)) throw unsafe();
      } finally { await handle.close(); }
    }
  }
  if (oid.test(head)) return 'HEAD';
  const branch = /^ref: refs\/heads\/(.+)$/.exec(head)?.[1];
  if (!validPath(branch) || branch.length > 255 || branch.includes('..')) throw unsafe();
  return branch;
}

// No shell, inherited Git settings, index refresh, fetch, pager, filters or
// diff drivers. Only literal names go to check-ignore; blobs use full IDs.
async function git(root, args, input) {
  const windows = process.platform === 'win32';
  const bin = windows ? join(process.env.ProgramFiles, 'Git', 'cmd', 'git.exe') : '/usr/bin/git';
  const env = {
    ...(windows && { SystemRoot: process.env.SystemRoot }),
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: devNull, GIT_ATTR_NOSYSTEM: '1',
    GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '', GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1',
  };
  const request = run(bin, ['--no-pager', `--git-dir=${join(root, '.git')}`, `--work-tree=${root}`,
    '-c', 'core.fsmonitor=false', '-c', `core.hooksPath=${devNull}`, '-c', `core.excludesFile=${devNull}`,
    '-c', `core.attributesFile=${devNull}`, '-c', 'core.untrackedCache=false', '-c', 'core.sparseCheckout=false',
    '-c', 'core.commitGraph=false', '-c', 'core.multiPackIndex=false', '-c', 'submodule.recurse=false', ...args],
    { cwd: root, env, windowsHide: true, timeout: 5000, killSignal: 'SIGKILL', encoding: 'buffer', maxBuffer: MiB });
  request.child.stdin.on('error', () => request.child.kill());
  request.child.stdin.end(input);
  try {
    const { stdout } = await request;
    if (!isUtf8(stdout)) throw unsafe();
    return stdout.toString('utf8');
  } catch (error) {
    if (error.code === 1 && ['rev-parse', 'check-ignore'].includes(args[0])) return '';
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw limit();
    if (error.code === 'ENOENT') throw new Message('Install Git to review local changes.');
    throw unsafe();
  }
}

async function candidates(folder, file, top) {
  const root = folder.root;
  const head = await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']);
  const paths = new Map(), trackedDirs = new Set(), blocked = new Set();
  if (head) {
    if (!oid.test(head.trim())) throw unsafe();
    // -r walks only the stored tree. Never descend into gitlinks or read links.
    const tree = await git(root, ['ls-tree', '-rtz', '--full-tree', head.trim()]);
    for (const row of tree.split('\0')) {
      const tab = row.indexOf('\t');
      if (tab < 0) continue;
      const path = row.slice(tab + 1);
      if (!validPath(path) || (file && path !== file && !file.startsWith(path + '/'))) continue;
      const [mode, type, id] = row.slice(0, tab).split(' ');
      if (type === 'tree') trackedDirs.add(path);
      else if (type === 'blob' && /^100(?:644|755)$/.test(mode) && oid.test(id)) paths.set(path, id);
      else blocked.add(path);
    }
  }

  let dirs = [''], seen = 0;
  while (dirs.length) {
    const items = [], level = dirs;
    dirs = [];
    for (const dir of level) {
      if (dir && await info(join(root, dir, '.git'))) { blocked.add(dir); continue; }
      const ignore = await info(join(root, dir, '.gitignore'));
      if (ignore && (!ignore.isFile() || ignore.nlink !== 1 || ignore.size > MiB)) throw unsafe();
      for (const item of dir ? await folder.list(dir) : top) {
        if (++seen > 5000) throw limit();
        if (!validPath(item.path) || blocked.has(item.path) || paths.has(item.path)) continue;
        if (file && file !== item.path && !file.startsWith(item.path + '/')) continue;
        if (item.directory && trackedDirs.has(item.path)) dirs.push(item.path);
        else items.push(item);
      }
    }
    if (!items.length) continue;
    const input = items.map(item => item.path).join('\0') + '\0';
    if (Buffer.byteLength(input) > MiB) throw limit();
    const ignored = new Set((await git(root, ['check-ignore', '-z', '--stdin'], input)).split('\0'));
    for (const item of items) {
      if (ignored.has(item.path)) continue;
      if (item.directory) dirs.push(item.path);
      else paths.set(item.path, null);
    }
  }
  for (const path of paths.keys()) {
    if (blocked.size && path.split('/').some((_, i, names) => blocked.has(names.slice(0, i + 1).join('/')))) paths.delete(path);
  }
  if (paths.size > 5000) throw limit();
  return paths;
}

function unified(path, before, after) {
  if (before === after) return '';
  const lines = text => text ? text.split(/(?<=\n)/, 20001) : [];
  const a = lines(before), b = lines(after);
  if (a.length + b.length > 20000) throw limit();
  let start = 0, endA = a.length, endB = b.length;
  while (start < endA && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  // Bound the longest-common-subsequence calculation. For a very large
  // replacement, emit the changed span without allocating a quadratic table.
  const width = endB - start + 1, cells = (endA - start + 1) * width;
  const scores = cells <= 1_000_000 ? new Uint16Array(cells) : null;
  const at = (i, j) => (i - start) * width + j - start;
  if (scores) {
    for (let i = endA - 1; i >= start; i--) {
      for (let j = endB - 1; j >= start; j--) {
        scores[at(i, j)] = a[i] === b[j] ? scores[at(i + 1, j + 1)] + 1
          : Math.max(scores[at(i + 1, j)], scores[at(i, j + 1)]);
      }
    }
  }
  const rows = a.slice(0, start).map(line => ' ' + line), hunks = [];
  for (let i = start, j = start; i < endA || j < endB;) {
    if (i < endA && j < endB && a[i] === b[j]) {
      rows.push(' ' + a[i++]);
      j++;
      continue;
    }
    const from = Math.max(0, rows.length - 3), to = rows.length + 4;
    if (hunks.at(-1)?.to >= from) hunks.at(-1).to = to;
    else hunks.push({ from, to });
    if (i < endA && (!scores || j === endB || scores[at(i + 1, j)] >= scores[at(i, j + 1)])) rows.push('-' + a[i++]);
    else rows.push('+' + b[j++]);
  }
  for (const line of a.slice(endA, endA + 3)) rows.push(' ' + line);

  const range = (offset, count) => `${offset + (count ? 1 : 0)},${count}`;
  let diff = `--- ${before === null ? '/dev/null' : 'a/' + path}\n+++ ${after === null ? '/dev/null' : 'b/' + path}\n`;
  let additions = 0, deletions = 0;
  for (const { from, to } of hunks) {
    const hunk = rows.slice(from, to);
    const added = hunk.filter(line => line[0] === '+').length, removed = hunk.filter(line => line[0] === '-').length;
    diff += `@@ -${range(from - additions, hunk.length - added)} +${range(from - deletions, hunk.length - removed)} @@\n`;
    for (const line of hunk) diff += line + (line.endsWith('\n') ? '' : '\n\\ No newline at end of file\n');
    additions += added;
    deletions += removed;
  }
  if (Buffer.byteLength(diff) > MiB) throw limit();
  return diff;
}

async function changes(folder, file) {
  try {
    if (file !== undefined && !validPath(file)) throw unsafe();
    const top = await folder.list(''); // Check the opened directory's identity before reading its Git metadata.
    const branch = await repository(folder.root);
    const paths = await candidates(folder, file, top);
    const files = [];
    let remaining = 32 * MiB;
    for (const [path, id] of paths) {
      if (file && file !== path) continue;
      let text = null;
      try { ({ text } = await folder.read(path)); }
      catch (error) {
        // Only a validated ENOENT is a deletion. Never expose an inaccessible
        // file (including its historical content) as if it had been deleted.
        if (error.code !== 'ENOENT' || !id) {
          if (!file && error instanceof Message) continue;
          throw unsafe();
        }
      }
      if (file) {
        const before = id ? await git(folder.root, ['cat-file', 'blob', id]) : null;
        if (before && /[\x00-\x08\x0e-\x1f]/.test(before)) throw unsafe();
        return unified(path, before, text);
      }
      if (text !== null) {
        const size = Buffer.byteLength(text);
        remaining -= size;
        if (remaining < 0) throw limit();
        if (id && createHash(id.length === 40 ? 'sha1' : 'sha256').update(`blob ${size}\0`).update(text).digest('hex') === id) continue;
      }
      files.push({ path, status: !id ? 'A' : text === null ? 'D' : 'M' });
      if (files.length > 500) throw limit();
    }
    if (file) throw unsafe();
    files.sort((a, b) => a.path.localeCompare(b.path));
    return { branch, files };
  } catch (error) {
    if (error instanceof Message) throw error;
    throw unsafe();
  }
}

module.exports = { changes };
