import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { changes } from '../main/changes.cjs';
import { Folder } from '../main/folder.cjs';
import { Message, MiB } from '../main/gateway.cjs';

const hash = data => createHash('sha1').update(data).digest();

// A disposable, config-free Git store. No Git mutations, credentials or hooks.
function fixture(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'coworker review '));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const put = (name, data) => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), data);
  };
  const object = (type, data) => {
    const bytes = Buffer.concat([Buffer.from(`${type} ${Buffer.byteLength(data)}\0`), Buffer.from(data)]);
    const id = hash(bytes).toString('hex');
    put(`.git/objects/${id.slice(0, 2)}/${id.slice(2)}`, deflateSync(bytes));
    return id;
  };
  function tree(entries) {
    const rows = [];
    for (const name of Object.keys(entries).sort()) {
      const value = entries[name];
      const dir = typeof value !== 'string';
      const id = dir ? tree(value) : object('blob', value);
      rows.push(Buffer.from(`${dir ? '40000' : '100644'} ${name}\0`), Buffer.from(id, 'hex'));
    }
    return object('tree', Buffer.concat(rows));
  }
  function stage(name, text) {
    const header = Buffer.from('444952430000000200000001', 'hex'); // DIRC v2, one entry
    const entry = Buffer.alloc(Math.ceil((63 + Buffer.byteLength(name)) / 8) * 8);
    entry.writeUInt32BE(0o100644, 24);
    entry.writeUInt32BE(Buffer.byteLength(text), 36);
    entry.write(object('blob', text), 40, 'hex');
    entry.writeUInt16BE(Buffer.byteLength(name), 60);
    entry.write(name, 62);
    const index = Buffer.concat([header, entry]);
    put('.git/index', Buffer.concat([index, hash(index)]));
  }
  put('.git/HEAD', 'ref: refs/heads/topic/review\n');
  mkdirSync(join(root, '.git/refs/heads'), { recursive: true });
  mkdirSync(join(root, '.git/objects'));
  if (files) {
    const actor = 'Fixture <fixture@example.invalid> 1 +0000';
    const id = object('commit', `tree ${tree(files)}\nauthor ${actor}\ncommitter ${actor}\n\nFixture\n`);
    put('.git/refs/heads/topic/review', `${id}\n`);
  }
  return { root, folder: new Folder(root), stage, put };
}

test('compares current text with HEAD, including staged, unstaged, deleted and untracked paths, without writes', async t => {
  const { root, folder, put, stage } = fixture(t, {
    'edited.txt': 'before\n', 'gone.txt': 'old\n', 'same.txt': 'same\n', docs: { 'plan.md': 'a\nb\nc\n' },
  });
  stage('edited.txt', 'staged\n');
  put('edited.txt', 'staged\n');
  put('docs/plan.md', 'a\nupdated\nc\n');
  put('same.txt', 'same\n');
  put('--new $(note).txt', 'hello');
  put('.gitignore', '*.tmp\nskip/\n');
  put('skip/note.txt', 'ignored');
  put('docs/ignored.tmp', 'ignored');
  put('.gitattributes', '*.txt diff=custom filter=custom\n');
  const snapshot = () => readdirSync(root, { recursive: true }).sort().map(path => {
    const stat = statSync(join(root, path));
    return [path, stat.mtimeMs, stat.isFile() && hash(readFileSync(join(root, path)))];
  });
  const initial = snapshot();
  const { branch, files } = await changes(folder);
  assert.equal(branch, 'topic/review');
  assert.deepEqual(Object.fromEntries(files.map(({ path, status }) => [path, status])), {
    'edited.txt': 'M', 'gone.txt': 'D', 'docs/plan.md': 'M', '--new $(note).txt': 'A',
  });
  assert.equal(await changes(folder, 'same.txt'), '');
  assert.equal(await changes(folder, 'docs/plan.md'), '--- a/docs/plan.md\n+++ b/docs/plan.md\n@@ -1,3 +1,3 @@\n a\n-b\n+updated\n c\n');
  assert.equal(await changes(folder, 'gone.txt'), '--- a/gone.txt\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-old\n');
  assert.equal(await changes(folder, '--new $(note).txt'), '--- /dev/null\n+++ b/--new $(note).txt\n@@ -0,0 +1,1 @@\n+hello\n\\ No newline at end of file\n');
  await assert.rejects(changes(folder, 'docs/ignored.tmp'), Message);
  assert.deepEqual(snapshot(), initial);
  put('edited.txt', 'after staging\n');
  assert.match(await changes(folder, 'edited.txt'), /-before\n\+after staging\n$/);
});

test('unborn branches include new files and staged additions even when ignored', async t => {
  const { folder, put, stage } = fixture(t);
  put('.gitignore', '*.log\n');
  stage('first.log', 'staged\n');
  put('first.log', 'staged\n');
  put('ignored.log', 'ignore\n');
  put('new.txt', 'new\n');
  assert.deepEqual(await changes(folder), { branch: 'topic/review', files: [
    { path: 'first.log', status: 'A' }, { path: 'new.txt', status: 'A' },
  ] });
  assert.match(await changes(folder, 'first.log'), /^--- \/dev\/null\n\+\+\+ b\/first.log/);
});

test('distant edits use separate unified hunks with correct line offsets', async t => {
  const middle = '1\n2\n3\n4\n5\n6\n7\n8\n';
  const { folder, put } = fixture(t, { 'plan.txt': `${middle}old\n` });
  put('plan.txt', `first\n${middle}new\n`);
  assert.equal(await changes(folder, 'plan.txt'), '--- a/plan.txt\n+++ b/plan.txt\n' +
    '@@ -1,3 +1,4 @@\n+first\n 1\n 2\n 3\n@@ -6,4 +7,4 @@\n 6\n 7\n 8\n-old\n+new\n');
});

test('never exposes private, ambiguous, linked, binary or nested-repository content, even from HEAD', async t => {
  const { root, folder, put } = fixture(t, {
    '.env': 'hidden', 'credentials.json': 'private', 'alias.txt': 'old', 'tab\tname': 'old',
    'binary.txt': 'not\0text', nested: { 'private.txt': 'old' },
  });
  put('secrets.txt', 'private');
  put('.gitignore', 'nested/\n');
  put('nested/.git', 'gitdir: ../.git\n');
  put('nested/private.txt', 'changed');
  put('binary.txt', 'new\0data');
  linkSync(join(root, 'secrets.txt'), join(root, 'alias.txt'));
  if (process.platform !== 'win32') symlinkSync('secrets.txt', join(root, 'link.txt'));
  assert.deepEqual((await changes(folder)).files, []);
  for (const name of ['../x', '/tmp/x', 'a//b', 'a\\b', '.git/HEAD', '.env', 'credentials.json', 'secrets.txt',
    'alias.txt', 'link.txt', 'binary.txt', 'nested/private.txt', 'tab\tname', 'bad\0name', '', 3, null]) {
    await assert.rejects(changes(folder, name), error => error instanceof Message && !error.message.includes(root));
  }
});

test('does not discover parent repositories or follow redirected metadata', async t => {
  const { folder, root, put } = fixture(t, {});
  put('inner/file.txt', 'copy');
  const inner = new Folder(join(root, 'inner'));
  await assert.rejects(changes(inner), Message);
  put('inner/.git', 'gitdir: ../.git\n');
  await assert.rejects(changes(inner), Message);
  put('.git/objects/info/alternates', '../other\n');
  await assert.rejects(changes(folder), Message);
  if (process.platform !== 'win32') {
    const other = fixture(t, {});
    symlinkSync('refs', join(other.root, '.git/objects/00'));
    await assert.rejects(changes(other.folder), Message);
  }
});

test('caps current files, historical blobs and the generated diff', async t => {
  const { folder, put } = fixture(t, { 'history.txt': 'x'.repeat(MiB + 1), 'many.txt': 'row\n'.repeat(20001) });
  put('large.txt', 'y'.repeat(MiB + 1));
  for (const name of ['large.txt', 'history.txt', 'many.txt']) await assert.rejects(changes(folder, name), Message);
});
