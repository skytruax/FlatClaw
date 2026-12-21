import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { start } from './server.mjs';
import { openDesktop } from './window.mjs';

// Exercise the actual native window, not a mocked renderer or a signed-in profile.
test('capture a synthetic Gateway tour for local review', async t => {
  assert.match(process.env.XAUTHORITY || '', /xvfb-run\./, 'Use npm run test:screenshots for a private display');
  const output = join(import.meta.dirname, '../out/screenshots');
  const { js, click, fill, waitFor, navigation, resize, openTeam } = await openDesktop(t, { scale: 2 });
  const gateway = await start(t);
  await mkdir(output, { recursive: true });
  await resize(1080, 760);
  await waitFor(() => js($ => innerWidth === 1080 && innerHeight === 760 && !$('#setup-theme').disabled));
  const idWindow = execFileSync('xdotool', ['search', '--onlyvisible', '--name', '^FlatCoworker$'], { timeout: 5000 }).toString().trim();
  assert.match(idWindow, /^\d+$/);

  async function capture(name) {
    await js(() => document.activeElement.blur());
    await waitFor(() => js(() => document.fonts.status === 'loaded' && [...document.images].every(i => i.complete)));
    assert(await js($ => !$('#key').value && !$('#address').value && !$('#remember').checked
      && $('#banner').hidden && !/flatcode_|127\.0\.0\.1/.test(document.body.innerText)));
    const file = join(output, `${name}.webp`);
    // Capture only this window, in device pixels, after the webview has painted.
    await js(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
    const png = execFileSync('import', ['-window', idWindow, 'png:-'], { timeout: 10000, maxBuffer: 16 << 20 });
    const { width, height } = await sharp(png).webp({ quality: 93 }).toFile(file);
    assert.deepEqual([width, height], [2160, 1520]);
    t.diagnostic(`${file} (${width} x ${height})`);
  }

  await capture('native-setup');
  await click('#personal-route');
  await capture('synthetic');
  await click('#gateway-route');
  assert.deepEqual(gateway.requests, []);

  const id = `crate-${'a'.repeat(32)}`;
  gateway.spaces = [{ id: 'personal', name: 'My files' }, { id, kind: 'flatcrate', name: 'Estimating' }];
  gateway.session.user.id = '1'.repeat(64);
  gateway.session.workspaceId = 'personal';
  gateway.session.config.mcp = {};
  gateway.session.config.model = 'flatclaw/review';
  gateway.session.config.provider.flatclaw.models = {
    review: { name: 'Private reviewer', tool_call: true },
    assistant: { name: 'Hosted assistant', tool_call: true },
  };
  gateway.session.modelSources = { review: 'sglang', assistant: 'synthetic' };
  const policy = structuredClone(gateway.session);
  policy.workspaceId = id;
  policy.config.mcp.slack = { type: 'remote', enabled: true, oauth: false, url: '${FLATCODE}/mcp/slack' };
  gateway.policies.set(id, policy);
  gateway.projectFiles.set(id, new Map([
    ['Bid A.csv', 'Base,186200\nSite cleanup,Excluded'],
    ['Bid B.csv', 'Base,194600\nSite cleanup,Included'],
    ['Scope notes.txt', 'Site cleanup is required.'],
  ]));
  gateway.catalogs.set('slack', [{ name: 'slack_search_public', inputSchema: {
    type: 'object', properties: { keywords: { type: 'array', items: { type: 'string' } } },
  } }]);
  gateway.complete = ({ tools }) => ({ role: 'assistant', content: null, tool_calls: [{
    id: 'lookup', type: 'function', function: { name: tools[0].function.name, arguments: '{"keywords":["cleanup"]}' },
  }] });

  await fill('#address', gateway.address);
  await fill('#key', gateway.key);
  await click('#sign-in');
  await waitFor(() => js($ => $('#space').value === 'personal' && !$('#switch').disabled));
  await navigation();
  await capture('teams');
  await openTeam('.team-shortcuts button');
  await navigation();
  await waitFor(() => js($ => !!$('#files [title="Attach Bid B.csv"]')));
  await click('#files [title="Attach Bid A.csv"]');
  await click('#files [title="Attach Bid B.csv"]');
  await fill('#prompt', 'Compare the two bids and check Slack for any updates on site cleanup.');
  await capture('flatcrates');
  await click('#choose-model');
  await waitFor(() => js(() => document.querySelectorAll('#panel[open] .model-choice').length === 2));
  await capture('models');
  assert.deepEqual(gateway.downloads, []);
  await click('.model-choice[value="review"]');
  await click('#send');
  await waitFor(() => js($ => !!$('#review[open] #preview pre')));
  await capture('approval');
  await click('#decline');
  await waitFor(() => js($ => !$('#review').open && $('#stop').hidden));
  assert.deepEqual(gateway.calls, []);
  assert.deepEqual(gateway.downloads, ['Bid A.csv', 'Bid B.csv']);
});
