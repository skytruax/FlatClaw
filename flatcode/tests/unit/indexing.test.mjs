import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const checker = fileURLToPath(new URL("../../build/check-package.py", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "flatcode-indexing-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const fallback = 'x={provider:"ollama",...g,...c.indexing};';
const guard = 'if(x.provider==="kilo")return disabled("Choose a new embedding provider in Settings > Indexing.")';
function fixture(name, code, target = "linux-x64", encoding = "utf16le") {
  const path = join(dir, `${name}.vsix`);
  execFileSync("python3", ["-I", "-c", `import sys, zipfile
path, target, panel = sys.argv[1:]
with zipfile.ZipFile(path, "x") as z:
    z.writestr("extension.vsixmanifest", f'<Identity TargetPlatform="{target}"/>')
    z.writestr("extension/dist/webview.js", panel)
    z.writestr("extension/bin/kilo" + (".exe" if target.startswith("win32") else ""), sys.stdin.buffer.read())`,
    path, target, fallback + guard], { input: Buffer.from(`Sign in to Kilo to use codebase indexing. ${code}`, encoding) });
  return path;
}
const check = (...files) => spawnSync("python3", ["-I", checker, "--indexing-only", ...files], { encoding: "utf8" });

const memory = '"flatcode-location.json" `${n} more files are over the limit of ${m} files`';

test("cached engines can contain unused sign-in text alongside the local indexing changes", () => {
  const current = fallback + guard + memory;
  const result = check(fixture("current", current), fixture("windows", current, "win32-x64", "utf8"));
  assert.equal(result.status, 0, result.stderr);
});

test("a current panel cannot hide stale or partial indexing code in a batch of cached engines", () => {
  const current = fixture("first", fallback + guard + memory);
  for (const [name, code] of [["stale", "ollama"], ["no-guard", fallback], ["no-default", guard]]) {
    const result = check(current, fixture(name, code));
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes(`${name}.vsix: the engine lacks FlatCode's local indexing changes`), result.stderr);
    assert.match(result.stderr, /build\/from-source\.sh linux-x64/);
  }
});

test("a cached engine must also support the project memory location picker and name the notes it leaves out", () => {
  for (const [name, code] of [["no-memory", fallback + guard], ["first-picker", fallback + guard + '"flatcode-location.json"']]) {
    const result = check(fixture(name, code));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /lacks selectable project memory/);
  }
});
