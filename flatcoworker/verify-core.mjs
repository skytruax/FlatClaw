import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

// This gate runs even on a Cargo cache hit. It detects stale artifacts, not signatures.
export function checkCore(pin, manifest, engine, version, binary) {
  if (pin.repository !== 'Kilo-Org/kilocode' || !/^\d+\.\d+\.\d+$/.test(pin.version) ||
      pin.tag !== `v${pin.version}` || !/^[0-9a-f]{40}$/.test(pin.commit) ||
      ['repository', 'version', 'tag', 'commit'].some(field => pin[field] !== manifest[field])) {
    throw new Error('The desktop core does not match flatcode/upstream.json. Rebuild the UI.');
  }
  const digest = createHash('sha256').update(engine).digest('hex');
  if (manifest.sha256 !== digest) throw new Error('The generated core has changed. Rebuild the UI.');
  const expected = `FlatCoworker/${version}/KiloCode/${pin.version}/${pin.commit}/${digest}`;
  if (!binary.includes(expected)) throw new Error('Stale or incorrect native executable. Rebuild FlatCoworker.');
  return expected;
}

export async function verifyCore(executable) {
  const root = import.meta.dirname;
  const load = file => readFile(join(root, file), 'utf8').then(JSON.parse);
  const [pin, manifest, engine, pkg, binary] = await Promise.all([
    load('../flatcode/upstream.json'), load('out/native/core.json'), readFile(join(root, 'out/native/engine.js')),
    load('package.json'), readFile(executable),
  ]);
  return checkCore(pin, manifest, engine, pkg.version, binary);
}

if (import.meta.main) {
  const target = process.env.CARGO_TARGET_DIR || join(import.meta.dirname, 'src-tauri/target');
  const profile = process.env.TAURI_ENV_DEBUG === 'true' ? 'debug' : 'release';
  const name = process.platform === 'win32' ? 'flatcoworker.exe' : 'flatcoworker';
  const path = process.argv[2] || join(target, profile, name);
  console.log('Verified', await verifyCore(resolve(path)));
}
