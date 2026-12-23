"use strict";
// Shared by the extension host and the source-built memory engine. Keep the
// selector in the private, project/profile-specific store. Never make a
// user directory the engine's root: scaffold chmods it and purge removes it.
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const binding = (root) => path.join(root, "flatcode-location.json");
const sources = ["project.md", "environment.md", "corrections.md"];
const supported = (name) => /\.(md|markdown|txt)$/i.test(name);
// The document FlatCode writes to, each other note of a folder, and a folder as a whole.
const limits = { target: 256 * 1024, file: 128 * 1024, total: 1024 * 1024, files: 256, lines: 8192 };
const kib = (bytes) => `${bytes / 1024} KiB`;
exports.limits = limits;
// The key of the one note FlatCode adds for itself. Settings leaves it out when it counts the notes of a chat.
exports.pointer = "where_these_notes_are";
// Where "Keep in this project" puts the notes, and what Settings offers again after a move or a new clone.
exports.inProject = (project) => path.join(project, ".flatcode", "memory");

async function info(file) {
  try {
    const stat = await fs.lstat(file);
    if (stat.isSymbolicLink()) throw new Error("Project memory cannot follow symbolic links.");
    return stat;
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

async function directory(dir) {
  if (!(await info(dir))?.isDirectory() || path.relative(dir, await fs.realpath(dir))) {
    throw new Error("Memory directory missing or linked. Choose a local directory in Settings > Context.");
  }
}

async function replace(file, text, mode = 0o600) {
  const tmp = path.join(path.dirname(file), `.flatcode-${randomUUID()}.tmp`);
  try {
    await fs.writeFile(tmp, text, { flag: "wx", mode });
    if (process.platform !== "win32") await fs.chmod(tmp, mode);
    await fs.rename(tmp, file);
  } finally {
    await fs.rm(tmp, { force: true });
  }
}

exports.location = async (root) => {
  const file = binding(root);
  const stat = await info(file);
  if (!stat) return;
  if (!stat.isFile() || stat.size > 32768) throw new Error("Invalid project memory location.");
  const text = await fs.readFile(file, "utf8");
  let choice;
  try {
    choice = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error("Invalid project memory location.", { cause: error });
    throw error;
  }
  if (!["file", "folder"].includes(choice?.kind) || typeof choice.path !== "string" || !path.isAbsolute(choice.path)) {
    throw new Error("Invalid project memory location.");
  }
  return choice;
};

exports.select = async (root, choice) => {
  // The host gets this root from memory.status, never from the webview.
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  await directory(root);
  if (!choice) return fs.rm(binding(root), { force: true });
  await replace(binding(root), JSON.stringify(choice));
};

// Existing text is read-only. The engine edits just its own delimited blocks,
// using the same logical source names, keys and sections as the default store.
// A block leaves its line breaks behind, so the text after it keeps its line numbers.
function blocks(text) {
  const docs = new Map();
  const plain = text.replace(/^<!-- flatcode:(project\.md|corrections\.md|environment\.md) -->\r?\n([\s\S]*?)^<!-- \/flatcode -->$/gm, (match, source, body, at) => {
    if (docs.has(source) || /^<!-- flatcode:/m.test(body)) throw new Error("Duplicate FlatCode memory block.");
    docs.set(source, { body, at, end: at + match.length });
    return match.replace(/[^\n]/g, "");
  });
  if (/^<!-- \/?flatcode(?: |:)/m.test(plain)) throw new Error("Incomplete FlatCode memory block. Check the selected file.");
  return { docs, plain };
}

// The engine's own format: "- key :: text" under "## Section" headings.
const items = (text) => text.split(/\r?\n/).filter((line) => /^- \s*\S.*? :: .*\S/.test(line.trim())).length;
exports.items = items;

// Other text becomes one note for each line, named by its file and line so that the agent can open the
// file for the rest. A front matter block gives only its description. Headings, code fences and lines
// without a word are left out.
function notes(name, text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/), found = [];
  let at = 0;
  if (lines[0].trim() === "---") {
    const end = lines.findIndex((line, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(line));
    if (end > 0) {
      for (let i = 1; i < end; i++) {
        const described = lines[i].match(/^description:\s*(.+)$/i);
        if (described) found.push([i + 1, described[1].trim().replace(/^(["'])(.*)\1$/, "$2")]);
      }
      at = end + 1;
    }
  }
  for (let i = at; i < lines.length; i++) {
    const line = lines[i].trim().replace(/^(?:[-*+]|\d+[.)])\s+/, "");
    if (!/^(#{1,6}\s|```|~~~)/.test(line)) found.push([i + 1, line]);
  }
  const label = name.replaceAll(" :: ", " : ").slice(0, 80);
  return found.filter(([, note]) => /[\p{L}\p{N}]/u.test(note)).map(([line, note]) => `- ${label}:${line} :: ${note}`);
}

// A chat turn reads the notes more than once, and most files have not changed in between. What was read
// from a file is used again while its size and times are the same. The secret rule is the costly part,
// so the answer belongs to the rule it was asked of.
const cached = new Map();
let held = 0;
async function checked(file, stat, secret) {
  const stamp = `${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
  const known = cached.get(secret)?.get(file);
  if (known?.stamp === stamp) return known;
  const result = { stamp, text: "", reason: "" };
  try {
    result.text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await fs.readFile(file));
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    result.reason = "is not UTF-8 text";
  }
  if (result.text.includes("\0")) result.reason = "is not UTF-8 text";
  else if (secret?.(result.text)) {
    const line = result.text.split(/\r?\n/).findIndex((part) => secret(part)) + 1;
    result.reason = line ? `has what looks like a secret in line ${line}` : "has what looks like a secret";
  }
  if (result.reason) result.text = "";
  if ((held += stat.size) > 8 * limits.total) {
    cached.clear();
    held = stat.size;
  }
  if (!cached.has(secret)) cached.set(secret, new Map());
  cached.get(secret).set(file, result);
  return result;
}

exports.open = async (choice, secret) => {
  const folder = choice.kind === "folder";
  const dir = folder ? choice.path : path.dirname(choice.path);
  await directory(dir);
  const target = folder ? path.join(dir, "MEMORY.md") : choice.path;
  const name = path.basename(target);
  if (!supported(target)) throw new Error("Choose a Markdown or text file (.md, .markdown or .txt).");
  let mtime = 0;
  // Says why a file cannot be used, as the rest of a sentence that starts with its name.
  async function read(file, max, optional) {
    const stat = await info(file);
    if (!stat && optional) return "";
    if (!stat?.isFile() || stat.nlink !== 1) throw new Error("is not a regular, unlinked file");
    if (stat.size > max) throw new Error(`is over ${kib(max)}`);
    const { text, reason } = await checked(file, stat, secret);
    if (reason) throw new Error(reason);
    mtime = Math.max(mtime, stat.mtimeMs);
    return text;
  }
  // The document FlatCode writes to must be usable, or nothing is read.
  const original = await read(target, limits.target, folder).catch((error) => {
    if (!/^(is|has) /.test(error.message)) throw error;
    throw new Error(`${name} ${error.message}. Change it or choose another memory location in Settings > Context.`);
  });
  const { docs, plain } = blocks(original);
  const lines = notes(name, plain), skipped = [];
  let bytes = Buffer.byteLength(original), files = 1;
  if (folder) {
    // On a case-sensitive volume memory.md and MEMORY.md can be distinct.
    // Otherwise exclude the actual spelling of the already loaded target.
    const primary = await info(target) ? path.basename(await fs.realpath(target)) : "MEMORY.md";
    const children = (await fs.readdir(dir, { withFileTypes: true }))
      .filter((item) => (item.isFile() || item.isSymbolicLink()) && !item.name.startsWith(".") && supported(item.name) && item.name !== primary)
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    // Another note that cannot be used is left out and named. The person sees the list in Settings.
    for (const [index, item] of children.entries()) {
      if (files > limits.files) {
        skipped.push(`${children.length - index} more files are over the limit of ${limits.files} files`);
        break;
      }
      if (item.isSymbolicLink()) {
        skipped.push(`${item.name} is a link`);
        continue;
      }
      try {
        const text = await read(path.join(dir, item.name), limits.file);
        const more = notes(item.name, text), size = Buffer.byteLength(text);
        if (bytes + size > limits.total || lines.length + more.length > limits.lines) {
          skipped.push(`${item.name} would pass the limit of ${kib(limits.total)} or ${limits.lines} lines of notes`);
          continue;
        }
        bytes += size;
        files++;
        lines.push(...more);
      } catch (error) {
        skipped.push(/^(is|has) /.test(error.message) ? `${item.name} ${error.message}` : `${item.name} cannot be read (${error.message})`);
      }
    }
  }
  const own = sources.reduce((count, source) => count + items(docs.get(source)?.body ?? ""), 0);
  // A note is cut to one short line on its way to the model. This first constraint always reaches the chat
  // and says where the lines below come from, so that the agent can open a file for the rest. The folder
  // may be one that a search of the project leaves out.
  const where = `- ${exports.pointer} :: These notes are lines of ${folder ? `the files in ${dir}` : target}. `
    + "A note named like MEMORY.md:12 is line 12 of that file. Open the file to read a note in full.";
  return {
    mtime,
    skipped,
    own,
    count: own + lines.length,
    source(source, editable = false) {
      const body = docs.get(source)?.body ?? "";
      if (editable || source !== "project.md" || !lines.length) return body;
      return `## Constraints\n${where}\n${body}\n## Notes\n${lines.join("\n")}\n`;
    },
    // Returns a way to take the write back, for a caller whose next step can still fail.
    async save(plan) {
      if (!plan.touched.size) return async () => {};
      const edits = [];
      const eol = original.includes("\r\n") ? "\r\n" : "\n";
      // One empty line between the person's text and a new block.
      const gap = !original ? "" : /\n$/.test(original) ? eol : eol + eol;
      for (const source of plan.touched) {
        if (!sources.includes(source)) throw new Error("Invalid memory source.");
        const body = plan.docs.get(source).trim().replace(/\r?\n/g, eol);
        const block = [`<!-- flatcode:${source} -->`, body, "<!-- /flatcode -->"].join(eol);
        const prior = docs.get(source);
        edits.push(prior ? { ...prior, block } : { at: original.length, end: original.length, block: `${gap}${block}${eol}` });
      }
      let text = original;
      for (const { at, end, block } of edits.sort((a, b) => b.at - a.at)) text = text.slice(0, at) + block + text.slice(end);
      if (Buffer.byteLength(text) > limits.target) throw new Error(`${name} would be over ${kib(limits.target)}. Remove notes from it first.`);
      await directory(dir);
      const stat = await info(target);
      if (stat && (!stat.isFile() || stat.nlink !== 1 || !(stat.mode & 0o222))) throw new Error("The memory file is not writable.");
      if (stat) await fs.access(target, fs.constants.W_OK);
      if ((!stat && !folder) || (stat ? await fs.readFile(target, "utf8") : "") !== original) {
        throw new Error("The memory file changed. Retry the save.");
      }
      await replace(target, text, stat ? stat.mode & 0o777 : 0o600);
      return async () => {
        if ((await fs.readFile(target, "utf8")) !== text) throw new Error(`${name} changed after FlatCode wrote to it. Remove FlatCode's sections from it by hand.`);
        if (stat) await replace(target, original, stat.mode & 0o777);
        else await fs.rm(target);
      };
    },
  };
};

// FlatCode's own notes where they are kept now: the blocks of the selected document, or the private store.
exports.own = async (root, choice) => {
  const docs = new Map();
  const selected = choice && await exports.open(choice);
  for (const source of sources) {
    if (selected) docs.set(source, selected.source(source, true));
    else docs.set(source, await info(path.join(root, source)) ? await fs.readFile(path.join(root, source), "utf8") : "");
  }
  return docs;
};

// What Settings shows about the notes. A location that cannot be read is reported and not thrown:
// the person must still be able to choose another one or to return to the default.
exports.status = async ({ root, enabled, secret, count }) => {
  const facts = { location: "", notes: 0, changed: 0, skipped: [], problem: "" };
  try {
    const choice = await exports.location(root);
    facts.location = choice?.path ?? "";
    if (!enabled) return facts;
    if (choice) {
      const selected = await exports.open(choice, secret);
      return { ...facts, notes: selected.count, changed: selected.mtime, skipped: selected.skipped };
    }
    const times = await Promise.all(sources.map(async (source) => (await info(path.join(root, source)))?.mtimeMs ?? 0));
    return { ...facts, notes: await count(), changed: Math.max(...times) };
  } catch (error) {
    return { ...facts, problem: error.message };
  }
};

// The project's own memory folder, when it is there and not the one in use.
exports.suggested = async (project, location) => {
  if (!project) return "";
  const dir = exports.inProject(project);
  if (dir === location) return "";
  const stat = await fs.lstat(dir).catch((error) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return undefined;
    throw error;
  });
  return stat?.isDirectory() ? dir : "";
};
