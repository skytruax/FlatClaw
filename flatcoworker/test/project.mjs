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
import { start } from './server.mjs';

function pdfFixture() {
  const text = 'BT /F1 12 Tf 28 50 Td (Shared proposal number 3815) Tj ET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 120] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${text.length} >>\nstream\n${text}\nendstream`];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((o, i) => {
    const offset = String(pdf.length).padStart(10, '0');
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return `${offset} 00000 n \n`;
  });
  return `${pdf}xref\n0 6\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n${pdf.length}\n%%EOF\n`;
}

test('Linux: local project beside a read-only FlatCrate and personal files in normal chat', {skip:process.platform !== 'linux'}, async t => {
  assert.match(process.env.XAUTHORITY || '', /xvfb-run\./);
  const parent = await mkdtemp(join(tmpdir(), 'desktop-fixture-'));
  t.after(() => rm(parent, { recursive:true, force:true }));
  const root = join(parent, 'Local');
  await mkdir(root);
  const gateway = await start(t), id = `crate-${'c'.repeat(32)}`;
  gateway.session.workspaceId = 'personal';
  gateway.session.user.id = '1'.repeat(64);
  gateway.session.config.mcp = {};
  gateway.spaces = [gateway.spaces[0], {id, name:'Proposals', kind:'flatcrate', files:'read'}];
  gateway.policies.set(id, { ...gateway.session, workspaceId:id });
  gateway.projectFiles.set('personal', new Map([['own.md','Private team-free notes']]));
  gateway.projectFiles.set(id, new Map([['estimate.pdf',pdfFixture()]]));
  const { js, waitFor, click, fill, content, profile, navigation } = await openDesktop(t);
  const gtk = join(dirname(profile), 'gtk-3.0');
  await mkdir(gtk, {recursive:true});
  await writeFile(join(gtk, 'bookmarks'), `${pathToFileURL(parent)} Test projects\n`);
  await fill('#address',gateway.address);
  await fill('#key',gateway.key);
  await click('#sign-in');
  await waitFor(() => js($ => $('#space').value === 'personal' && !$('#switch').disabled));
  await navigation();
  const workspace = async target => {
    await click(`#projects [value="${target}"]`);
    await waitFor(() => js(($, target) => $('#space').value === target, target));
    await navigation();
  };
  await workspace(id);
  assert.ok(await js($ => $('#drop').hidden && $('#picker').disabled));
  await fill('#prompt','Compare my local notes with the PDF in this workspace');
  await click('#new-project');
  await fill('#project-name','Drafts');
  await click('#create-project');
  const xdo = async (...args) => (await promisify(execFile)('xdotool', args, {timeout:10000})).stdout.trim();
  const dialog = await xdo('search','--onlyvisible','--sync','--name','^Choose a parent folder$');
  await xdo('windowfocus','--sync',dialog,'key','alt+1');
  await delay(250);
  await xdo('key','Home','alt+o');
  await waitFor(() => js($ => !$('#linked-folder').hidden && !$('#desk').inert));
  assert.equal(await content('#local-name'),'Drafts');
  assert.match(await js($ => $('#prompt').value),/^Compare/);
  const notes = join(root, 'Drafts', 'bid.txt');
  await writeFile(notes, 'Local bid 5922');
  await click('#editor button[title="Refresh files"]');
  await waitFor(() => js($ => !!$('.ed-list [data-path="bid.txt"]')));
  await click('.ed-list [data-path="bid.txt"]');
  await waitFor(() => js($ => $('#editor textarea').value === 'Local bid 5922'));
  await fill('#editor textarea','Local bid 5923');
  await click('.ed-save');
  await waitFor(() => js($ => $('.ed-actions small').textContent === 'Saved'));
  assert.equal(await readFile(notes,'utf8'),'Local bid 5923');
  assert.deepEqual([...gateway.projectFiles.get(id).keys()], ['estimate.pdf']);
  const ask = async (steps, answer) => {
    let n = 0;
    gateway.complete = () => {
      if (n === steps.length) return {role:'assistant',content:answer};
      const [name, path] = steps[n++];
      return {role:'assistant',content:null,tool_calls:[{id:`s${n}`,type:'function',function:{name,arguments:JSON.stringify({path})}}]};
    };
    await click('#send');
    for (const [name, , expected] of steps) {
      await waitFor(() => js(($, title) => $('#review').open && $('#review-title').textContent.toLowerCase().includes(title), name.replaceAll('_',' ')));
      const request = gateway.completions.at(-1);
      assert.ok(request.tools.some(t=>t.function.name === name));
      assert.ok(!request.tools.some(t=>/edit_file|create_file/.test(t.function.name)));
      assert.doesNotMatch(JSON.stringify(request.messages), expected);
      await click('#approve');
    }
    await waitFor(() => js(($, answer) => !$('#prompt').disabled && $('#thread').textContent.includes(answer),answer));
    const last = gateway.completions.at(-1);
    const replies = last.messages.filter(m => m.role === 'tool');
    assert.equal(replies.length, steps.length);
    for (const [i, [, , expected]] of steps.entries()) assert.match(replies[i].content,expected);
    assert.doesNotMatch(JSON.stringify(last), /%PDF-|\/tmp\/desktop-fixture-/);
    return last;
  };
  await ask([['list_workspace_files','',/estimate\.pdf/],['read_workspace_file','estimate.pdf',/3815/],
    ['list_files','',/bid\.txt/],['read_file','bid.txt',/5923/]],'Compared both files.');
  assert.deepEqual(gateway.downloads,['estimate.pdf']);
  await workspace('personal');
  assert.ok(await js($ => $('#linked-folder').hidden && $('#editor').hidden));
  await fill('#prompt','What is in my personal workspace?');
  const personal = await ask([['list_workspace_files','',/own\.md/],['read_workspace_file','own.md',/Private team-free/]],'Checked personal notes.');
  assert.deepEqual(personal.tools.map(t=>t.function.name),['list_workspace_files','read_workspace_file']);
  assert.doesNotMatch(JSON.stringify(personal),/5923|3815|bid\.txt|estimate\.pdf/);
  await workspace(id);
  assert.equal(await content('#local-name'),'Drafts');
  await click('#unlink-folder');
  await waitFor(() => js($ => $('#linked-folder').hidden));
  assert.equal(await readFile(notes,'utf8'),'Local bid 5923');
});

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
