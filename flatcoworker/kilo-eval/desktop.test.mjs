import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { watch } from 'node:fs';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { newKey, start } from '../test/server.mjs';
import { bundle, connectPortal, executable, profile, root } from './launch.mjs';
import { makeIco, packageTool } from './windows.mjs';
import sharp from 'sharp';

const run = promisify(execFile);
const resources = process.platform === 'darwin' ? join(bundle, 'FlatCoworker Eval.app/Contents/Resources') : join(bundle, 'resources');

test('the evaluation uses upstream Kilo plugins, workspace, and renderer code unchanged', async () => {
  const { stdout } = await run('git', [
    'diff', '--name-only', 'HEAD', '--', 'plugins', 'packages', 'apps/web/src', 'apps/desktop/src/main/kernel',
  ], { cwd: root });
  assert.equal(stdout.trim(), '', 'Keep evaluation branding outside the Kilo workspace and plugins');
});

test('the evaluation stages separate primary and partner artwork', async () => {
  const assets = join(root, 'apps/web/public');
  const publicDir = new URL('../../web/public/', import.meta.url);
  for (const [target, source] of [['evaluation-brand.svg', 'branding/wordmark-white.svg'],
    ['evaluation-partner.svg', 'partners/kirk-tech-solutions-white.svg']]) {
    assert.deepEqual(await readFile(join(assets, target)), await readFile(new URL(source, publicDir)));
  }
});

test('the built workspace brands both welcome screens but keeps native terms and providers', async () => {
  const web = join(root, 'apps/web/dist');
  const assets = join(web, 'assets');
  const scripts = (await readdir(assets)).filter(file => file.endsWith('.js'));
  const code = (await Promise.all(scripts.map(file => readFile(join(assets, file), 'utf8')))).join('\n');
  assert((await readFile(join(web, 'index.html'), 'utf8')).includes('<title>FlatCoworker Eval</title>'));
  for (const marker of ['Welcome to FlatCoworker', 'flatclaw-welcome', 'flatclaw-home',
    'onboarding-accept-terms', 'onboarding-terms-link', 'onboarding-get-started',
    'ai-providers-settings', 'kilo-account-login', 'Kilo Gateway',
    'kilo-model-selector-content', 'kilo-model-selector-rail-favorites']) {
    assert(code.includes(marker), `Missing ${marker}`);
  }
  for (const promo of ['Welcome to Kilo', '500+ models', 'One gateway to every model and provider']) {
    assert(!code.includes(promo), `Unexpected marketing copy: ${promo}`);
  }
});

async function sandbox(t) {
  const home = await mkdtemp(join(tmpdir(), 'flatcoworker-test-'));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 3 }));
  const { args, env } = await profile(home);
  env.KILO_DISABLE_MODELS_FETCH = 'true';
  env.KILO_DISABLE_LSP_DOWNLOAD = 'true';
  env.ANACONDA_SKIP_KEYRING = '1';
  return { home, args, env };
}

async function cli() {
  const dir = join(resources, 'kilo');
  const targets = await readdir(dir, { withFileTypes: true });
  const target = targets.find(item => item.isDirectory() && item.name.startsWith(`${process.platform === 'win32' ? 'windows' : process.platform}-${process.arch}`));
  assert(target, 'Build the native Kilo evaluation package with npm run kilo:build first.');
  return join(dir, target.name, 'bin', process.platform === 'win32' ? 'kilo.exe' : 'kilo');
}

test('profile isolates desktop, Kilo data and provider settings without inheriting credentials', async t => {
  const { home } = await sandbox(t);
  const { env, args } = await profile(home, {
    HOME: '/other', XDG_DATA_HOME: '/other/data', KILO_CONFIG: '/other/config',
    Path: 'C:\\Windows\\System32', ComSpec: 'C:\\Windows\\System32\\cmd.exe', USERPROFILE: '/other',
    SYNTHETIC_API_KEY: 'not-a-real-key', KILO_API_KEY: 'not-a-real-key',
  });
  assert.equal(env.HOME, home);
  assert.equal(env.USERPROFILE, home);
  assert.equal(env.Path, 'C:\\Windows\\System32');
  assert.equal(env.ComSpec, 'C:\\Windows\\System32\\cmd.exe');
  assert.equal(env.XDG_CONFIG_HOME, join(home, 'config'));
  assert.equal(env.XDG_DATA_HOME, join(home, 'data'));
  assert.deepEqual(args, [`--user-data-dir=${join(home, 'desktop')}`]);
  assert.equal(env.SYNTHETIC_API_KEY, undefined);
  assert.equal(env.KILO_API_KEY, undefined);
  assert.equal(env.KILO_CONFIG, undefined);
});

test('Windows package shims accept fixed pnpm commands and no shell expressions', () => {
  const args = ['exec', 'oxfmt', '--stdin-filepath', 'apps/desktop/config/app-identity.ts'];
  assert.deepEqual(packageTool('pnpm', args, false), { file: 'pnpm', args });
  assert.deepEqual(packageTool('pnpm', args, true), { file: 'cmd.exe', args: ['/d', '/c', 'pnpm.cmd', ...args] });
  assert.throws(() => packageTool('pnpm', ['run', 'package&other'], true));
});

test('Windows icon includes all seven PNG frames from the evaluation logo', async () => {
  const icon = await makeIco(await readFile(join(root, 'apps/desktop/assets/icon.png')));
  assert.equal(icon.readUInt16LE(2), 1);
  assert.equal(icon.readUInt16LE(4), 7);
  for (const [i, size] of [16, 24, 32, 48, 64, 128, 256].entries()) {
    const entry = 6 + 16 * i;
    assert.equal(icon[entry] || 256, size);
    const offset = icon.readUInt32LE(entry + 12);
    const png = icon.subarray(offset, offset + icon.readUInt32LE(entry + 8));
    const metadata = await sharp(png).metadata();
    assert.deepEqual([metadata.format, metadata.width, metadata.height], ['png', size, size]);
  }
  if (process.platform === 'win32') assert.deepEqual(await readFile(join(resources, 'icon.ico')), icon);
});

test('packaged CLI is the native Kilo agent and contains a Synthetic model catalog', async t => {
  const { home, env } = await sandbox(t);
  const agent = await cli();
  const opts = { cwd: home, env, timeout: 30000 };
  assert.equal((await run(agent, ['--version'], opts)).stdout.trim(), '7.8.40');
  assert.deepEqual(await readFile(join(root, 'LICENSE.md')), await readFile(join(bundle, 'KILO-DESKTOP-LICENSE.md')));
  const { stdout } = await run(agent, ['models', 'synthetic'], {
    ...opts, env: { ...env, SYNTHETIC_API_KEY: 'offline-catalog-test-only' },
  });
  assert.match(stdout, /^synthetic\/.+/m);
});

test('the bundled agent lists only models assigned by the Gateway', async t => {
  const { home, env } = await sandbox(t);
  const fixture = await start(t);
  const gateway = await connectPortal(home, fixture.address, fixture.key);
  t.after(gateway.close);
  const { stdout } = await run(await cli(), ['models'], {
    env: { ...env, ...gateway.env }, cwd: home, timeout: 30000,
  });
  assert.deepEqual(stdout.trim().split(/\r?\n/).sort(), ['flatclaw/company', 'flatclaw/images']);
});

test('only assigned remote tools are projected, the relay closes access on revocation', async t => {
  const { home } = await sandbox(t);
  const fixture = await start(t);
  const gateway = await connectPortal(home, fixture.address, fixture.key);
  t.after(gateway.close);
  const text = await readFile(gateway.env.KILO_CONFIG, 'utf8');
  assert(!text.includes(fixture.key));
  assert(!JSON.stringify(gateway.env).includes(fixture.key));
  const config = JSON.parse(text);
  assert.deepEqual(Object.keys(config.mcp), ['office']);
  assert.deepEqual(config.enabled_providers, ['flatclaw']);
  assert.equal(config.model, 'flatclaw/company');
  const url = config.mcp.office.url;
  assert.equal(new URL(url).hostname, '127.0.0.1');
  const initialize = () => fetch(url, { method: 'POST', body: JSON.stringify({
    jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' },
  }) });
  assert.equal((await initialize()).status, 200);
  fixture.revoked = true;
  assert.equal((await initialize()).status, 401);
  fixture.revoked = false;
  assert.equal((await initialize()).status, 401);
  assert.equal(fixture.devices.size, 1);
});

test('bundled agent streams a response through the FlatClaw relay, with no real provider', async t => {
  const { home, env } = await sandbox(t);
  const key = newKey();
  let served = false;
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${key}`) return res.writeHead(401).end();
    if (req.url === '/api/flatcode/v1/session') {
      return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        config: { model: 'flatclaw/company', provider: { flatclaw: { models: { company: { name: 'Company model' } } } } },
      }));
    }
    if (req.url !== '/api/flatcode/v1/openai/chat/completions') return res.writeHead(404).end();
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    if (body.model !== 'company' || !body.stream) return res.writeHead(400).end();
    served = true;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const [delta, finish_reason] of [[{ role: 'assistant', content: 'Local fixture reply' }, null], [{}, 'stop']]) {
      res.write(`data: ${JSON.stringify({ id: 'chatcmpl-local', model: 'company', object: 'chat.completion.chunk',
        created: 1, choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
    }
    res.end('data: [DONE]\n\n');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const gateway = await connectPortal(home, `http://127.0.0.1:${server.address().port}`, key);
  t.after(gateway.close);
  const { stdout } = await run(await cli(), ['run', '--format', 'json', '--model', 'flatclaw/company', '--title', 'Evaluation', 'Hello'], {
    env: { ...env, ...gateway.env }, cwd: home, timeout: 40000,
  });
  assert(served, 'The real agent did not request the local model');
  assert(stdout.includes('Local fixture reply'), 'No streamed local reply from the Kilo agent');
});

test('sandboxed connection window handles retry, Gateway, other providers and cancellation', {
  skip: process.platform === 'linux' && !process.env.DISPLAY,
}, async t => {
  const { home, args, env } = await sandbox(t);
  const { stdout } = await run(electron, [fileURLToPath(new URL('./setup.test.cjs', import.meta.url)), ...args], {
    cwd: home, env: { ...env, FLATCOWORKER_PROVIDER_HOME: join(home, 'personal') }, timeout: 20000,
  });
  assert.match(stdout, /choices passed/);
});

test('packaged desktop activates its plugins and shows the window', {
  skip: process.platform === 'linux' && !process.env.DISPLAY ? 'Run under xvfb-run or a desktop display' : false,
}, async t => {
  const { home, args, env } = await sandbox(t);
  const marker = join(home, 'ready');
  const watcher = watch(home);
  // The create event can arrive before Electron has written the marker.
  const ready = new Promise((resolve, reject) => {
    watcher.on('error', reject);
    watcher.on('change', (_, name) => {
      if (name !== 'ready') return;
      readFile(marker, 'utf8').then(text => {
        if (text.trim() === 'ready') resolve();
      }, reject);
    });
  });
  const app = spawn(executable, args, { cwd: home, stdio: ['ignore','pipe','pipe'],
    env: { ...env, CI: 'true', KILO_RELEASE_SMOKE_READY_FILE: marker } });
  let diagnostics = '';
  for (const pipe of [app.stdout, app.stderr]) {
    pipe.on('data', chunk => { diagnostics = (diagnostics + chunk).slice(-3000); });
  }
  const exited = once(app, 'exit');
  let timeout;
  try {
    await Promise.race([ready, exited.then(([code, signal]) => assert.fail(`Desktop exited before showing a window: ${signal ?? code}\n${diagnostics}`)),
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error(`Desktop did not signal readiness\n${diagnostics}`)), 45000); })]);
    assert.equal(app.exitCode, null);
  } finally {
    clearTimeout(timeout);
    watcher.close();
    if (app.pid && app.exitCode === null && app.signalCode === null) {
      if (process.platform === 'win32') {
        // Reap just this smoke-test instance and its native child processes.
        await run('taskkill.exe', ['/PID', String(app.pid), '/T', '/F']);
      } else app.kill();
      const force = setTimeout(() => app.kill('SIGKILL'), 5000);
      await exited.finally(() => clearTimeout(force));
    }
  }
});
