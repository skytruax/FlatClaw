// native.mjs <flatcode.vsix> [scenario ...]: the panel tests on the system of this computer, without a container. This is how
// Windows and macOS are tested. Scenarios: connect, then own, when none is named.
//
// It fetches a VS Code for this system into a temporary folder and gives it empty folders, so the VS Code a person uses is
// left alone. On a build machine (CI is set) FlatCode uses the normal folders in the home folder, as it does for a new user.
// Needs Node 22, npm, git and internet. On Linux, run it in xvfb-run.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, "../.."), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const [vsix, ...named] = process.argv.slice(2), scenarios = named.length ? named : ["connect", "own"]; // "own" saves the key as that of a provider, so it comes last
if (!vsix) { console.error("native.mjs <flatcode.vsix> [scenario ...]"); process.exit(2); }
const { platform, arch } = process, windows = platform === "win32", mac = platform === "darwin";
const work = mkdtempSync(join(tmpdir(), "panel-test-")), shots = join(root, ".work", "shots", `${platform}-${arch}`); mkdirSync(shots, { recursive: true });

// VS Code, from Microsoft's own list, with its checksum.
const build = mac ? (arch === "arm64" ? "darwin-arm64" : "darwin") : `${platform}-${arch}${windows ? "-archive" : ""}`;
const release = await (await fetch(`https://update.code.visualstudio.com/api/update/${build}/stable/latest`)).json();
const bytes = Buffer.from(await (await fetch(release.url)).arrayBuffer()), sum = createHash("sha256").update(bytes).digest("hex");
if (sum !== release.sha256hash) throw new Error(`VS Code ${release.name} for ${build} has the checksum ${sum}, and Microsoft's list says ${release.sha256hash}`);
const archive = join(work, windows || mac ? "code.zip" : "code.tar.gz"), home = join(work, "code"); writeFileSync(archive, bytes); mkdirSync(home);
mac ? execFileSync("ditto", ["-x", "-k", archive, home]) : execFileSync(windows ? join(process.env.SystemRoot, "System32", "tar.exe") : "tar", ["-xf", archive, "-C", home]);
const app = mac ? join(home, readdirSync(home).find((n) => n.endsWith(".app")), "Contents") : windows ? home : join(home, readdirSync(home)[0]);
const cli = mac ? join(app, "Resources/app/bin/code") : windows ? join(app, "bin", "code.cmd") : join(app, "bin/code");
const program = mac ? join(app, "MacOS", readdirSync(join(app, "MacOS"))[0]) : windows ? join(app, "Code.exe") : join(app, "code");
execFileSync("npm", ["install", "--silent", "--no-audit", "--no-fund", "--prefix", join(work, "driver"), "playwright-core@1.66.0"], { shell: windows, stdio: "inherit" });
console.log(`VS Code ${release.name} on ${platform}-${arch}`);

const own = process.env.CI ? {} : Object.fromEntries(["CONFIG", "DATA", "STATE", "CACHE"].map((k) => [`XDG_${k}_HOME`, join(work, "home", k.toLowerCase())]));
const env = { ...process.env, ...own, SHOTS: shots, NAMES: "none", DRIVER: join(work, "driver") + "/" };
const stub = spawn(process.execPath, [join(root, "prototypes/control-stub.mjs"), "4200"], { stdio: "ignore" });
let bad = 0;
try {
  for (const scenario of scenarios) {
    const at = join(work, scenario), user = join(at, "user"), extensions = join(at, "extensions"), project = join(at, "project"), dirs = ["--user-data-dir", user, "--extensions-dir", extensions];
    mkdirSync(join(user, "User"), { recursive: true }); mkdirSync(extensions); cpSync(join(here, "sample-project"), project, { recursive: true }); cpSync(join(here, "settings.json"), join(user, "User/settings.json"));
    const git = (...a) => execFileSync("git", ["-c", "user.email=t@example.invalid", "-c", "user.name=T", ...a], { cwd: project }); git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-qm", "Sample");
    console.log(`\n== ${scenario}`); execFileSync(cli, [...dirs, "--install-extension", resolve(vsix)], { env, shell: windows, stdio: "inherit" });
    const code = spawn(program, [...dirs, "--remote-debugging-port=9222", ...(platform === "linux" ? ["--no-sandbox", "--password-store=basic"] : []), "--disable-updates", "--skip-welcome", "--skip-release-notes", "--window-size=1500,980", project, join(project, "src/total.js")], { env, stdio: "ignore" });
    const ended = new Promise((r) => code.once("exit", r));
    for (const end = Date.now() + 90_000; ; await sleep(500)) {
      if (await fetch("http://127.0.0.1:9222/json/list").then(async (r) => (await r.json()).some((t) => /workbench/.test(t.url)), () => false)) break; // not up yet
      if (Date.now() > end) throw new Error(`VS Code did not open a window. Its log folder: ${join(user, "logs")}`);
    }
    const test = spawn(process.execPath, [join(here, `${scenario}.mjs`)], { env, stdio: "inherit" }); const result = await new Promise((r) => test.once("exit", r));
    if (result !== 0) { bad++; const logs = join(user, "logs"); if (existsSync(logs)) cpSync(logs, join(shots, `logs-${scenario}`), { recursive: true }); }
    if (windows) { try { execFileSync("taskkill", ["/pid", String(code.pid), "/T", "/F"], { stdio: "pipe" }); } catch (e) { if (e.status !== 128) throw e; } } // 128: one of its programs had ended already
    else code.kill();
    await ended;
    for (const end = Date.now() + 30_000; await fetch("http://127.0.0.1:9222/json/version").then(() => true, () => false); await sleep(500)) if (Date.now() > end) throw new Error("VS Code is still running after the test");
    await sleep(2000);
  }
} finally { stub.kill(); }
console.log(`\n${scenarios.length - bad} of ${scenarios.length} scenarios passed on ${platform}-${arch}. Pictures: ${shots}`); process.exit(bad ? 1 : 0);
