import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

// Check emitted code, not just imports: a schema-only adapter can have the
// same pin and a valid digest without carrying the native client pipeline.
export function checkRuntime(runtime) {
  for (const file of ['llm', 'route/client', 'protocols/openai-chat', 'protocols/utils/tool-stream', 'schema/events', 'tool-runtime']) {
    if (!Array.isArray(runtime) || !runtime.includes(`llm/src/${file}.ts`)) {
      throw new Error(`Missing Kilo runtime module: ${file}. Rebuild the UI.`);
    }
  }
}

// This gate runs even on a Cargo cache hit. It detects stale artifacts, not signatures.
export function checkCore(pin, manifest, engine, version, binary, ui) {
  if (pin.repository !== 'Kilo-Org/kilocode' || !/^\d+\.\d+\.\d+$/.test(pin.version) ||
      pin.tag !== `v${pin.version}` || !/^[0-9a-f]{40}$/.test(pin.commit) ||
      ['repository', 'version', 'tag', 'commit'].some(field => pin[field] !== manifest[field])) {
    throw new Error('The desktop core does not match flatcode/upstream.json. Rebuild the UI.');
  }
  const digest = createHash('sha256').update(engine).digest('hex');
  if (manifest.sha256 !== digest) throw new Error('The generated core has changed. Rebuild the UI.');
  checkRuntime(manifest.runtime);
  const uiDigest = createHash('sha256').update(ui).digest('hex');
  if (manifest.uiSha256 !== uiDigest) throw new Error('The desktop UI has changed. Rebuild the UI.');
  const expected = `FlatCoworker/${version}/KiloCode/${pin.version}/${pin.commit}/${digest}/UI/${uiDigest}`;
  if (!binary.includes(expected)) throw new Error('Stale or incorrect native executable. Rebuild FlatCoworker.');
  return expected;
}

export async function verifyCore(executable) {
  const root = import.meta.dirname;
  const load = file => readFile(join(root, file), 'utf8').then(JSON.parse);
  const [pin, manifest, engine, pkg, binary, ui] = await Promise.all([
    load('../flatcode/upstream.json'), load('out/native/core.json'), readFile(join(root, 'out/native/engine.js')),
    load('package.json'), readFile(executable), readFile(join(root, 'out/native/ui.js')),
  ]);
  return checkCore(pin, manifest, engine, pkg.version, binary, ui);
}

export function builtExecutable(env) {
  const target = env.CARGO_TARGET_DIR || join(import.meta.dirname, 'src-tauri/target');
  const profile = env.TAURI_ENV_DEBUG === 'true' ? 'debug' : 'release';
  // TAURI_ENV_TARGET_TRIPLE is also populated on host builds with no subdirectory.
  // Only a deliberately selected target should change the path. Never fall back
  // to an old host binary if that target is missing.
  const triple = env.CARGO_BUILD_TARGET || '';
  const windows = triple ? triple.includes('-windows-') : process.platform === 'win32';
  return join(target, triple, profile, windows ? 'flatcoworker.exe' : 'flatcoworker');
}

if (import.meta.main) {
  const path = process.argv[2] || builtExecutable(process.env);
  console.log('Verified', await verifyCore(resolve(path)));
}
