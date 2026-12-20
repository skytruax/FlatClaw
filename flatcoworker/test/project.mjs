import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { json } from 'node:stream/consumers';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { deflateSync } from 'node:zlib';
import { openDesktop } from './window.mjs';

// Give the disposable project a real HEAD without using the developer's Git config or index.
async function seedHead(root) {
  const git = join(root, '.git');
  async function object(type, data) {
    const raw = Buffer.concat([Buffer.from(`${type} ${data.length}\0`), data]);
    const id = createHash('sha1').update(raw).digest('hex');
    const dir = join(git, 'objects', id.slice(0, 2));
    await mkdir(dir, {recursive:true});
    await writeFile(join(dir, id.slice(2)), deflateSync(raw));
    return id;
  }
  const blob = await object('blob', await readFile(join(root, 'Notes.md')));
  const tree = await object('tree', Buffer.concat([Buffer.from('100644 Notes.md\0'), Buffer.from(blob, 'hex')]));
  const actor = 'Fixture <fixture@example.invalid> 1 +0000';
  const commit = await object('commit', Buffer.from(`tree ${tree}\nauthor ${actor}\ncommitter ${actor}\n\nBaseline\n`));
  await mkdir(join(git, 'refs/heads'), {recursive:true});
  await writeFile(join(git, 'refs/heads/review'), `${commit}\n`);
  await writeFile(join(git, 'HEAD'), 'ref: refs/heads/review\n');
}

async function snapshot(root) {
  const entries = await readdir(root, {recursive:true, withFileTypes:true});
  const files = new Map();
  for (const entry of entries) {
    const path = join(entry.parentPath, entry.name);
    files.set(path, entry.isDirectory() ? null : await readFile(path));
  }
  return files;
}

// Run only on the private display created by test:project. WebDriver cannot drive GTK dialogs.
test('folder picker, offline save, read-only Git review, approved edit, undo and stale write protection', async t => {
  assert.match(process.env.XAUTHORITY || '', /xvfb-run\./, 'Use npm run test:project to launch an isolated display');
  const parent = await mkdtemp(join(tmpdir(), 'coworker-project-'));
  t.after(() => rm(parent, {recursive:true, force:true}));
  const root = join(parent, 'Workspace');
  await mkdir(root);
  const path = join(root, 'Notes.md');
  await writeFile(path, 'First draft');
  await writeFile(join(root, '.env'), 'not part of the project view');
  await seedHead(root);
  const { js, waitFor, click, fill, content, profile, navigation, resize } = await openDesktop(t);
  // This profile's XDG_CONFIG_HOME is disposable. Bookmark the parent so GTK
  // selects Workspace from its list rather than completing a path into .git.
  const gtk = join(dirname(profile), 'gtk-3.0');
  await mkdir(gtk, {recursive:true});
  await writeFile(join(gtk, 'bookmarks'), `${pathToFileURL(parent)} Test projects\n`);
  await click('#offline');
  await fill('#prompt', 'Outside project');
  await click('#pick-folder');
  const xdo = async (...args) => (await promisify(execFile)('xdotool', args, {timeout:10000})).stdout.trim();
  const dialog = await xdo('search', '--onlyvisible', '--sync', '--name', '^Choose a project folder$');
  assert.match(dialog, /^\d+$/);
  await xdo('windowfocus', '--sync', dialog, 'key', 'alt+1');
  await delay(250);
  await xdo('key', 'Home', 'alt+o');
  await waitFor(() => js($ => !!$('#projects [title="Workspace"][aria-current=true]') || !$('#banner').hidden));
  assert.equal(await content('#projects [aria-current=true]'), 'Workspace', await content('#banner span'));
  assert.equal(await js($ => $('#prompt').value), '');
  await waitFor(() => js($ => !!$('.ed-list [data-path="Notes.md"]')));
  assert.equal(await js(() => document.querySelectorAll('.ed-list button').length), 1);
  await click('.ed-list [data-path="Notes.md"]');
  await waitFor(() => js($ => $('#editor textarea').value === 'First draft'));
  await fill('#editor textarea', 'Offline revision');
  await resize(800, 570);
  await waitFor(() => js(() => innerWidth <= 800 && innerHeight <= 570));
  await navigation();
  await fill('#prompt', 'Workspace draft');
  await click('#projects [title="No folder"]');
  await click('#popup[open] #buttons .outlined');
  await navigation();
  assert.equal(await js($ => $('#editor textarea').value), 'Offline revision');
  await click('#new-session');
  await navigation();
  assert.equal(await js($ => $('#editor textarea').value), 'Offline revision');
  assert.equal(await js($ => $('#prompt').value), '');
  await click('#history [title="Workspace draft"]');
  await navigation();
  assert.equal(await js($ => $('#prompt').value), 'Workspace draft');
  await click('.ed-save');
  await waitFor(() => js($ => $('.ed-actions small').textContent === 'Saved'));
  assert.equal(await readFile(path, 'utf8'), 'Offline revision');
  await click('#projects [title="No folder"]');
  await navigation();
  assert.equal(await js($ => $('#prompt').value), 'Outside project');
  assert.doesNotMatch(await content('#history'), /Workspace draft/);
  await click('#projects [title="Workspace"]');
  await navigation();
  assert.equal(await js($ => $('#prompt').value), 'Workspace draft');
  await click('#show-files');
  await waitFor(() => js($ => !!$('.ed-list [data-path="Notes.md"]')));
  await click('.ed-list [data-path="Notes.md"]');
  await waitFor(() => js($ => $('#editor textarea').value === 'Offline revision'));

  const beforeReview = await snapshot(root);
  await click('#git');
  await waitFor(() => js($ => !!$('#panel-body button, #panel-body .error')));
  assert.deepEqual(await js(() => [...document.querySelectorAll('#panel-body button')].map(b => b.textContent.trim())), ['M   Notes.md']);
  assert.match(await content('#panel-body strong'), /^review \//);
  await click('#panel-body button');
  await waitFor(() => js($ => !!$('#panel-body .diff div, #panel-body .error')));
  assert.deepEqual(await js(() => [...document.querySelectorAll('.diff .removed, .diff .added')].map(row => row.textContent)),
    ['--- a/Notes.md', '+++ b/Notes.md', '-First draft', '+Offline revision']);
  await click('#panel [title="Close panel"]');
  assert.deepEqual(await snapshot(root), beforeReview);

  const requests = [];
  const server = createServer(async (req, res) => {
    const body = await json(req);
    requests.push(body);
    const count = body.messages.filter(m => m.role === 'tool').length;
    const fn = count === 0 ? 'read_file' : 'edit_file';
    const args = {path: 'Notes.md'};
    if (count) args.text = 'Agent revision';
    const message = count < 2 ? {role:'assistant', content:null, tool_calls:[{
      id:`step${count}`, type:'function', function:{name:fn, arguments:JSON.stringify(args)},
    }]} : {role:'assistant', content:'Saved the revision.'};
    res.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify({choices:[{message}]}));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {server.close(); server.closeAllConnections();});
  await click('[data-provider="synthetic"]');
  await fill('#provider', 'custom');
  await fill('#address', `http://127.0.0.1:${server.address().port}/v1`);
  await fill('#model-id', 'fixture');
  await click('#sign-in');
  await waitFor(() => js($ => !!$('#desk.direct #switch:enabled') && !$('#welcome').open));
  await navigation();
  await fill('#mode', 'agent');
  async function prepareEdit() {
    const before = requests.length;
    await fill('#prompt', 'Update my notes');
    await click('#send');
    await waitFor(() => js($ => $('#review').open && $('#review-title').textContent.includes('read file')));
    assert.equal(requests.length, before + 1);
    assert.doesNotMatch(JSON.stringify(requests.at(-1)), /Offline revision|not part of the project view/);
    await click('#approve');
    await waitFor(() => js($ => $('#review').open && $('#review-title').textContent.includes('edit file')));
    assert.equal(requests.at(-1).messages.at(-1).content, 'Offline revision');
    assert.deepEqual(await js(() => [...document.querySelectorAll('#preview pre')].map(p => p.textContent)),
      ['Offline revision', 'Agent revision']);
    assert.equal(await readFile(path, 'utf8'), 'Offline revision');
  }
  await prepareEdit();
  await click('#approve');
  await waitFor(() => js($ => !$('#undo-edit').hidden && !$('#prompt').disabled && !!$('#thread .prose')));
  assert.equal(await readFile(path, 'utf8'), 'Agent revision');
  await click('#undo-edit');
  await click('#popup[open] .primary');
  await waitFor(() => js($ => $('#undo-edit').hidden && $('#editor textarea').value === 'Offline revision'));
  await prepareEdit();
  await writeFile(path, 'External revision');
  await click('#approve');
  await waitFor(() => js($ => !$('#prompt').disabled && $('#prompt').value === 'Update my notes'));
  assert.match(await content('#thread'), /Failed: edit file/);
  assert.equal(await readFile(path, 'utf8'), 'External revision');
  assert.equal(requests.length, 5);
  await click('#projects [title="No folder"]');
  await navigation();
  assert.equal(await js($ => $('#prompt').value), 'Outside project');
  assert.equal(await content('#thread'), '');
  assert.doesNotMatch(await content('#history'), /Update my notes/);
  await click('#projects [title="Workspace"]');
  await navigation();
  assert.equal(await js($ => $('#prompt').value), 'Update my notes');
  assert.match(await content('#thread'), /Saved the revision/);
  assert.equal(requests.length, 5);
});
