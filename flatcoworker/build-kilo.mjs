import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { checkRuntime } from './verify-core.mjs';

// Treat the FlatCode checkout as an object cache, never as build input. In
// particular, don't resolve dependencies or run scripts from that worktree.
export async function buildKilo(target) {
  const { repository, version, tag, commit } = JSON.parse(await readFile('../flatcode/upstream.json', 'utf8'));
  if (repository !== 'Kilo-Org/kilocode' || !/^\d+\.\d+\.\d+$/.test(version) || tag !== `v${version}` || !/^[a-f0-9]{40}$/.test(commit)) {
    throw new Error('Invalid FlatCode source pin.');
  }
  const checkout = `../flatcode/.work/upstream-${version.replaceAll('.', '')}`;
  await mkdir(dirname(target), { recursive: true });
  await mkdir('../flatcode/.work', { recursive: true });
  const dir = await mkdtemp(join(dirname(target), 'kilo-src-'));
  try {
    return await buildPinned(target, dir, checkout, { repository, version, tag, commit });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function buildPinned(target, dir, checkout, { repository, version, tag, commit }) {
  // Git for Windows rejects Node's device path for the null file.
  const config = resolve(dir, 'empty.gitconfig');
  await writeFile(config, '', { flag: 'wx' });
  const { PATH, SystemRoot, TEMP, TMP } = process.env;
  const env = { PATH, SystemRoot, TEMP, TMP, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: config,
    GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0' };
  const repo = existsSync(`${checkout}/.git`) ? checkout : `../flatcode/.work/engine-${commit}.git`;
  const url = `https://github.com/${repository}`;
  if (!existsSync(repo)) {
    execFileSync('git', ['clone', '--bare', '--depth=1', '--single-branch', '--branch', tag, `${url}.git`, repo], { env });
  }
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'core.autocrlf=false', ...args], { env, maxBuffer: 8 << 20 });
  if (git('rev-parse', 'HEAD^{commit}').toString().trim() !== commit) {
    throw new Error(`Expected Kilo ${version} at ${commit}. Refusing to use ${repo}.`);
  }

  const mit = 'c5762eb3ad5a0e1788ef155772fe3c240ab23e42';
  if (git('rev-parse', `${commit}:LICENSE`).toString().trim() !== mit ||
      git('rev-parse', `${commit}:packages/kilo-vscode/LICENSE`).toString().trim() !== mit ||
      git('ls-tree', '-r', '--name-only', commit, '--', 'packages/llm', 'packages/schema').toString().split('\n').some(p => /\/(license|copying|notice)(\.|$)/i.test(p))) {
    throw new Error('Kilo Code license changed. Review the new notices before building.');
  }
  {
    const input = git('archive', '--format=tar', commit, '--', 'LICENSE', 'packages/llm/src',
      'packages/schema/src/llm.ts', 'packages/schema/src/schema.ts');
    execFileSync('tar', ['-xf', '-', '-C', dir], { input, env });
    const { metafile } = await build({
      entryPoints: ['main/kilo.mjs'], outfile: `${target}/engine.js`, bundle: true, minify: true,
      platform: 'browser', target: ['safari16','chrome105'], format: 'esm', metafile: true,
      nodePaths: [resolve('node_modules')],
      define: { ENGINE_VERSION: JSON.stringify(version) },
      alias: {
        'node:buffer': 'buffer/',
        '@opencode-ai/llm': resolve(dir, 'packages/llm/src'),
        '@opencode-ai/schema/llm': resolve(dir, 'packages/schema/src/llm.ts'),
      },
    });
    const [output] = Object.values(metafile.outputs);
    // Fail closed on new runtime dependencies, including native modules and process APIs.
    if (output.imports.length) throw new Error('Unexpected external import in Kilo bundle.');
    const licenses = new Set();
    const prefix = `${relative(process.cwd(), dir).replaceAll('\\', '/')}/packages/`;
    const runtime = [];
    for (const [file, { bytesInOutput }] of Object.entries(output.inputs)) {
      if (file === 'main/kilo.mjs') continue;
      if (file.startsWith(prefix)) {
        if (bytesInOutput) runtime.push(file.slice(prefix.length));
        continue;
      }
      const name = /^node_modules\/(effect|fast-check|pure-rand|buffer|ieee754|base64-js)\//.exec(file)?.[1];
      if (!name) throw new Error(`Unexpected Kilo dependency: ${file}`);
      licenses.add(`${name}/LICENSE`);
    }
    checkRuntime(runtime);
    console.log(`Kilo ${version} ${commit}: ${output.bytes} bytes`);
    const license = await readFile(`${dir}/LICENSE`, 'utf8');
    const sha256 = createHash('sha256').update(await readFile(`${target}/engine.js`)).digest('hex');
    const helpers = new Map();
    for (const name of ['typeahead', 'ime-enter']) {
      helpers.set(name, git('show', `${commit}:packages/kilo-vscode/webview-ui/src/utils/${name}.ts`));
    }
    // The macOS launcher of project commands starts from Kilo's own Seatbelt rules
    // and adds what a command may read and write. Only the rule text is taken.
    const policy = /^export const base = `([^`\\]+)`\n$/.exec(
      git('show', `${commit}:packages/kilo-sandbox/src/seatbelt-base.ts`).toString());
    if (!policy || policy[1].includes('${') || !policy[1].startsWith('(version 1)\n\n(deny default)\n')) {
      throw new Error('Kilo Code Seatbelt rules changed shape. Review them before building.');
    }
    const sources = 'packages/llm, packages/schema, packages/kilo-vscode webview helpers and the packages/kilo-sandbox Seatbelt base rules';
    return { licenses, helpers, seatbelt: policy[1], manifest: { repository, version, tag, commit, sha256, runtime: runtime.sort() },
      notice: `Kilo Code ${version} (${sources})\n${url}/tree/${commit}\n${license}` };
  }
}
