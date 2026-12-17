import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { verifyRelease, verifyRun } from "./desktop-release.mjs";
import preview from "../data/flatcoworker-preview.json" with { type: "json" };

const hash = text => createHash("sha256").update(text).digest("hex");
const version = "0.1.0";
test("a private preview, skipped verification or wrong branch cannot authorize downloads", () => {
  const sha = "a".repeat(40), repo = "example/desktop";
  const run = { event: "workflow_dispatch", path: ".github/workflows/flatcoworker.yml", head_branch: "main", head_sha: sha,
    display_title: `FlatCoworker signed at ${sha}`, head_repository: { full_name: repo }, conclusion: "success" };
  const jobs = ["gate", "collect", "macos (macos-15, arm64)", "macos (macos-15-intel, x64)", "windows (windows-2025, x64)",
    "windows (windows-11-arm, arm64)"].map(name => ({ name, conclusion: "success" }));
  verifyRun(run, repo, "main", jobs);
  assert.throws(() => verifyRun(run, repo, "dev", jobs));
  assert.throws(() => verifyRun({ ...run, display_title: `FlatCoworker unsigned-private-preview at ${sha}` }, repo, "main", jobs));
  assert.throws(() => verifyRun(run, repo, "main", jobs.slice(0,-1)));
  jobs[1].conclusion = "skipped";
  assert.throws(() => verifyRun(run, repo, "main", jobs));
});
const tag = `flatcoworker-v${version}`;
const names = ["macos-arm64.dmg", "macos-x64.dmg", "windows-arm64.exe", "windows-x64.exe"].map(t => `FlatCoworker-${version}-${t}`);
const checksums = names.map(name => `${hash(name)}  ${name}\n`).join("");
const release = {
  tag_name: tag, published_at: "2026-12-17", draft: false,
  assets: [...names, "SHA256SUMS"].map(name => ({ name, size: 1000, state: "uploaded",
    digest: `sha256:${hash(name === "SHA256SUMS" ? checksums : name)}`,
    browser_download_url: `https://github.com/skytruax/FlatClaw/releases/download/${tag}/${name}` })),
};

test("all four public assets must match the signed job", () => {
  assert.equal(verifyRelease(version, release, checksums).files.length, 4);
  assert.throws(() => verifyRelease(version, release, checksums.slice(2)));
  assert.throws(() => verifyRelease(version, { ...release, draft: true }, checksums));
  assert.throws(() => verifyRelease(version, { ...release, assets: release.assets.slice(1) }, checksums));
  assert.throws(() => verifyRelease("0.1.1", release, checksums));
  for (const key of ["name", "digest", "browser_download_url", "state"]) {
    const changed = structuredClone(release);
    changed.assets[0][key] = key === "digest" ? `sha256:${hash("changed")}` : "preview.zip";
    assert.throws(() => verifyRelease(version, changed, checksums));
  }
});

test("the temporary ZIPs cannot qualify as signed installers", () => {
  const sums = preview.files.map(({ sha256, file }) => `${sha256}  ${file}\n`).join("");
  const uploads = preview.files.map(({ file, bytes, sha256 }) => ({ name: file, size: bytes, state: "uploaded",
    digest: `sha256:${sha256}`, browser_download_url: `https://github.com/skytruax/FlatClaw/releases/download/${tag}/${file}` }));
  uploads.push({ ...release.assets.at(-1), digest: `sha256:${hash(sums)}` });
  assert.throws(() => verifyRelease(version, { ...release, assets: uploads }, sums), /Missing .*\.exe/);
});
