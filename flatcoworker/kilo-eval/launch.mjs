// The Kilo agent and shell are upstream binaries. Only this launcher holds a
// FlatClaw device key. Personal and managed evaluation profiles never overlap.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { credentials, Gateway } from '../main/gateway.cjs';
import { startRelay } from '../../flatcode/panel/relay.js';

export const root = fileURLToPath(new URL('../dist/kilo-desktop-v1.0.2/', import.meta.url));
export const bundle = join(root, 'apps/desktop/out', `FlatCoworker Eval-${process.platform}-${process.arch}`);
export const executable = process.platform === 'darwin'
  ? join(bundle, 'FlatCoworker Eval.app/Contents/MacOS/FlatCoworker Eval')
  : join(bundle, process.platform === 'win32' ? 'flatcoworker-eval.exe' : 'flatcoworker-eval');

export async function profile(home, parent = process.env) {
  const env = { HOME: home, USERPROFILE: home, KILO_TELEMETRY_LEVEL: 'off', KILO_DISABLE_AUTOUPDATE: '1',
    KILO_DISABLE_SHARE: '1', KILO_DISABLE_SESSION_INGEST: '1', KILO_DISABLE_PRESENCE: '1',
    NO_PROXY: 'localhost,127.0.0.1,::1', XDG_CONFIG_HOME: join(home, 'config'), XDG_DATA_HOME: join(home, 'data'),
    XDG_CACHE_HOME: join(home, 'cache'), XDG_STATE_HOME: join(home, 'state'), APPDATA: join(home, 'config'),
    LOCALAPPDATA: join(home, 'data') };
  const inherited = new Set(['PATH', 'LANG', 'LC_ALL', 'DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_RUNTIME_DIR',
    'DBUS_SESSION_BUS_ADDRESS', 'XDG_CURRENT_DESKTOP', 'SYSTEMROOT', 'TEMP', 'TMP', 'TMPDIR', 'SHELL', 'USER',
    'COMSPEC', 'PATHEXT', 'WINDIR', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432', 'PROGRAMDATA',
    'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS', 'SYSTEMDRIVE']);
  for (const [key, value] of Object.entries(parent)) {
    if (value && inherited.has(key.toUpperCase())) env[key] = value;
  }
  const data = join(home, 'desktop');
  await mkdir(data, { recursive: true, mode: 0o700 });
  const prefs = join(data, 'preferences.json');
  if (!existsSync(prefs)) await writeFile(prefs, JSON.stringify({ allowDataCollection: false }), { mode: 0o600, flag: 'wx' });
  return { env, args: [`--user-data-dir=${data}`] };
}

export async function connectPortal(home, address, key) {
  const login = credentials(address, key);
  let connected = true;
  const refused = () => { connected = false; };
  const client = new Gateway(login, refused);
  let relay;
  function close() {
    refused();
    relay?.close();
    client.close();
  }
  try {
    await client.refresh();
    const { model, models, services } = client.rules;
    const headers = { authorization: `Bearer ${login.key}`, 'x-flatcode-device': login.device, 'x-flatcode-panel': '7.9.3' };
    relay = await startRelay({ login: () => connected ? { address: login.address, headers } : null }, refused);
    // Project the validated catalog, not executable configuration from a server.
    const origin = relay.url;
    const config = {
      $schema: 'https://app.kilo.ai/config.json', enabled_providers: ['flatclaw'],
      model: `flatclaw/${model}`, small_model: `flatclaw/${model}`, share: 'disabled', autoupdate: false,
      permission: { edit: 'ask', bash: 'ask', external_directory: 'ask' },
      provider: { flatclaw: { name: 'FlatClaw', npm: '@ai-sdk/openai-compatible',
        options: { baseURL: `${origin}/openai`, apiKey: 'held-by-the-panel' },
        models: Object.fromEntries(models.map(m => [m.id, { name: m.name, tool_call: m.tools, attachment: m.images }])),
      } },
      mcp: Object.fromEntries(services.map(id => [id, { type: 'remote', url: `${origin}/mcp/${id}`, oauth: false, enabled: true }])),
    };
    const file = join(home, 'gateway.json');
    await writeFile(file, JSON.stringify(config), { mode: 0o600, flag: 'wx' });
    return { env: { KILO_CONFIG: file, KILO_DISABLE_PROJECT_CONFIG: 'true' }, close };
  } catch (error) {
    close();
    throw error;
  }
}

async function promptForGateway(home) {
  if (!process.stdin.isTTY) throw new Error('Use an interactive terminal to enter your evaluation device key.');
  const silent = new Writable({ write(_chunk, _encoding, done) { done(); } });
  const input = createInterface({ input: process.stdin, output: silent, terminal: true });
  try {
    process.stdout.write('FlatClaw Gateway address: ');
    const address = await input.question('');
    process.stdout.write('Per-device token (hidden): ');
    const key = await input.question('');
    process.stdout.write('\n');
    return await connectPortal(home, address, key);
  } finally { input.close(); }
}

async function supervise(file, args, home, env) {
  const app = spawn(file, args, { cwd: home, env, stdio: 'ignore' });
  const stop = () => app.kill();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const [status, signal] = await once(app, 'exit');
    if (status && !signal) throw new Error(`Desktop exited with status ${status}.`);
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

export async function desktop(home, gateway) {
  try {
    const { args, env } = await profile(home);
    await supervise(executable, args, home, { ...env, ...gateway?.env });
  } finally {
    gateway?.close();
  }
}

async function run() {
  if (!existsSync(executable)) throw new Error('Run npm run kilo:build first.');
  const managed = process.argv[2] === '--gateway';
  if (process.argv.length > (managed ? 3 : 2)) throw new Error('Use npm run kilo:start or npm run kilo:start -- --gateway');
  console.log('FlatCoworker Eval: Kilo Desktop by Anaconda, Inc. For evaluation only, not production.');
  const home = await mkdtemp(join(tmpdir(), 'flatcoworker-eval-'));
  try {
    if (managed) {
      const gateway = await promptForGateway(home).catch(() => { throw new Error('Check your Gateway address and device token.'); });
      await desktop(home, gateway);
    } else {
      const { default: electron } = await import('electron');
      const { args, env } = await profile(join(home, 'setup'));
      env.FLATCOWORKER_PROVIDER_HOME = join(homedir(), '.flatcoworker-eval');
      await supervise(electron, [fileURLToPath(new URL('./setup.cjs', import.meta.url)), ...args], home, env);
    }
  } finally {
    await rm(home, { recursive: true, force: true, maxRetries: 3 });
  }
}

if (import.meta.main) await run();
