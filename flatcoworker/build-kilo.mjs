import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { devNull } from 'node:os';
import { resolve } from 'node:path';

// Treat the FlatCode checkout as an object cache, never as build input. In
// particular, don't resolve dependencies or run scripts from that worktree.
export async function buildKilo(target, checkout = '../flatcode/.work/upstream-790') {
  const { repository, version, tag, commit } = JSON.parse(await readFile('../flatcode/upstream.json', 'utf8'));
  if (repository !== 'Kilo-Org/kilocode' || version !== '7.9.0' || tag !== `v${version}` ||
      commit !== 'd472b22d96acf6fd51994ada3ed94f80d788eb48') {
    throw new Error('The FlatCode pin changed. Review the desktop Kilo integration and license before upgrading.');
  }
  await mkdir('out', { recursive: true });
  const { PATH, SystemRoot, TEMP, TMP } = process.env;
  const env = { PATH, SystemRoot, TEMP, TMP, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: devNull,
    GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0' };
  const repo = existsSync(`${checkout}/.git`) ? checkout : `out/kilo-${commit}.git`;
  const url = `https://github.com/${repository}`;
  if (!existsSync(repo)) {
    execFileSync('git', ['clone', '--bare', '--depth=1', '--single-branch', '--branch', tag, `${url}.git`, repo], { env });
  }
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'core.autocrlf=false', ...args], { env, maxBuffer: 8 << 20 });
  if (git('rev-parse', 'HEAD^{commit}').toString().trim() !== commit) {
    throw new Error(`Expected Kilo ${version} at ${commit}. Refusing to use ${repo}.`);
  }

  const dir = await mkdtemp('out/kilo-src-');
  try {
    const input = git('archive', '--format=tar', commit, '--', 'LICENSE', 'packages/llm/src',
      'packages/schema/src/llm.ts', 'packages/schema/src/schema.ts');
    execFileSync('tar', ['-xf', '-', '-C', dir], { input, env });
    const { metafile } = await build({
      entryPoints: ['main/kilo.mjs'], outfile: `${target}/kilo.cjs`, bundle: true, minify: true,
      platform: 'node', target: 'node22', format: 'cjs', metafile: true,
      alias: {
        '@opencode-ai/llm': resolve(dir, 'packages/llm/src'),
        '@opencode-ai/schema/llm': resolve(dir, 'packages/schema/src/llm.ts'),
      },
    });
    const [output] = Object.values(metafile.outputs);
    // Fail closed on new runtime dependencies, including native modules and process APIs.
    if (output.imports.some(i => i.path !== 'node:buffer')) throw new Error('Unexpected external import in Kilo bundle.');
    const licenses = new Set();
    for (const file of Object.keys(output.inputs)) {
      if (file === 'main/kilo.mjs' || file.startsWith(`${dir}/packages/`)) continue;
      const name = /^node_modules\/(effect|fast-check|pure-rand)\//.exec(file)?.[1];
      if (!name) throw new Error(`Unexpected Kilo dependency: ${file}`);
      licenses.add(`${name}/LICENSE`);
    }
    console.log(`Kilo ${version} ${commit}: ${output.bytes} bytes`);
    const license = await readFile(`${dir}/LICENSE`, 'utf8');
    return { licenses, notice: `Kilo ${version} (packages/llm and packages/schema)\n${url}/tree/${commit}\n${license}` };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
