import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { json } from 'node:stream/consumers';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';
import { openDesktop, pickFirstFolder } from './window.mjs';
import { start } from './server.mjs';

const toolCall = (name, args, id = 'request') => ({ role: 'assistant', content: null,
  tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });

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

test('Linux: remembered folders survive restarts, stay scoped and can be forgotten', {skip:process.platform !== 'linux'}, async t => {
  const { js, waitFor, click, fill, content, profile, navigation, restart } = await openDesktop(t);
  const gateway = await start(t), id = `crate-${'c'.repeat(32)}`;
  gateway.session.workspaceId = 'personal';
  gateway.session.user.id = '1'.repeat(64);
  gateway.spaces = [gateway.spaces[0], { id, name: 'Proposals', kind: 'flatcrate', files: 'read' }];
  gateway.policies.set(id, { ...gateway.session, workspaceId: id });
  const team = `#team-projects [value="${id}"]`;
  const connect = async () => {
    await fill('#address', gateway.address);
    await fill('#key', gateway.key);
    await click('#sign-in');
    await waitFor(() => js($ => $('#space').value === 'personal' && !$('#switch').disabled));
    await navigation();
  };
  async function create(name) {
    await fill('#project-name', name);
    await click('#create-project');
    await pickFirstFolder('Choose a parent folder');
    await waitFor(() => js($ => !$('#desk').inert && !!$('#unlink-folder').getClientRects().length));
  }
  await click('#offline');
  await navigation();
  await click('#new-project');
  await create('Offline');
  await fill('#prompt', 'Only in Offline');
  await click('#quick-chat');
  await navigation();
  await click('[data-provider="synthetic"]');
  await fill('#provider', 'custom');
  await fill('#address', 'http://127.0.0.1:13077/v1');
  await fill('#model-id', 'fixture');
  await click('#sign-in');
  await waitFor(() => js($ => $('#popup').open));
  assert.match(await content('#details'), /drafts.*other folders/);
  await click('#popup[open] #buttons .outlined');
  await waitFor(() => js($ => !$('#cancel').disabled));
  await click('#cancel');
  await click('#projects [title="Offline"]');
  await navigation();
  assert.equal(await js($ => $('#prompt').value), 'Only in Offline');
  await restart();
  await click('#offline');
  await navigation();
  assert.match(await content('#projects'), /Offline/);
  await restart();
  await connect();
  assert.doesNotMatch(await content('#projects'), /Offline/);
  await click(team);
  await click('#join-new');
  await create('Team folder');
  await click('#new-project');
  await create('Local folder');
  const marker = join(dirname(profile), 'Fixture', 'Local', 'Local folder', 'keep.txt');
  await writeFile(marker, 'Still here');
  // Denying one completion in Chat must not revoke personal or derived local projects.
  await fill('#prompt', 'Unsent local draft');
  await click('#quick-chat');
  await navigation();
  gateway.fail = [403, 'model_not_allowed', 'Model unavailable'];
  await fill('#prompt', 'Keep this Chat draft');
  await click('#send');
  await waitFor(() => js($ => $('#stop').hidden && !$('#banner').hidden));
  assert.equal(gateway.completions.length, 1);
  assert.equal(await js($ => $('#prompt').value), 'Keep this Chat draft');
  gateway.fail = null;
  await click('#projects [title="Local folder"]');
  await navigation();
  assert.equal(await js($ => $('#prompt').value), 'Unsent local draft');
  await restart();
  await connect();
  await click(team);
  await waitFor(() => js($ => $('#local-name').textContent === 'Team folder' && !$('#desk').inert));
  await click('#projects [title="Local folder"]');
  await waitFor(() => js($ => !$('#desk').inert && !!$('.ed-list [data-path="keep.txt"]')));
  await click('#unlink-folder');
  await click('#popup[open] .primary');
  await waitFor(() => js($ => !$('#desk').inert && !$('#projects [title="Local folder"]')));
  assert.equal(await readFile(marker, 'utf8'), 'Still here');
  await restart();
  await connect();
  assert.doesNotMatch(await content('#projects'), /Local folder/);
  assert.doesNotMatch(await content(team), /Set up/);
  await restart();
  gateway.session.user.id = '2'.repeat(64);
  await connect();
  assert.match(await content(team), /Set up/);
});

test('Linux: a team keeps its drafts across tool denial and reselection of a moved folder', {skip:process.platform !== 'linux'}, async t => {
  const { js, waitFor, click, fill, content, profile, navigation } = await openDesktop(t);
  const gateway = await start(t), id = `crate-${'a'.repeat(32)}`;
  gateway.session.workspaceId = 'personal';
  gateway.session.user.id = '1'.repeat(64);
  gateway.spaces = [gateway.spaces[0], { id, name: 'Quotes', kind: 'flatcrate', files: 'read' }];
  gateway.policies.set(id, { ...gateway.session, workspaceId: id });
  const team = `#team-projects [value="${id}"]`;
  const choose = async () => {
    await click(team);
    await click('#join-folder');
    await pickFirstFolder('Choose a project folder');
    await navigation();
  };
  await fill('#address', gateway.address);
  await fill('#key', gateway.key);
  await click('#sign-in');
  await waitFor(() => js($ => $('#space').value === 'personal' && !$('#switch').disabled));
  await choose();
  assert.equal(await content('#local-name'), 'Local');
  gateway.toolFailure = [403, 'tool_not_allowed', 'Access changed'];
  await fill('#prompt', 'Review quote');
  await click('#send');
  await waitFor(() => js($ => $('#review').open));
  await click('#approve');
  await waitFor(() => js($ => $('#stop').hidden && !$('#banner').hidden));
  assert.equal(gateway.calls.length, 1);
  assert.equal(await js($ => $('#prompt').value), 'Review quote');
  assert.equal(await js($ => $('#space').value), id);

  await click('#quick-chat');
  await navigation();
  const root = join(dirname(profile), 'Fixture');
  await rename(join(root, 'Local'), join(root, 'Moved'));
  await click('#refresh');
  await navigation();
  assert.match(await content(team), /Unavailable/);
  await choose();
  assert.equal(await content('#local-name'), 'Moved');
  assert.equal(await js($ => $('#prompt').value), 'Review quote');
});

test('Linux: direct project links are scoped by key even without a saved conversation', {skip:process.platform !== 'linux'}, async t => {
  const { js, waitFor, click, fill, content, navigation, restart, profile } = await openDesktop(t);
  async function signIn(key) {
    await click('#personal-route');
    await fill('#provider', 'custom');
    await fill('#address', 'http://127.0.0.1:13077/v1');
    await fill('#model-id', 'fixture');
    await fill('#key', key);
    await click('#sign-in');
    await waitFor(() => js($ => !!$('#desk.direct #switch:enabled') && !$('#welcome').open));
    await navigation();
  }
  await signIn('first-key');
  await click('#pick-folder');
  await pickFirstFolder('Choose a project folder');
  await waitFor(() => js($ => !!$('#projects [aria-current=true]') && !$('#desk').inert));
  await restart();
  await signIn('second-key');
  assert.equal(await js($ => !!$('#projects .project-entry')), false);
  await restart();
  await signIn('first-key');
  await click('#projects [title="Local"]');
  await navigation();
  assert.equal(await content('#projects [aria-current=true]'), 'Local');
  await click('#unlink-folder');
  await click('#popup[open] .primary');
  await waitFor(() => js($ => !$('#desk').inert && !$('#projects .project-entry')));
  await restart();
  await signIn('first-key');
  assert.equal(await js($ => !!$('#projects .project-entry')), false);

  const create = async () => {
    await click('#new-project');
    await fill('#project-name', 'Notes');
    await click('#create-project');
    await pickFirstFolder('Choose a parent folder');
    await navigation();
  };
  await create();
  await fill('#prompt', 'Keep with Notes');
  await click('#quick-chat');
  await navigation();
  const root = join(dirname(profile), 'Fixture', 'Local');
  await rename(join(root, 'Notes'), join(root, 'Moved'));
  await create();
  assert.match(await content('#banner'), /already linked/);
  assert.equal(await js($ => $('#prompt').value), '');
  assert.deepEqual(await readdir(root), ['Moved']);
  await rename(join(root, 'Moved'), join(root, 'Notes'));
  await click('#projects [title="Notes"]');
  await navigation();
  assert.equal(await js($ => $('#prompt').value), 'Keep with Notes');
});

test('Linux: independent local projects and a read-only shared folder beside editable files', {skip:process.platform !== 'linux'}, async t => {
  assert.match(process.env.XAUTHORITY || '', /xvfb-run\./);
  const parent = await mkdtemp(join(tmpdir(), 'desktop-fixture-'));
  t.after(() => rm(parent, { recursive:true, force:true }));
  const root = join(parent, 'Local');
  await mkdir(root);
  const gateway = await start(t), id = `crate-${'c'.repeat(32)}`;
  gateway.session.config.permission = {bash: {'*':'ask', 'git status':'allow', 'git diff':'allow', 'sudo *':'deny'}};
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
  assert.doesNotMatch(await content('#rail'), /My files/i);
  await fill('#prompt', 'Stay here on cancel');
  const team = `#team-projects [value="${id}"]`;
  await click(team);
  await click('#join-folder');
  await pickFirstFolder('Choose a project folder', true);
  await navigation();
  assert.equal(await js($ => $('#prompt').value), 'Stay here on cancel');
  assert(!gateway.scopes.some(s => s.scope === id || s.route.includes(id)));
  const create = async name => {
    await fill('#project-name',name);
    await click('#create-project');
    await pickFirstFolder('Choose a parent folder');
    await waitFor(() => js(($, name) => $('#local-name').textContent === name && !$('#desk').inert, name));
    await navigation();
  };
  await click(team);
  await click('#join-new');
  await create('Drafts');
  assert.equal(await content('#editor .ed-top h2'), 'Workspace Files');
  assert.equal(await content('#shared-name'), 'Proposals');
  assert.match(await content('#shared-folder'), /Read only/);
  assert.equal(await js($ => $('#prompt').value), '');
  await click('#shared-folder');
  await waitFor(() => js($ => !!$('#files [title="Attach estimate.pdf"]')));
  assert.ok(await js($ => $('#drop').hidden && $('#picker').disabled));
  await fill('#prompt','Compare my local notes with the PDF in this workspace');
  const notes = join(root, 'Drafts', 'bid.txt');
  await mkdir(join(root, 'Drafts', 'Proposals'));
  await writeFile(notes, 'Local bid 5922');
  await click('#editor button[title="Refresh files"]');
  await waitFor(() => js($ => !!$('.ed-list [data-path="bid.txt"]')));
  assert.ok(await js($ => $('.ed-tree #shared-root + .ed-list [data-path="Proposals"]') &&
    getComputedStyle($('#shared-folder')).backgroundColor !== getComputedStyle($('.ed-folder')).backgroundColor));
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
      assert.ok(request.tools.some(t=>t.function.name === 'edit_file'));
      assert.ok(!request.tools.some(t=>t.function.name === 'create_workspace_file'));
      assert.doesNotMatch(JSON.stringify(request.messages), expected);
      await click('#approve');
    }
    await waitFor(() => js(($, answer) => $('#stop').hidden && $('#thread').textContent.includes(answer),answer));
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
  assert.ok(await js($ => !$('.save-team:not([hidden])')));
  await click('#new-project');
  await create('Private');
  assert.ok(await js($ => $('#shared-folder').hidden && !$('#editor').hidden && !$('#files').textContent));
  await writeFile(join(root, 'Private', 'own.md'), 'Only in local files');
  await fill('#prompt','What is in my local project?');
  const personal = await ask([['list_files','',/own\.md/],['read_file','own.md',/Only in local files/]],'Checked personal notes.');
  assert.deepEqual(personal.tools.map(t=>t.function.name),['list_files','read_file','search_files','create_file','edit_file']);
  assert.doesNotMatch(JSON.stringify(personal),/5923|3815|bid\.txt|estimate\.pdf/);
  assert.ok(!gateway.requests.some(route => /personal|local:/.test(route)));
  assert.equal(gateway.scopes.filter(s => s.route.startsWith('/openai/')).at(-1).scope, undefined);
  await click('#auto-approve');
  assert.ok(await js($ => !$('#auto-shared') && !$('#auto-shared-create') && !$('#auto-local-write').checked));
  await click('#auto-local-write');
  await click('#panel-body .primary');
  await waitFor(() => js($ => !$('#panel').open));
  gateway.complete = input => input.messages.at(-1).role === 'user'
    ? toolCall('create_file', { path:'local.ts', text:'export const x = 1;' })
    : { role:'assistant', content:'Created local file.' };
  await fill('#prompt','Create local.ts');
  await click('#send');
    await waitFor(() => js($ => $('#stop').hidden && !!$('.ed-list [data-path="local.ts"]')));
  assert.equal(await readFile(join(root, 'Private', 'local.ts'), 'utf8'), 'export const x = 1;');
  assert.match(await content('#thread'), /auto-approved.*create file/);
  assert.ok(!gateway.completions.at(-1).tools.some(t => t.function.name === 'bash'));
  await click('#auto-approve');
  if (await js($ => !!$('#auto-execution'))) {
    await click('#auto-execution');
    await click('#panel-body .primary');
    await waitFor(() => js($ => !$('#panel').open));
    gateway.complete = () => toolCall('bash', {command:'npm test'}, 'managed-command');
    await fill('#prompt', 'Check the project');
    await click('#send');
    await waitFor(() => js($ => $('#review').open));
    assert.match(await content('#review-title'), /bash.*Private/);
    assert.ok(await js($ => !$('#remember-command').hidden));
    await click('#decline');
    await waitFor(() => js($ => $('#stop').hidden));
    assert.match(await content('#thread'), /Project action declined/);
  } else await click('#panel [title="Close panel"]');
  await fill('#prompt', 'Private follow-up');
  await click('#new-project');
  await create('Other');
  assert.equal(await js($ => $('#prompt').value), '');
  assert.doesNotMatch(await content('#thread'), /Checked personal notes/);
  await click('#projects [title="Private"]');
  await navigation();
  assert.match(await content('#auto-approve'), /Off/);
  assert.match(await content('#thread'), /auto-approved.*create file/);
  assert.equal(await js($ => $('#prompt').value), 'Private follow-up');
  await click(team);
  await navigation();
  assert.equal(await content('#local-name'),'Drafts');
  assert.match(await content('#thread'), /Compared both files/);
  await click('#unlink-folder');
  await click('#popup[open] .primary');
  await navigation();
  assert.equal(await js($ => $('#prompt').value), 'Stay here on cancel');
  assert.ok(await js($ => !!$('#team-projects .join-label') && $('#editor').hidden));
  assert.equal(await readFile(notes,'utf8'),'Local bid 5923');
});

test('Linux: shared creation, scoped read consent and revocation during review', {skip:process.platform !== 'linux'}, async t => {
  const { js, waitFor, click, fill, content, navigation, openTeam } = await openDesktop(t);
  const gateway = await start(t);
  const id = `crate-${'e'.repeat(32)}`;
  const team = { id, name: 'Estimates', kind: 'flatcrate', files: 'write' };
  gateway.session.user.id = '1'.repeat(64);
  gateway.session.workspaceId = 'personal';
  gateway.session.config.mcp = {};
  gateway.policies.set(id, { ...gateway.session, workspaceId: id });
  gateway.spaces = [gateway.spaces[0], team];
  const files = new Map([['original.md', 'Original price']]);
  gateway.projectFiles.set(id, files);
  await fill('#address', gateway.address);
  await fill('#key', gateway.key);
  await click('#sign-in');
  await waitFor(() => js($ => $('#space').value === 'personal' && !$('#switch').disabled));
  const selector = `#team-projects [value="${id}"]`;
  await openTeam(selector);
  await navigation();
  assert.match(await content('#file-access'), /Read & write/);
  assert.match(await content('#auto-approve'), /Off/);
  await click('#auto-approve');
  assert.ok(await js($ => !$('#auto-execution')?.checked && !$('#auto-shared').checked && !$('#auto-local').checked && !$('#auto-local-write').checked && !$('#auto-shared-create').checked));
  await click('#auto-shared');
  await click('#panel-body .primary');
  await waitFor(() => js($ => !$('#panel').open && /shared reads/.test($('#auto-approve').textContent)));

  const proposed = '# Revised price\n\nProposed only.';
  const send = async (name, args, reply) => {
    gateway.complete = input => input.messages.at(-1).role === 'user'
      ? toolCall(name, args)
      : { role:'assistant', content:reply };
    await fill('#prompt', `${name}: ${args.path}`);
    await click('#send');
  };
  const review = () => waitFor(() => js($ => $('#review').open));
  const ready = () => waitFor(() => js($ => $('#stop').hidden && !$('#review').open));
  await send('read_workspace_file', { path:'original.md' }, proposed);
  await waitFor(() => js($ => $('#stop').hidden && !!$('.save-team:not([hidden])')));
  assert.deepEqual(gateway.downloads, ['original.md']);
  assert.match(await content('#thread'), /auto-approved/);
  await click('.save-team');
  assert.equal(await content('.reply-content'), proposed);
  await fill('#reply-name', 'original.md');
  await click('#panel-body .primary');
  await waitFor(() => js($ => /already exists/.test($('#panel-body').textContent)));
  assert.equal(files.get('original.md'), 'Original price');
  await fill('#reply-name', 'Copy.md');
  await click('#panel-body .primary');
  await waitFor(() => js($ => !$('#panel').open && !!$('#files [title="Attach Copy.md"]')));
  assert.equal(files.get('Copy.md'), proposed);

  await send('list_files', { path:'' });
  await review();
  assert.match(await content('#review-details'), /Local project/);
  await click('#decline');
  await ready();
  const save = async path => {
    await send('create_workspace_file', { path, text:proposed }, 'Shared draft created.');
    await review();
    assert.equal(await content('#review-title'), `Save to team: ${path}`);
    assert.match(await content('#review-details'), /Everyone in Estimates/);
    assert.equal(await content('#preview pre'), proposed);
    assert.ok(!files.has(path));
  };
  await save('Declined.md');
  await click('#decline');
  await ready();
  assert.ok(!files.has('Declined.md'));
  await save('Approved.md');
  await click('#approve');
  await waitFor(() => js($ => $('#stop').hidden && !!$('#files [title="Attach Approved.md"]')));
  assert.equal(files.get('Approved.md'), proposed);
  assert.match(gateway.completions.at(-1).messages.at(-1).content, /Created shared team file: Approved.md/);

  const policy = gateway.policies.get(id);
  policy.config.mcp.essentials = { type: 'remote', enabled: true, url: '${FLATCODE}/mcp/essentials' };
  policy.builtInTools = ['create_pdf'];
  gateway.catalogs.set('essentials', [{ name: 'create_pdf', inputSchema: { type: 'object' } }]);
  gateway.pdf = Buffer.from(pdfFixture());
  gateway.etag = '"pdf"';
  await click('#refresh');
  await navigation();
  await click('.save-team');
  await fill('#reply-format', 'pdf');
  assert.equal(await js($ => $('#reply-name').value), 'Draft.pdf');
  await click('#panel-body .primary');
  await waitFor(() => js($ => !$('#panel').open));
  assert.equal(files.get('Draft.pdf'), gateway.pdf.toString());
  assert.deepEqual(gateway.calls.at(-1), { name:'create_pdf', arguments:{ title:'Draft', text:proposed } });
  await save('Proposal.pdf');
  await click('#approve');
  await ready();
  assert.equal(files.get('Proposal.pdf'), gateway.pdf.toString());
  assert.ok(!JSON.stringify(gateway.completions).includes(gateway.pdf.toString('base64')));
  gateway.holdTool = Promise.withResolvers();
  await save('Revoked.pdf');
  await click('#approve');
  await waitFor(() => gateway.calls.at(-1)?.arguments.title === 'Revoked');
  team.files = 'read';
  gateway.holdTool.resolve();
  await ready();
  assert.ok(!files.has('Revoked.pdf'));
  team.files = 'write';
  await click('#refresh');
  await navigation();

  await click('#auto-approve');
  assert.ok(await js($ => !$('#auto-lookups')), 'PDF creation alone does not enable automatic lookups');
  if (await js($ => $('#auto-shared').checked)) await click('#auto-shared');
  await click('#auto-shared-create');
  await click('#panel-body .primary');
  await waitFor(() => js($ => !$('#panel').open && /shared creation/.test($('#auto-approve').textContent)));
  await send('read_workspace_file', { path:'original.md' });
  await review();
  await click('#decline');
  await ready();
  assert.deepEqual(gateway.downloads, ['original.md']);
  await send('create_workspace_file', { path:'Auto.md', text:proposed }, 'Created automatically.');
  await ready();
  assert.equal(files.get('Auto.md'), proposed);
  assert.match(await content('#thread'), /auto-approved.*create workspace file \/ Auto.md/);
  await send('create_workspace_file', { path:'original.md', text:'Do not overwrite' });
  await ready();
  assert.equal(files.get('original.md'), 'Original price');
  assert.match(await content('#thread'), /Failed \(auto-approved\): create workspace file/);

  gateway.complete = () => {
    team.files = 'read'; // Revoke between tool advertisement and the automatic upload.
    return toolCall('create_workspace_file', { path:'Blocked.md', text:proposed });
  };
  await fill('#prompt', 'Share Blocked.md');
  await click('#send');
  await ready();
  assert.ok(!files.has('Blocked.md'));
  assert.match(await content('#auto-approve'), /Off/);
  assert.match(await content('#file-access'), /Read only/);
  team.files = 'write';
  await click('#refresh');
  await navigation();
  await click('.save-team:not([hidden])');
  await fill('#reply-name', 'Stale.md');
  team.files = 'read';
  await click('#panel-body .primary');
  await waitFor(() => js($ => /access changed/.test($('#panel-body').textContent)));
  assert.ok(!files.has('Stale.md'));
  await click('#panel [title="Close panel"]');
  team.files = 'write';
  await click('#refresh');
  await navigation();
  await save('Revoked.md');
  team.files = 'read'; // Same session validator, different /workspaces permission.
  await click('#approve');
  await ready();
  assert.ok(!files.has('Revoked.md'));
  await click('#refresh');
  await waitFor(() => js($ => $('#drop').hidden && !$('.save-team:not([hidden])') && !$('#desk').inert));
  await click('#quick-chat');
  await navigation();
  await openTeam(selector);
  assert.match(await content('#auto-approve'), /Off/);
  assert.match(await content('#file-access'), /Read only/);
});

test('Linux: managed local edit previews, independent consent, sequential replacements and undo', {skip:process.platform !== 'linux'}, async t => {
  const { js, waitFor, click, fill, content, profile, openTeam, navigation } = await openDesktop(t);
  const gateway = await start(t);
  const id = `crate-${'b'.repeat(32)}`;
  gateway.session.user.id = '1'.repeat(64);
  gateway.session.workspaceId = 'personal';
  gateway.session.config.provider.flatclaw.models.other = { name:'Other model', tool_call:true };
  gateway.spaces = [gateway.spaces[0], { id, name:'Reports', kind:'flatcrate', files:'read' }];
  gateway.policies.set(id, { ...gateway.session, workspaceId:id });
  const path = 'total.ts';
  const shared = new Map([[path, 'Unrelated shared text']]);
  gateway.projectFiles.set(id, shared);
  await fill('#address', gateway.address);
  await fill('#key', gateway.key);
  await click('#sign-in');
  await waitFor(() => js($ => $('#space').value === 'personal' && !$('#switch').disabled));
  await openTeam(`#team-projects [value="${id}"]`);
  await navigation();
  const root = join(dirname(profile), 'Fixture', 'Local', await content('#local-name'));
  const file = join(root, path);
  const original = 'export function total(a, b) {\n  return a - b;\n}\n';
  const revised = original.replace('a - b', 'a + b');
  const read = ['read_file', { path }];
  const edit = ['edit_file', { path, old_text:'a - b', text:'a + b' }];
  const run = async (...steps) => {
    let i = 0;
    gateway.complete = () => i < steps.length ? toolCall(...steps[i++], `step${i}`) : { role:'assistant', content:'Finished.' };
    await fill('#prompt', 'Update the calculation');
    await click('#send');
  };
  const review = name => waitFor(() => js(($, text) => $('#review').open && $('#review-title').textContent.includes(text), name));
  const ready = () => waitFor(() => js($ => $('#stop').hidden && !$('#review').open));
  const toggle = async (...ids) => {
    await click('#auto-approve');
    assert.ok(await js($ => !$('#auto-shared-create')));
    for (const scope of ids) await click(`#auto-${scope}`);
    await click('#panel-body .primary');
    await waitFor(() => js($ => !$('#panel').open));
  };
  await run(['create_file', { path, text:original }]);
  await review('create file');
  assert.match(await content('#review-details'), /Local project/);
  assert.equal(await js($ => $('#preview pre').textContent), original);
  await click('#decline');
  await ready();
  assert.deepEqual(await readdir(root), []);
  await writeFile(file, original);
  await run(read, edit);
  await review('read file');
  await click('#approve');
  await review('edit file');
  assert.deepEqual(await js(() => [...document.querySelectorAll('#preview pre')].map(p => p.textContent)), [original, revised]);
  assert.equal(await readFile(file, 'utf8'), original);
  await click('#approve');
  await ready();
  assert.equal(await readFile(file, 'utf8'), revised);
  await click('.ed-list [data-path="total.ts"]');
  await waitFor(() => js(($, text) => $('#editor textarea').value === text, revised));
  await click('#undo-edit');
  await click('#popup .primary');
  await waitFor(() => js(($, text) => $('#undo-edit').hidden && $('#editor textarea').value === text, original));

  await toggle('local-write');
  await run(read, edit);
  await review('read file'); // Write consent does not share file contents.
  assert.ok(await js($ => $('#editor').inert));
  await click('#approve');
  await ready();
  assert.equal(await readFile(file, 'utf8'), revised);
  assert.match(await content('#thread'), /auto-approved.*local project \/ edit file/);
  await fill('#editor textarea', 'Unsaved changes');
  await run();
  await ready();
  assert.ok(!gateway.completions.at(-1).tools.some(t => ['create_file','edit_file'].includes(t.function.name)));
  assert.doesNotMatch(JSON.stringify(gateway.completions.at(-1)), /Unsaved changes/);
  await click('#undo-edit');
  assert.match(await content('#banner'), /Save or discard/);
  assert.equal(await js($ => $('#editor textarea').value), 'Unsaved changes');
  await fill('#editor textarea', revised);
  await toggle('local', 'shared');
  const helper = 'helper.ts';
  await run(['list_files', {path:''}], ['search_files', {query:'function total'}], read,
    ['edit_file', { path, old_text:'total', text:'sum' }], ['create_file', { path:helper, text:'export const n = 1;' }],
    ['edit_file', { path:helper, old_text:'1', text:'2' }], ['edit_file', { path, old_text:'a + b', text:'b + a' }], read);
  await ready();
  assert.equal(await readFile(join(root, helper), 'utf8'), 'export const n = 2;');
  const final = revised.replace('total','sum').replace('a + b','b + a');
  assert.equal(await readFile(file, 'utf8'), final);
  assert.equal(await js($ => $('#editor textarea').value), final);
  assert.equal(gateway.completions.at(-1).messages.at(-1).content, final);
  assert.equal(shared.get(path), 'Unrelated shared text');
  assert.doesNotMatch(JSON.stringify(gateway.completions), /Unrelated shared text|\/tmp\/flatcoworker-webkit-|localWrite|editorClean/);
  await run(['read_workspace_file', {path}], ['edit_file', {path, text:'Invalid cross-scope edit'}]);
  await ready();
  assert.equal(await readFile(file, 'utf8'), final, 'A shared read is not a local edit snapshot');
  await writeFile(file, 'External change');
  await click('#undo-edit');
  await click('#popup .primary');
  await waitFor(() => js($ => /changed or was removed/.test($('#banner').textContent)));
  assert.equal(await readFile(file, 'utf8'), 'External change');

  gateway.complete = input => toolCall(input.tools[0].function.name, {quote:42});
  await fill('#prompt','Use the company connection');
  await click('#send');
  await review('lookup');
  await click('#decline');
  await ready();
  assert.deepEqual(gateway.calls, []);
  for (const model of ['other', 'company']) {
    await click('#choose-model');
    await waitFor(() => js($ => !!$('#panel[open] .model-choice')));
    await click(`.model-choice[value="${model}"]`);
    await waitFor(() => js($ => !$('#panel').open));
    await click('#auto-approve');
    assert.ok(await js($ => $('#auto-lookups').checked && !$('#auto-local').checked && !$('#auto-local-write').checked &&
      !$('#auto-shared').checked && !$('#auto-execution')?.checked));
    await click('#panel .panel-top button');
  }
  await toggle('local');
  await run(read, ['edit_file', { path, text:'Will be stale' }]);
  await review('edit file');
  await writeFile(file, 'More recent change');
  await click('#approve');
  await ready();
  assert.equal(await readFile(file, 'utf8'), 'More recent change');
  assert.match(await content('#thread'), /Failed: local project \/ edit file/);
  await click('#quick-chat');
  await navigation();
  assert.ok(await js($ => $('#undo-edit').hidden && $('#auto-approve').textContent === 'Auto-approve: eligible lookups'));
});

test('Linux: temporary computer access is independent of file access and resets on a model change', {skip:process.platform !== 'linux'}, async t => {
  const gateway = await start(t);
  const {js, waitFor, fill, click, content, navigation} = await openDesktop(t);
  gateway.session.user.id = '1'.repeat(64);
  gateway.session.workspaceId = 'personal';
  gateway.session.config.mcp = {};
  gateway.session.config.permission = {bash:{'*':'ask','git status':'allow','git diff':'allow','sudo *':'deny'}};
  gateway.session.config.provider.flatclaw.models.other = {name:'Other model',tool_call:true};
  gateway.complete = () => ({role:'assistant',content:'Ready.'});
  await fill('#address', gateway.address);
  await fill('#key', gateway.key);
  await click('#sign-in');
  await waitFor(() => js($ => $('#space').value === 'personal' && !$('#switch').disabled));
  await navigation();
  await click('#auto-approve');
  assert.ok(await js($ => !!$('#auto-execution') && !$('#auto-execution').checked && !$('#auto-local') && !$('#auto-shared')));
  await click('#auto-execution');
  await click('#panel-body .primary');
  await waitFor(() => js($ => !$('#panel').open));
  assert.match(await content('#auto-approve'), /Computer use on/);
  gateway.complete = () => toolCall('bash', {command:'pwd'}, 'sandbox');
  await fill('#prompt', 'Check the temporary workspace');
  await click('#send');
  await waitFor(() => js($ => $('#review').open));
  const names = gateway.completions.at(-1).tools.map(t => t.function.name);
  assert.ok(names.includes('bash') && names.includes('computer_use'));
  assert.ok(!names.some(name => ['read_file','edit_file','create_file','list_files'].includes(name)));
  assert.match(await content('#review'), /temporary workspace/i);
  await click('#decline');
  await waitFor(() => js($ => $('#stop').hidden && !$('#review').open));
  await click('#choose-model');
  await waitFor(() => js($ => !!$('#panel[open] .model-choice')));
  await click('.model-choice[value="other"]');
  await waitFor(() => js($ => !$('#panel').open));
  assert.match(await content('#auto-approve'), /Computer use off/);
  gateway.complete = () => ({role:'assistant',content:'Ready.'});
  await fill('#prompt', 'What can you do now?');
  await click('#send');
  await waitFor(() => gateway.completions.length === 2 && js($ => $('#stop').hidden));
  assert.ok(!gateway.completions.at(-1).tools?.some(t => ['bash','computer_use','chrome'].includes(t.function.name)));
  assert.equal(gateway.calls.length, 0);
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
  await pickFirstFolder('Choose a project folder');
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
  await click('#quick-chat');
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
  await click('#quick-chat');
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
  let action;
  const server = createServer(async (req, res) => {
    const body = await json(req);
    requests.push(body);
    const count = body.messages.filter(m => m.role === 'tool').length;
    const fn = count === 0 ? 'read_file' : 'edit_file';
    const args = {path: 'Notes.md'};
    if (count) args.text = 'Agent revision';
    const message = action ? toolCall(...action) : !body.tools.some(t => t.function.name === 'edit_file') ? {role:'assistant', content:'Read only.'}
      : count < 2 ? toolCall(fn, args, `step${count}`) : {role:'assistant', content:'Saved the revision.'};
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
  await waitFor(() => js($ => !$('#undo-edit').hidden && $('#stop').hidden && !!$('#thread .prose')));
  assert.equal(await readFile(path, 'utf8'), 'Agent revision');
  await click('#undo-edit');
  await click('#popup[open] .primary');
  await waitFor(() => js($ => $('#undo-edit').hidden && $('#editor textarea').value === 'Offline revision'));
  await prepareEdit();
  await writeFile(path, 'External revision');
  await click('#approve');
  await waitFor(() => js($ => $('#stop').hidden && $('#prompt').value === 'Update my notes'));
  assert.match(await content('#thread'), /Failed: edit file/);
  assert.equal(await readFile(path, 'utf8'), 'External revision');
  assert.equal(requests.length, 5);
  await click('#quick-chat');
  await navigation();
  assert.equal(await js($ => $('#prompt').value), 'Outside project');
  assert.equal(await content('#thread'), '');
  assert.doesNotMatch(await content('#history'), /Update my notes/);
  await click('#projects [title="Workspace"]');
  await navigation();
  assert.equal(await js($ => $('#prompt').value), 'Update my notes');
  assert.match(await content('#thread'), /Saved the revision/);
  assert.equal(requests.length, 5);
  await click('#auto-approve');
  assert.ok(await js($ => !$('#auto-shared') && !$('#auto-local-write').checked));
  await click('#auto-local-write');
  await click('#auto-local');
  await click('#panel-body .primary');
  await waitFor(() => js($ => !$('#panel').open));
  for (const mode of ['chat', 'plan', 'agent']) {
    await fill('#mode', mode);
    await fill('#prompt', 'Review this file');
    await click('#send');
    await waitFor(() => js($ => $('#stop').hidden));
    if (mode !== 'agent') {
      assert.deepEqual(requests.at(-1).tools.map(t => t.function.name), ['list_files','read_file','search_files']);
      assert.equal(await readFile(path, 'utf8'), 'External revision');
    }
  }
  assert.equal(await readFile(path, 'utf8'), 'Agent revision');
  assert.match(await content('#thread'), /auto-approved.*edit file/);
  assert.ok(!requests.at(-1).tools.some(t => t.function.name === 'bash'));
  await click('#auto-approve');
  if (await js($ => !!$('#auto-execution'))) {
    await click('#auto-execution');
    await click('#panel-body .primary');
    await waitFor(() => js($ => !$('#panel').open));
    assert.match(await content('#auto-approve'), /Project tools on/);
    for (const [name,args,remember] of [['bash',{command:'node test.js',workdir:'src'},true],['web_search',{query:'public docs'},false]]) {
      action = [name,args,`review-${name}`];
      await fill('#prompt', `Review ${name}`);
      await click('#send');
      await waitFor(() => js($ => $('#review').open));
      assert.ok(requests.at(-1).tools.some(t => t.function.name === name));
      assert.equal(await js($ => !$('#remember-command').hidden), remember);
      assert.deepEqual(JSON.parse(await content('#preview pre')), args);
      await click('#decline');
      await waitFor(() => js($ => $('#stop').hidden));
      assert.match(await content('#thread'), /Project action declined/);
    }
  } else await click('#panel [title="Close panel"]');
  await click('#choose-model');
  await fill('#panel-body input', 'another');
  await click('#panel-body .primary');
  await waitFor(() => js($ => $('#model-title').textContent === 'another'));
  assert.match(await content('#auto-approve'), /Off/);
  assert.doesNotMatch(await content('#auto-approve'), /Project tools on/);

  // Switching chats within one project normally doesn't require discarding edits.
  await click('#new-session');
  await navigation();
  if (await js($ => $('#editor').hidden)) await click('#show-files');
  await waitFor(() => js($ => !!$('.ed-list [data-path="Notes.md"]')));
  await click('.ed-list [data-path="Notes.md"]');
  await waitFor(() => js($ => $('#editor textarea').value === 'Agent revision'));
  await fill('#editor textarea', 'Unsaved revision');
  await fill('#prompt', 'Unsent follow-up');
  const moved = join(parent, 'Moved');
  await rename(root, moved);
  await click('#history [title="Update my notes"]');
  await navigation();
  assert.match(await content('#banner'), /unsaved edits/);
  assert.equal(await js($ => $('#editor textarea').value), 'Unsaved revision');
  assert.equal(await js($ => $('#prompt').value), 'Unsent follow-up');
  await rename(moved, root);
  await click('.ed-save');
  await waitFor(() => js($ => $('.ed-actions small').textContent === 'Saved'));
  assert.equal(await readFile(path, 'utf8'), 'Unsaved revision');
});
