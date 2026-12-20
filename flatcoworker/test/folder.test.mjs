import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync,
  renameSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Folder } from '../main/folder.cjs';
import { Message, MiB } from '../main/gateway.cjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'coworker-folder-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const root = join(dir, 'Workspace');
  const outside = join(dir, 'Workspace-other');
  mkdirSync(root);
  mkdirSync(outside);
  return { root, outside, folder: new Folder(root) };
}

test('only the basename is public; lists and text snapshots use relative POSIX paths', async t => {
  const { root, folder } = fixture(t);
  assert.equal(folder.name, 'Workspace');
  assert.equal(folder.root, realpathSync.native(root));
  assert.deepEqual(JSON.parse(JSON.stringify(folder)), { name: 'Workspace' });
  assert.throws(() => { folder.root = 'elsewhere'; }, TypeError);
  mkdirSync(join(root, 'Quotes'));
  writeFileSync(join(root, 'notes.md'), 'Hello');
  const name = 'Price & cost #2.csv';
  const path = `Quotes/${name}`;
  const text = '\ufeffTea,\u00a33\r\nCoffee,\u00a34\r\n';
  const created = await folder.write(path, text, null);
  assert.deepEqual(created, { path, text, version: created.version });
  assert.equal(typeof created.version, 'string');
  assert.deepEqual(await folder.read(path), created);
  assert.deepEqual(await folder.list(), [
    { path: 'Quotes', name: 'Quotes', directory: true, size: 0 },
    { path: 'notes.md', name: 'notes.md', directory: false, size: 5 },
  ]);
  assert.deepEqual(await folder.list('Quotes'), [{ path, name, directory: false, size: Buffer.byteLength(text) }]);
  if (process.platform !== 'win32') chmodSync(join(root, path), 0o750);
  const updated = await folder.write(path, '', created.version);
  assert.notEqual(updated.version, created.version);
  assert.deepEqual(await folder.read(path), { path, text: '', version: updated.version });
  assert.equal(readFileSync(join(root, path), 'utf8'), '');
  if (process.platform !== 'win32') assert.equal(statSync(join(root, path)).mode & 0o777, 0o750);
  assert.equal((await folder.write(path, text, updated.version)).version, created.version);
});

test('rejects invalid roots, non-relative paths, aliases and malformed names without exposing OS paths', async t => {
  const { root, outside, folder } = fixture(t);
  writeFileSync(join(root, 'note.txt'), 'text');
  const safe = error => error instanceof Message && !error.message.includes(root) && !error.message.includes('unlisted');
  for (const value of [null, '', 'relative', join(root, 'unlisted'), join(root, 'note.txt')]) {
    assert.throws(() => new Folder(value), safe);
  }
  for (const path of [
    null, 1, {}, [], '', '.', '..', '../Workspace-other/unlisted', 'a/../b', 'a/./b', 'a//b', 'a/', '/unlisted',
    join(outside, 'unlisted'), 'C:/unlisted', 'C:relative', '\\\\host\\share', '..\\unlisted', 'file:///unlisted',
    'note.txt:stream', 'bad\nname', 'bad\0name', 'bad\ud800', 'a.', 'b ', 'NUL.txt', 'Lpt1', 'GIT~1/config', '\u200b.git/config',
    'a'.repeat(256), 'a/'.repeat(32) + 'b', ('a'.repeat(128) + '/').repeat(8) + 'b',
  ]) {
    if (path !== '') await assert.rejects(folder.list(path), safe);
    await assert.rejects(folder.read(path), safe);
    await assert.rejects(folder.write(path, 'content', null), safe);
  }
  await assert.rejects(folder.read('unlisted'), error => safe(error) && error.code === 'ENOENT');
  await assert.rejects(folder.list('note.txt'), safe);
  await assert.rejects(folder.write('missing/child.txt', 'new', null), safe);
  assert.deepEqual(readdirSync(root), ['note.txt']);
  assert.deepEqual(readdirSync(outside), []);
});

test('hidden internals and credential files are not browsable, readable, writable or searchable', async t => {
  const { root, folder } = fixture(t);
  const blocked = [
    '.env', '.ENV.production', '.npmrc', 'credentials.json', 'client_secret_local.json', 'api-key.txt',
    'my.secrets.yaml', 'server.KEY', 'backup.pem.bak', 'db.p12', 'id_ed25519', 'service-account.json', 'passwords.csv',
  ];
  for (const name of blocked) writeFileSync(join(root, name), 'marker');
  for (const name of ['.git', '.ssh']) {
    mkdirSync(join(root, name));
    writeFileSync(join(root, name, 'info.md'), 'marker');
    assert.throws(() => new Folder(join(root, name)), Message);
    await assert.rejects(folder.list(name), Message);
  }
  const { version } = await folder.write('public.md', 'marker', null);
  for (const name of [...blocked, '.git/info.md', '.ssh/info.md', 'nested/.GiT/config']) {
    await assert.rejects(folder.read(name), e => e instanceof Message && e.code !== 'ENOENT');
    await assert.rejects(folder.write(name, 'overwrite', version), Message);
    await assert.rejects(folder.write(name, 'create', null), Message);
  }
  assert.deepEqual((await folder.list('')).map(item => item.name), ['public.md']);
  assert.deepEqual(await folder.search('marker'), [{ path: 'public.md', line: 1, text: 'marker' }]);
});

test('only explicit creates and matching content versions can save; conflicts leave no temporary files', async t => {
  const { root, folder } = fixture(t);
  const path = 'report.txt';
  const file = join(root, path);
  const conflict = error => error instanceof Message && error.status === 409;
  await assert.rejects(folder.write(path, 'implicit'), conflict);
  assert(!existsSync(file));
  const { version } = await folder.write(path, 'first', null);
  for (const wrong of [null, '', undefined, 0, {}, 'a'.repeat(64), 'x'.repeat(MiB)]) {
    await assert.rejects(folder.write(path, 'lost update', wrong), conflict);
  }
  assert.equal(readFileSync(file, 'utf8'), 'first');
  writeFileSync(file, 'other');
  await assert.rejects(folder.write(path, 'stale edit', version), conflict);
  assert.equal(readFileSync(file, 'utf8'), 'other');
  rmSync(file);
  await assert.rejects(folder.write(path, 'restore', version), conflict);
  assert.deepEqual(readdirSync(root), []);
});

test('two writers racing to create or replace the same file cannot both win', async t => {
  const { root, folder } = fixture(t);
  const other = new Folder(root);
  let version = null;
  for (const attempt of ['create', 'edit']) {
    const results = await Promise.allSettled([
      folder.write('note.txt', `first ${attempt}`, version),
      other.write('note.txt', `second ${attempt}`, version),
    ]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    const saved = results.find(r => r.status === 'fulfilled').value;
    const error = results.find(r => r.status === 'rejected').reason;
    assert(error instanceof Message && error.status === 409);
    assert.deepEqual(await folder.read('note.txt'), saved);
    version = saved.version;
  }
  assert.deepEqual(readdirSync(root), ['note.txt']);
});

test('directory links, junctions, file links and hard links cannot escape or alias the workspace', async t => {
  const { root, outside, folder } = fixture(t);
  const destination = join(outside, 'other.txt');
  const { version } = await folder.write('sample.txt', 'outside', null);
  rmSync(join(root, 'sample.txt'));
  writeFileSync(destination, 'outside');
  symlinkSync(outside, join(root, 'linked'), 'junction');
  symlinkSync(root, join(root, 'loop'), 'junction');
  linkSync(destination, join(root, 'hard.txt'));
  assert.throws(() => new Folder(join(root, 'linked')), Message);
  await assert.rejects(folder.list('linked'), Message);
  await assert.rejects(folder.list('loop'), Message);
  await assert.rejects(folder.write('linked/new.txt', 'data', null), Message);
  const files = ['linked/other.txt', 'hard.txt'];
  if (process.platform !== 'win32') {
    symlinkSync(destination, join(root, 'shortcut.txt'));
    symlinkSync(join(outside, 'missing'), join(root, 'dangling.txt'));
    files.push('shortcut.txt', 'dangling.txt');
  }
  for (const path of files) {
    await assert.rejects(folder.read(path), Message);
    await assert.rejects(folder.write(path, 'overwrite', version), Message);
    await assert.rejects(folder.write(path, 'new', null), Message);
  }
  assert.deepEqual(await folder.list(), []);
  assert.deepEqual(await folder.search('outside'), []);
  assert.deepEqual(readdirSync(outside), ['other.txt']);
  assert.equal(readFileSync(destination, 'utf8'), 'outside');
});

test('a replaced selection is not trusted even when its absolute name stays the same', async t => {
  const { root, outside, folder } = fixture(t);
  renameSync(root, join(outside, 'old'));
  mkdirSync(root);
  writeFileSync(join(root, 'note.md'), 'replacement');
  await assert.rejects(folder.list(), Message);
  await assert.rejects(folder.read('note.md'), Message);
  await assert.rejects(folder.write('new.md', 'new', null), Message);
  await assert.rejects(folder.search('replacement'), Message);
});

test('text limits are measured in UTF-8 bytes; binary and malformed data never round trip', async t => {
  const { root, folder } = fixture(t);
  const text = '\u00e9'.repeat(MiB / 2);
  const saved = await folder.write('ok.txt', text, null);
  assert.deepEqual(await folder.read('ok.txt'), saved);
  await assert.rejects(folder.write('ok.txt', text + 'x', saved.version), /1 MiB/);
  assert.equal(readFileSync(join(root, 'ok.txt'), 'utf8'), text);
  writeFileSync(join(root, 'huge.txt'), text + 'x');
  writeFileSync(join(root, 'invalid.txt'), Buffer.from([0xc0, 0x80]));
  writeFileSync(join(root, 'binary.txt'), 'x\0x');
  await assert.rejects(folder.read('huge.txt'), /1 MiB/);
  await assert.rejects(folder.read('invalid.txt'), /UTF-8/);
  await assert.rejects(folder.read('binary.txt'), /UTF-8/);
  for (const value of [false, null, new Uint8Array(), '\ud800', 'x\0x']) {
    await assert.rejects(folder.write('new.txt', value, null), Message);
  }
  assert(!existsSync(join(root, 'new.txt')));
  assert.deepEqual(await folder.search('x'), []);
});

test('search is literal, case-insensitive, one result per line, and skips generated or hidden trees', async t => {
  const { root, folder } = fixture(t);
  for (const directory of ['src', '.hidden', 'node_modules', 'dist', 'vendor', 'target', 'build']) {
    mkdirSync(join(root, directory));
    writeFileSync(join(root, directory, 'entry.ts'), 'start\r\nA+B?.* twice a+b?.*\rend');
  }
  writeFileSync(join(root, 'notes.md'), 'aaab\na+b?.*\nagain A+B?.*');
  writeFileSync(join(root, 'data.bin'), 'a+b?.*');
  assert.deepEqual(await folder.search('A+b?.*'), [
    { path: 'notes.md', line: 2, text: 'a+b?.*' },
    { path: 'notes.md', line: 3, text: 'again A+B?.*' },
    { path: 'src/entry.ts', line: 2, text: 'A+B?.* twice a+b?.*' },
  ]);
  const literal = '[\\](x|y){20}$^';
  writeFileSync(join(root, 'README'), `\n\n${'\u0130'.repeat(500)}${literal}`);
  const hits = await folder.search(literal);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].line, 3);
  assert(hits[0].text.endsWith(literal));
  for (const query of [null, {}, '', ' ', 'a\rb', 'a\nb', '\0', 'x'.repeat(201)]) {
    await assert.rejects(folder.search(query), Message);
  }
});

test('search limits line excerpts, results, directory breadth and total bytes', async t => {
  const { root, folder } = fixture(t);
  const wide = join(root, 'wide');
  mkdirSync(wide);
  for (let i = 0; i < 501; i++) writeFileSync(join(wide, `${i}.txt`), 'overflow');
  await assert.rejects(folder.list('wide'), /Too many/);
  assert.deepEqual(await folder.search('overflow'), []);
  writeFileSync(join(root, 'lines.txt'), `${'x'.repeat(500)}match\n`.repeat(100));
  const results = await folder.search('match');
  assert.equal(results.length, 80);
  assert(results.every((r, i) => r.line === i + 1 && r.text.includes('match') && r.text.length <= 320));
  const data = 'z'.repeat(MiB);
  for (let i = 0; i < 8; i++) writeFileSync(join(root, `${i}.txt`), data);
  assert.deepEqual(await folder.search('match'), []);
});
