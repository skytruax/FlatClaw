// Bind website links to the collected native signatures, not a local ZIP or
// an unverified checksum from the release page. Does not upload anything.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pkg from "../../flatcoworker/package.json" with { type: "json" };

const publicRepo = "skytruax/FlatClaw";
const workflow = ".github/workflows/flatcoworker.yml";
const gh = (...args) => execFileSync("gh", args, { encoding: "utf8" });

export function verifyRun(run, repo, branch, jobs) {
  assert.equal(run.path, workflow);
  assert.equal(run.event, "workflow_dispatch");
  assert.equal(run.conclusion, "success");
  assert.equal(run.head_repository.full_name, repo);
  assert.equal(run.head_branch, branch);
  assert.match(run.head_sha, /^[0-9a-f]{40}$/);
  assert.equal(run.display_title, `FlatCoworker signed at ${run.head_sha}`);
  for (const job of ["gate", "collect", "macos (macos-15, arm64)", "macos (macos-15-intel, x64)",
    "windows (windows-2025, x64)", "windows (windows-11-arm, arm64)"]) {
    assert.ok(jobs.some(j => j.name === job && j.conclusion === "success"), `Missing successful native release job: ${job}`);
  }
}

export function verifyRelease(version, release, checksums) {
  assert.match(version, /^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$/);
  assert.equal(release.tag_name, `flatcoworker-v${version}`);
  assert.ok(release.published_at && !release.draft, "Release must be public");
  const hashes = checksums.trimEnd().split("\n");
  const targets = ["windows-x64.exe", "windows-arm64.exe", "macos-arm64.dmg", "macos-x64.dmg"];
  assert.equal(hashes.length, targets.length);
  function asset(file) {
    const found = release.assets.find(a => a.name === file);
    assert.ok(found?.state === "uploaded" && found.size > 0, `Missing ${file}`);
    assert.equal(found.browser_download_url, `https://github.com/${publicRepo}/releases/download/${release.tag_name}/${file}`);
    return found;
  }
  assert.equal(asset("SHA256SUMS").digest, `sha256:${createHash("sha256").update(checksums).digest("hex")}`);
  const files = targets.map(target => {
    const file = `FlatCoworker-${version}-${target}`;
    const { digest, size } = asset(file);
    assert.match(digest, /^sha256:[a-f0-9]{64}$/);
    const sha256 = digest.slice(7);
    assert.ok(hashes.includes(`${sha256}  ${file}`), `Public installer differs from signed artifact: ${file}`);
    return { file, bytes: size, sha256 };
  });
  return { version, files };
}

if (import.meta.main) {
  const [repo, id] = process.argv.slice(2);
  assert.ok(/^[\w.-]+\/[\w.-]+$/.test(repo) && /^\d+$/.test(id), "Expected signing OWNER/REPO and numeric RUN_ID");
  const api = `repos/${repo}`;
  const run = JSON.parse(gh("api", `${api}/actions/runs/${id}`));
  const { jobs } = JSON.parse(gh("api", `${api}/actions/runs/${id}/attempts/${run.run_attempt}/jobs`));
  verifyRun(run, repo, gh("api", api, "--jq", ".default_branch").trim(), jobs);
  for (const path of [workflow, ...["build.mjs", "macos.sh", "entitlements.plist", "windows.ps1"].map(name => `flatcoworker/signing/${name}`)]) {
    const source = gh("api", `${api}/contents/${path}?ref=${run.head_sha}`, "-H", "Accept: application/vnd.github.raw+json");
    if (source !== await readFile(new URL(`../../${path}`, import.meta.url), "utf8")) throw new Error(`Review the signing revision: ${path}`);
  }
  const dir = await mkdtemp(join(tmpdir(), "flatcoworker-release-"));
  try {
    const { version } = pkg;
    gh("run", "download", id, "--repo", repo, "--name", `FlatCoworker-${version}-hashes-${run.run_attempt}`, "--dir", dir);
    const sums = await readFile(join(dir, "SHA256SUMS"), "utf8");
    // Check public visibility without the operator's authenticated GitHub session.
    const response = await fetch(`https://api.github.com/repos/${publicRepo}/releases/tags/flatcoworker-v${version}`, {
      redirect: "error", signal: AbortSignal.timeout(15000), headers: { "user-agent": "FlatCoworker-verify" },
    });
    assert.equal(response.status, 200, "Release unavailable to the public");
    const metadata = verifyRelease(version, await response.json(), sums);
    await writeFile(new URL("../data/flatcoworker.json", import.meta.url), JSON.stringify(metadata, null, 2) + "\n");
    console.log(`Verified ${metadata.files.length} signed FlatCoworker ${version} downloads.`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
