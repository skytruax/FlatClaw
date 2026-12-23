import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdtemp, mkdir, readFile, readdir, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import files from "../../panel/memory-files.js";
import picker from "../../panel/memory.js";

async function temporary(t) {
  const dir = await mkdtemp(join(await realpath(tmpdir()), "flatcode-memory-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const plan = (docs) => ({ touched: new Set(Object.keys(docs)), docs: new Map(Object.entries(docs)) });
const sentinel = (value) => value.includes("sentinel");
const present = (path) => stat(path).then(() => true, (error) => { if (error.code === "ENOENT") return false; throw error; });

// The parts of VS Code and of the engine that the picker talks to. What it asked the person is kept.
function world({ root, project, picked }) {
  const asked = [], seen = { enabled: false, fail: false, answer: () => "Use memory", active: project, ignored: undefined, rebuilt: 0 };
  const memory = {
    status: async () => ({ data: { root, project, location: (await files.status({ root, enabled: false })).location, state: { enabled: seen.enabled } } }),
    enable: async () => { seen.enabled = true; if (seen.fail) throw new Error("index failed"); },
    disable: async () => { seen.enabled = false; },
    rebuild: async () => { seen.rebuilt++; },
  };
  const repository = { checkIgnore: async (paths) => { if (seen.ignored === "broken") throw new Error("git stopped"); return new Set(seen.ignored ? paths : []); } };
  const vscode = {
    Uri: { file: (fsPath) => ({ scheme: "file", fsPath }) },
    extensions: { getExtension: () => seen.ignored === undefined ? undefined : { isActive: true, exports: { enabled: true, getAPI: () => ({ getRepository: () => repository }) } } },
    window: {
      showOpenDialog: async () => [vscode.Uri.file(picked())],
      showWarningMessage: async (message, options, ...buttons) => { asked.push({ message, detail: options.detail, buttons }); return seen.answer(buttons); },
    },
  };
  const host = { dir: () => seen.active, client: () => ({ memory }) };
  return { asked, seen, choose: (kind) => picker.choose(host, "session", kind, vscode) };
}

test("file mode keeps prose, existing sections and outside edits intact", async t => {
  const dir = await temporary(t), path = join(dir, "my notes.txt"), choice = { kind: "file", path };
  const original = "\uFEFF# Project notes\r\n\r\n* Build with Jasper.\r\n";
  await writeFile(path, original);
  const first = await files.open(choice);
  assert.match(first.source("project.md"), /^- my notes\.txt:3 :: Build with Jasper\.$/m);
  assert.ok(first.source("project.md").includes(`:: These notes are lines of ${path}. A note named like`));
  assert.equal(first.source("project.md", true), "");
  await first.save(plan({ "project.md": "## Facts\n- one :: Fact", "corrections.md": "## Corrections\n- two :: Correction" }));
  const second = await files.open(choice);
  assert.match(second.source("corrections.md"), /Correction/);
  assert.deepEqual([second.own, second.count], [2, 3]);
  await second.save(plan({ "project.md": "## Facts\n- one :: Changed" }));
  const text = await readFile(path, "utf8");
  assert.ok(text.startsWith(original));
  assert.doesNotMatch(text, /(?<!\r)\n/);
  assert.match(text, /Changed/);
  assert.doesNotMatch(text, /:: Fact|my notes\.txt:\d/);
  assert.equal(text.match(/Jasper/g).length, 1);
  assert.match(text, /Correction/);
  await assert.rejects(second.save(plan({ "project.md": "stale" })), /changed/);
  assert.equal(await readFile(path, "utf8"), text);
  assert.deepEqual(await readdir(dir), ["my notes.txt"]);
});

test("read-only files can supply context but cannot be replaced", { skip: process.platform === "win32" }, async t => {
  const path = join(await temporary(t), "notes.md"), original = "Consult the style guide.";
  await writeFile(path, original);
  await chmod(path, 0o444);
  const notes = await files.open({ kind: "file", path });
  assert.match(notes.source("project.md"), /style guide/);
  await assert.rejects(notes.save(plan({ "project.md": "new" })), /not writable/);
  assert.equal(await readFile(path, "utf8"), original);
});

test("folder reads only direct notes and never owns or purges the chosen directory", async t => {
  const path = await temporary(t), choice = { kind: "folder", path };
  const root = join(path, "private", "project-a"), other = join(path, "private", "project-b");
  await mkdir(join(path, "sub"));
  for (const name of ["guide.md", "memory.md", "extra.txt", ".hidden.md", "sub/nested.md", "data.json"]) await writeFile(join(path, name), name);
  await files.select(root, choice);
  assert.deepEqual(await files.location(root), choice);
  assert.equal(await files.location(other), undefined);
  const notes = await files.open(choice);
  assert.match(notes.source("project.md"), /^- extra\.txt:1 :: extra\.txt$/m);
  assert.match(notes.source("project.md"), /^- guide\.md:1 :: guide\.md$/m);
  assert.equal(notes.source("project.md").match(/^- memory\.md:/gim)?.length, 1);
  assert.doesNotMatch(notes.source("project.md"), /hidden|nested|data.json/);
  assert.deepEqual(notes.skipped, []);
  const mode = (await stat(path)).mode;
  await notes.save(plan({ "environment.md": "## Commands\n- build :: make" }));
  assert.equal((await stat(path)).mode, mode);
  await files.select(root, undefined);
  assert.equal(await files.location(root), undefined);
  assert.match(await readFile(join(path, "MEMORY.md"), "utf8"), /build :: make/);
  assert.equal(await readFile(join(path, "guide.md"), "utf8"), "guide.md");
});

test("the document FlatCode writes to fails closed when it is missing, oversized, binary, broken or sensitive", async t => {
  const dir = await temporary(t), path = join(dir, "notes.md"), choice = { kind: "file", path };
  await assert.rejects(files.open(choice), /notes\.md is not a regular/);
  for (const [text, error] of [["\0", /UTF-8/], ["x".repeat(262145), /256 KiB/], ["<!-- flatcode:project.md -->\n", /Incomplete/], ["fine\nprivate sentinel", /notes\.md has what looks like a secret in line 2/]]) {
    await writeFile(path, text);
    await assert.rejects(files.open(choice, sentinel), error);
    assert.equal(await readFile(path, "utf8"), text);
  }
  if (process.platform !== "win32") {
    await symlink(path, join(dir, "MEMORY.md"));
    await assert.rejects(files.open({ kind: "folder", path: dir }), /symbolic/);
  }
});

test("another note of a folder that cannot be used is left out and named, and the rest is read", async t => {
  const path = await temporary(t);
  await mkdir(join(path, "sub"));
  await writeFile(join(path, "MEMORY.md"), "# Index\n\n- [Build](build.md): how we build\n");
  await writeFile(join(path, "build.md"), "The build tool is Moonstone.\n");
  await writeFile(join(path, "big.md"), "x".repeat(files.limits.file + 1));
  await writeFile(join(path, "binary.md"), Buffer.from([0x66, 0xff, 0xfe, 0x66]));
  await writeFile(join(path, "keys.md"), "Intro\nprivate sentinel here\n");
  await writeFile(join(path, "sub", "deep.md"), "Not read.\n");
  if (process.platform !== "win32") await symlink(join(path, "build.md"), join(path, "link.md"));
  const notes = await files.open({ kind: "folder", path }, sentinel);
  assert.deepEqual(notes.skipped, ["big.md is over 128 KiB", "binary.md is not UTF-8 text", "keys.md has what looks like a secret in line 2",
    ...(process.platform === "win32" ? [] : ["link.md is a link"])]);
  assert.deepEqual(notes.source("project.md").split("\n").filter((line) => line.startsWith("- ")), [
    `- where_these_notes_are :: These notes are lines of the files in ${path}. A note named like MEMORY.md:12 is line 12 of that file. Open the file to read a note in full.`,
    "- MEMORY.md:3 :: [Build](build.md): how we build", "- build.md:1 :: The build tool is Moonstone."]);
  assert.match(notes.source("project.md"), /^## Constraints\n- where_these_notes_are :: /, "the first constraint always reaches the chat");
  assert.equal(notes.source("project.md", true), "");
  assert.deepEqual([notes.own, notes.count], [0, 2]);
});

test("front matter gives its description, and notes keep their line numbers around a FlatCode block", async t => {
  const path = await temporary(t);
  await writeFile(join(path, "MEMORY.md"), "First fact.\n<!-- flatcode:project.md -->\n## Facts\n- a :: One\n<!-- /flatcode -->\nSecond fact.\n");
  await writeFile(join(path, "topic.md"), '---\nname: topic\ndescription: "How releases work"\nmetadata:\n  type: project\n---\n\n# Releases\n\n1. Tag first.\n---\n```bash\nmake release\n```\n');
  const notes = await files.open({ kind: "folder", path });
  assert.deepEqual(notes.source("project.md").split("\n").filter((line) => /^- \S+:\d+ :: /.test(line)),
    ["- MEMORY.md:1 :: First fact.", "- MEMORY.md:6 :: Second fact.", "- topic.md:3 :: How releases work", "- topic.md:10 :: Tag first.", "- topic.md:13 :: make release"]);
  assert.equal(notes.source("project.md", true), "## Facts\n- a :: One\n");
  assert.deepEqual([notes.own, notes.count], [1, 6]);
});

test("more files or more text than a folder may hold are named and do not stop the rest", async t => {
  const many = await temporary(t), large = await temporary(t);
  for (let i = 0; i < files.limits.files + 3; i++) await writeFile(join(many, `n${String(i).padStart(3, "0")}.md`), `Note ${i}.\n`);
  const first = await files.open({ kind: "folder", path: many });
  assert.deepEqual(first.skipped, ["3 more files are over the limit of 256 files"]);
  assert.equal(first.count, files.limits.files);
  const size = files.limits.file - 1024, fit = Math.floor(files.limits.total / size);
  for (let i = 0; i <= fit; i++) await writeFile(join(large, `n${i}.md`), "x".repeat(size));
  await writeFile(join(large, "small.md"), "Still read.\n");
  const second = await files.open({ kind: "folder", path: large });
  assert.deepEqual(second.skipped, [`n${fit}.md would pass the limit of 1024 KiB or 8192 lines of notes`]);
  assert.match(second.source("project.md"), /^- small\.md:1 :: Still read\.$/m);
});

test("only a confirmed native choice enables the current project, with rollback on failure", async t => {
  const dir = await temporary(t), root = join(dir, "private", "project"), path = join(dir, "notes.md");
  await writeFile(path, "Project notes");
  const { seen, asked, choose } = world({ root, project: dir, picked: () => path });
  seen.answer = () => undefined;
  await choose("file");
  assert.equal(await files.location(root), undefined);
  seen.answer = () => "Use memory";
  seen.fail = true;
  await assert.rejects(choose("file"), /index failed/);
  assert.equal(seen.enabled, false);
  assert.equal(await files.location(root), undefined);
  seen.fail = false;
  await choose("file");
  assert.equal(seen.enabled, true);
  assert.equal((await files.location(root)).path, path);
  assert.deepEqual(asked.at(-1).buttons, ["Use memory"]);
  assert.equal(asked.at(-1).message, "Use notes.md in this project for project memory?");
  seen.enabled = false;
  await choose("default");
  assert.equal(seen.enabled, false);
  seen.answer = () => { seen.active = "other"; return "Use memory"; };
  await assert.rejects(choose("file"), /changed/);
  assert.equal(await files.location(root), undefined);
  await assert.rejects(choose("elsewhere"), /Unknown memory location type/);
});

test("Keep in this project makes the folder, copies FlatCode's notes on request and takes all of it back when enabling fails", async t => {
  const dir = await temporary(t), project = join(dir, "project"), root = join(dir, "private", "project-1"), other = join(dir, "other.md");
  const folder = join(project, ".flatcode", "memory"), target = join(folder, "MEMORY.md");
  await mkdir(project);
  await mkdir(root, { recursive: true });
  await writeFile(join(root, "project.md"), "# Project Memory\n\n## Facts\n- build :: The build tool is Moonstone.\n\n## Decisions\n- ship :: Ship on Fridays.\n");
  await writeFile(join(root, "environment.md"), "# Environment Memory\n\n## Commands\n");
  await writeFile(other, "Other notes.\n");
  const { seen, asked, choose } = world({ root, project, picked: () => other });
  seen.answer = (buttons) => buttons[0];
  seen.fail = true;
  await assert.rejects(choose("project"), /index failed/);
  assert.equal(await present(join(project, ".flatcode")), false);
  assert.equal(await files.location(root), undefined);
  assert.equal(await files.suggested(project, ""), "");
  seen.fail = false;
  await choose("project");
  assert.deepEqual(await files.location(root), { kind: "folder", path: folder });
  assert.equal(asked.at(-1).message, `Use ${join(".flatcode", "memory")} in this project for project memory?`);
  assert.deepEqual(asked.at(-1).buttons, ["Use memory and copy 2 notes", "Use memory"]);
  const text = await readFile(target, "utf8");
  assert.match(text, /^<!-- flatcode:project\.md -->\n# Project Memory\n\n## Facts\n- build :: The build tool is Moonstone\./);
  assert.match(text, /Ship on Fridays/);
  assert.doesNotMatch(text, /environment\.md/);
  assert.equal(await files.suggested(project, ""), folder);
  assert.equal(await files.suggested(project, folder), "");
  await choose("project");
  assert.deepEqual(asked.at(-1).buttons, ["Use memory"]);
  assert.equal(await readFile(target, "utf8"), text);
  // The notes follow from one selected place to the next, and stay behind in the first.
  await choose("file");
  assert.deepEqual(asked.at(-1).buttons, ["Use memory and copy 2 notes", "Use memory"]);
  assert.match(await readFile(other, "utf8"), /^Other notes\.\n\n<!-- flatcode:project\.md -->[^]*Moonstone/);
  assert.equal(await readFile(target, "utf8"), text);
  // Without the copy the new place starts with what it holds, and a failed enable returns to the place before.
  await writeFile(other, "Other notes.\n");
  seen.answer = () => "Use memory";
  await choose("project");
  seen.fail = true;
  await assert.rejects(choose("file"), /index failed/);
  assert.deepEqual(await files.location(root), { kind: "folder", path: folder });
  assert.equal(seen.rebuilt, 1);
  assert.equal(await readFile(other, "utf8"), "Other notes.\n");
});

test("the question says when Git would commit the notes", async t => {
  const dir = await temporary(t), root = join(dir, "private", "project");
  const { seen, asked, choose } = world({ root, project: dir, picked: () => dir });
  await mkdir(join(dir, "big"));
  await writeFile(join(dir, "big.md"), "x".repeat(files.limits.file + 1));
  seen.answer = () => undefined;
  for (const [ignored, expected] of [[undefined, /^(?![^]*Git)/], [true, /^(?![^]*Git)/], [false, /Git does not ignore this location/], ["broken", /could not ask Git[^]*git stopped/]]) {
    seen.ignored = ignored;
    await choose("folder");
    assert.match(asked.at(-1).detail, expected);
    assert.match(asked.at(-1).detail, /Not read: big\.md is over 128 KiB\.$/);
  }
  assert.equal(await files.location(root), undefined);
});

test("Settings is told what is wrong with a location and can still leave it", async t => {
  const dir = await temporary(t), root = join(dir, "private", "project"), folder = join(dir, "notes");
  await mkdir(folder);
  await mkdir(root, { recursive: true });
  await writeFile(join(folder, "guide.md"), "The linter is Citrine.\n");
  await writeFile(join(folder, "keys.md"), "private sentinel\n");
  await writeFile(join(root, "project.md"), "## Facts\n- a :: One\n");
  const facts = (enabled = true) => files.status({ root, enabled, secret: sentinel, count: async () => 7 });
  const usual = await facts();
  assert.deepEqual({ ...usual, changed: usual.changed > 0 }, { location: "", notes: 7, changed: true, skipped: [], problem: "" });
  await files.select(root, { kind: "folder", path: folder });
  assert.deepEqual({ ...await facts(), changed: 0 }, { location: folder, notes: 1, changed: 0, skipped: ["keys.md has what looks like a secret in line 1"], problem: "" });
  assert.deepEqual(await facts(false), { location: folder, notes: 0, changed: 0, skipped: [], problem: "" });
  await rm(folder, { recursive: true });
  assert.deepEqual(await facts(), { location: folder, notes: 0, changed: 0, skipped: [], problem: "Memory directory missing or linked. Choose a local directory in Settings > Context." });
  // A selection that cannot be understood is reported too, and the default takes it away.
  await writeFile(join(root, "flatcode-location.json"), "{");
  assert.deepEqual(await facts(), { location: "", notes: 0, changed: 0, skipped: [], problem: "Invalid project memory location." });
  const { seen, choose } = world({ root, project: dir, picked: () => dir });
  seen.enabled = true;
  await choose("default");
  assert.equal(await present(join(root, "flatcode-location.json")), false);
  assert.equal((await facts()).problem, "");
});

// The layer's change to Kilo's host code, run on the two expressions it replaces.
const layer = fileURLToPath(new URL("../../layer/apply.py", import.meta.url));
const transform = `import ast, collections, re, sys
module = ast.parse(open(sys.argv[1], encoding="utf8").read())
function = next(node for node in module.body if isinstance(node, ast.FunctionDef) and node.name == "memory_project")
scope = {"re": re, "found": collections.Counter()}
exec(compile(ast.Module(body=[function], type_ignores=[]), "<layer-test>", "exec"), scope)
print(scope["memory_project"](sys.stdin.read()), end="")`;
const hostCode = `
class KiloProviderMemory { constructor(input) { this.input = input } }
const sameDirectory = (a, b) => a === b;
this.Provider = class {
  constructor(opts, state) { this.opts = opts; Object.assign(this, state) }
  memory=new KiloProviderMemory({client:()=>this.client??void 0,session:()=>this.currentSession??void 0,dir:sessionID=>this.getProjectDirectory(sessionID),post:message6=>this.postMessage(message6)});
  getProjectDirectory(id) { return this.project === undefined ? this.getWorkspaceDirectory(id) : this.project ?? void 0 }
  getWorkspaceDirectory(id) { return this.sessions?.[id] ?? this.first }
  reaches(directory5) { let active2=this.currentSession?.id,local4=!directory5||sameDirectory(directory5,this.getProjectDirectory(active2)??this.getWorkspaceDirectory(active2)); return local4 }
};`;

test("Settings acts on the project of the chat in a window with several folders", () => {
  const patched = execFileSync("python3", ["-I", "-c", transform, layer], { input: hostCode, encoding: "utf8" });
  const run = (code, folders) => {
    const context = vm.createContext({ require: () => ({ workspace: { workspaceFolders: folders } }) });
    vm.runInContext(code, context);
    return context.Provider;
  };
  const settings = () => ({}), agentManager = () => ({ projectId: "p" });
  const two = [{}, {}], first = "/first", sessions = { worktree: "/tree" };
  const Before = run(hostCode, two), After = run(patched, two), Empty = run(patched, undefined);
  // What Kilo does: no project without a focused file tab, and the folder of whichever file was focused.
  assert.equal(new Before({ settingsPanel: settings }, { first, project: null }).memory.input.dir(), undefined);
  assert.equal(new Before({ settingsPanel: settings }, { first, project: "/second" }).memory.input.dir(), "/second");
  for (const project of [null, "/second", first]) {
    const page = new After({ settingsPanel: settings }, { first, project });
    assert.equal(page.memory.input.dir(), first);
    assert.equal(page.reaches(first), true, "a change made in the chat reaches the page");
    assert.equal(page.reaches("/second"), false);
  }
  // Everything else keeps Kilo's answer: the chat, a session in its own folder, Agent Manager's project, no folder.
  assert.equal(new After({}, { first, sessions }).memory.input.dir(), first);
  assert.equal(new After({}, { first, sessions }).memory.input.dir("worktree"), "/tree");
  assert.equal(new After({ settingsPanel: agentManager }, { first, project: "/managed" }).memory.input.dir(), "/managed");
  assert.equal(new After({ settingsPanel: agentManager }, { first, project: "/managed" }).reaches("/managed"), true);
  assert.equal(new Empty({ settingsPanel: settings }, { first: "/cwd", project: null }).memory.input.dir(), undefined);
  for (const broken of [hostCode.replace("dir:sessionID=>", "dir:(sessionID)=>"), hostCode.replace("sameDirectory(directory5,", "sameFolder(directory5,")]) {
    assert.throws(() => execFileSync("python3", ["-I", "-c", transform, layer], { input: broken, encoding: "utf8", stdio: "pipe" }), /STOP: expected one memory/);
  }
});
