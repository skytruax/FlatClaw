// Local evaluation of Kilo Desktop, under its own LICENSE.md. Never a release target.
// The desktop host owns the evaluation identity. Kilo owns the entire workspace.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { makeIco, packageTool } from './windows.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
const cache = join(project, 'dist');
const tag = 'v1.0.2';
const revision = '4aba46bffdeaee1a7391bfb3106409823e767ec0';
const root = join(cache, `kilo-desktop-${tag}`);
const windows = process.platform === 'win32';
// Keep Forge staging and pnpm deploy on the same filesystem (atomic rename).
const env = { ...process.env, PATH: cache + delimiter + process.env.PATH, TMPDIR: cache, CI: 'true', RELEASE_TRACK: 'preview', FLATCOWORKER_EVAL: '1' };
for (const name of Object.keys(env)) {
  if (windows && name === 'KILO_VC_REDIST_DIR') continue;
  if (/^(UPDATE_|RELEASE_VERSION|SENTRY_|AWS_|APPLE_|AZURE_|CSC_|VITE_|KILO_|ELECTRON_)/i.test(name)) delete env[name];
}
if (windows) {
  // Windows may pass both Path and PATH. Keep the pinned shim first.
  for (const key of Object.keys(env)) if (key !== 'PATH' && key.toUpperCase() === 'PATH') delete env[key];
  env.WINDOWS_PACKAGING_TEMP = join(cache, 'tmp');
}
// Same prebuilt N-API dependencies as the upstream Linux desktop smoke build.
if (process.platform === 'linux') env.ELECTRON_SKIP_NATIVE_REBUILD = 'true';
const run = (file, args, cwd = root) => execFileSync(file, args, { cwd, env, stdio: 'inherit' });
const tool = (name, args, options = {}) => {
  const command = packageTool(name, args, windows);
  return execFileSync(command.file, command.args, { cwd: root, env, stdio: 'inherit', ...options });
};
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
mkdirSync(cache, { recursive: true });
if (!existsSync(root)) run('git', ['clone', '--depth', '1', '--branch', tag, '--single-branch', 'https://github.com/Kilo-Org/kilo-desktop.git', root], cache);
if (git('rev-parse', 'HEAD').trim() !== revision) throw new Error('Unexpected Kilo Desktop revision');
const changed = git('status', '--porcelain', '--untracked-files=all', '--', 'plugins', 'packages', 'apps/web/src', 'apps/desktop/src/main/kernel');
if (changed) throw new Error(`Expected the original Kilo workspace. Inspect these changes before building:\n${changed}`);
console.log(`Kilo Desktop ${tag} / ${revision}, evaluation only. See ${join(root, 'LICENSE.md')}`);
if (!existsSync(join(cache, windows ? 'pnpm.cmd' : 'pnpm'))) {
  tool('corepack', ['enable', '--install-directory', '.', 'pnpm'], { cwd: cache });
}
if (!existsSync(join(root, '.kilo/worktree-setup/done')) || !existsSync(join(root, 'node_modules'))) {
  if (existsSync(join(root, '.kilo/worktree-setup/running'))) throw new Error('Upstream worktree installation is still active');
  run(process.execPath, ['scripts/setup-worktree.mjs']);
}

// Forge reads the flag at build time. Vite embeds it in the packaged shell so
// opening the binary directly cannot migrate or take over an installed profile.
const identity = 'export function getAppIdentity(environment: AppEnvironment): AppIdentity {';
const edits = new Map([
  ['apps/desktop/config/app-identity.ts', [
    [identity, `${identity}
      if (environment === "preview" && process.env.FLATCOWORKER_EVAL === "1") {
        return {
          environment,
          appBundleId: "org.flatclaw.coworker.eval",
          productName: "FlatCoworker Eval",
          userDataName: "FlatCoworker Eval",
          executableName: "flatcoworker-eval",
          setupExecutableName: "FlatCoworker-Eval-Setup.exe",
          squirrelName: "FlatCoworkerEval",
          windowsAppUserModelId: "com.squirrel.FlatCoworkerEval.flatcoworker-eval",
        };
      }`],
  ]],
  ['apps/desktop/vite.main.config.ts', [
    ['RELEASE_TRACK: JSON.stringify(track),', 'RELEASE_TRACK: JSON.stringify(track),\n"process.env.FLATCOWORKER_EVAL": JSON.stringify(process.env.FLATCOWORKER_EVAL ?? ""),'],
  ]],
  // The evaluation must never migrate an existing profile or claim Kilo's OS links.
  ['apps/desktop/src/main/platform/ElectronApp.ts', [
    ['migrateAppProfile(appData, environment, identity.userDataName);', 'if (identity.appBundleId !== "org.flatclaw.coworker.eval") migrateAppProfile(appData, environment, identity.userDataName);'],
    ['if (defaultApp) {', 'if (process.env.FLATCOWORKER_EVAL === "1" && this.electronApp.isPackaged && RELEASE_TRACK === "preview") return false;\nif (defaultApp) {'],
  ]],
  ['apps/desktop/forge.config.ts', [
    ['protocols: [{ name: identity.productName, schemes: ["kilo-desktop"] }],', 'protocols: identity.appBundleId === "org.flatclaw.coworker.eval" ? [] : [{ name: identity.productName, schemes: ["kilo-desktop"] }],'],
  ]],
  // Only the main window of the personal evaluation profile starts at the
  // shell's own settings route. Its native onboarding still covers the frame.
  ['apps/desktop/src/main/platform/ElectronWindow.ts', [
    ['if (this.#mainWindow === window) this.#mainWindow = undefined;\n\t\t});\n\t\tvoid window.loadURL(getDesktopUrl(input.isDevelopment));',
      `if (this.#mainWindow === window) this.#mainWindow = undefined;
      });
      const providers = process.env.FLATCOWORKER_EVAL === "1" && !process.env.KILO_CONFIG && app.commandLine.hasSwitch("user-data-dir");
      void window.loadURL(getDesktopUrl(input.isDevelopment) + (providers ? "settings/ai-providers" : ""));`],
  ]],
  ['apps/web/vite.config.ts', [
    ['import path from "node:path";', 'import path from "node:path";\nimport { evaluationBrand } from "../../../../kilo-eval/brand.mjs";'],
    ['react({ compiler: true }),', 'evaluationBrand(root),\nreact({ compiler: true }),'],
  ]],
  ['apps/web/index.html', [
    ['<title>Kilo</title>', '<title>FlatCoworker Eval</title>\n\t\t<link rel="stylesheet" href="/evaluation-brand.css" />'],
  ]],
]);

// Check the entire overlay before writing any file. A changed anchor or an
// unexpected source edit must not silently turn into a partial customization.
const outputs = new Map();
for (const [file, replacements] of edits) {
  const original = git('show', `${revision}:${file}`);
  let result = original;
  for (const [before, after] of replacements) {
    if (result.split(before).length !== 2) throw new Error(`Kilo overlay no longer matches ${file}`);
    result = result.replace(before, after);
  }
  const target = join(root, file);
  const current = readFileSync(target, 'utf8').replaceAll('\r\n', '\n');
  if (/\.tsx?$/.test(file)) {
    result = tool('pnpm', ['exec', 'oxfmt', '--stdin-filepath', file], {
      stdio: 'pipe', input: result, encoding: 'utf8',
    }).replaceAll('\r\n', '\n');
  }
  const previousTitle = file === 'apps/web/index.html' && current === result.replace('FlatCoworker Eval</title>', 'FlatCoworker Eval | Kilo Desktop</title>');
  if (current !== original && current !== result && !previousTitle) throw new Error(`Unexpected local changes in ${file}`);
  outputs.set(target, result);
}
const branding = resolve(project, '../web/public/branding');
const webAssets = join(root, 'apps/web/public');
mkdirSync(webAssets, { recursive: true });
for (const [target, result] of outputs) writeFileSync(target, result);
copyFileSync(join(branding, 'wordmark-white.svg'), join(webAssets, 'evaluation-brand.svg'));
copyFileSync(join(branding, 'mark.svg'), join(webAssets, 'evaluation-mark.svg'));
copyFileSync(join(branding, '../partners/kirk-tech-solutions-white.svg'), join(webAssets, 'evaluation-partner.svg'));
for (const asset of ['evaluation-brand.css', 'evaluation-flatclaw-navy.svg', 'evaluation-flatcoworker.svg', 'evaluation-traces.svg']) {
  copyFileSync(join(project, 'kilo-eval', asset), join(webAssets, asset));
}
const mark = readFileSync(join(branding, 'mark.svg'), 'utf8').replace('currentColor', '#fff');
const logo = await sharp(Buffer.from(mark)).resize(796, 796).png().toBuffer();
const background = '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" rx="220" fill="#22314a"/></svg>';
const icon = await sharp(Buffer.from(background)).composite([{ input: logo }]).png().toBuffer();
writeFileSync(join(root, 'apps/desktop/assets/icon.png'), icon);
if (windows) writeFileSync(join(root, 'apps/desktop/assets/icon.ico'), await makeIco(icon));
tool('pnpm', ['run', 'package']);
const out = join(root, 'apps/desktop/out', `FlatCoworker Eval-${process.platform}-${process.arch}`);
copyFileSync(join(root, 'LICENSE.md'), join(out, 'KILO-DESKTOP-LICENSE.md'));
copyFileSync(resolve(project, '../branding/NOTICE.md'), join(out, 'FLATCLAW-NOTICE.md'));
