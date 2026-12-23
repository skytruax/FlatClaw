"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const files = require("./memory-files.js");

const KINDS = ["file", "folder", "project", "default"];
const missing = (error) => {
  if (error.code === "ENOENT" || error.code === "ENOTDIR") return undefined;
  throw error;
};
// The path of a place below a folder, seen from that folder. Undefined when it lies elsewhere.
const within = (base, target) => {
  const relative = path.relative(base, target);
  return relative && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative) ? relative : undefined;
};
// A failed change is undone before its error is passed on. An undo that fails too is said in the same message.
async function undone(error, undo) {
  try {
    await undo();
  } catch (other) {
    throw new Error(`${error.message} FlatCode could not undo the change either: ${other.message}`, { cause: error });
  }
  throw error;
}

// Whether a commit would take notes that are saved here. VS Code's own Git support answers, so nothing
// runs in a folder that the person has not trusted. No repository or no Git support: nothing to say.
async function committed(vscode, target) {
  const git = vscode.extensions?.getExtension("vscode.git");
  const support = git && (git.isActive ? git.exports : await git.activate());
  const repository = support?.enabled ? support.getAPI(1).getRepository(vscode.Uri.file(target)) : undefined;
  if (typeof repository?.checkIgnore !== "function") return "";
  try {
    // One path was asked about. Git may write it differently in its answer, so only whether it answers counts.
    return (await repository.checkIgnore([target])).size ? ""
      : "Git does not ignore this location. Notes saved here can be committed with the project.";
  } catch (error) {
    return `FlatCode could not ask Git whether it ignores this location: ${error.message}`;
  }
}

// Called inside the active provider's serialized memory queue. Neither the
// storage root nor a path to read or write may come from a webview message.
exports.choose = async (host, sessionID, kind, vscode) => {
  const { window, Uri } = vscode;
  const directory = () => host.dir(sessionID ?? host.session()?.id);
  const dir = directory(), api = host.client()?.memory;
  if (!dir || !api) throw new Error("Open the target project and wait for FlatCode to connect.");
  if (!KINDS.includes(kind)) throw new Error("Unknown memory location type.");
  const args = { directory: dir }, options = { throwOnError: true };
  const { data: status } = await api.status(args, options);
  if (typeof status.location !== "string") throw new Error("Choose a memory location with a source-built FlatCode engine.");
  // A selection that can no longer be understood counts as none, so that a new choice or the default
  // repairs it. Null and not undefined: there is still a file to take away.
  const selection = () => files.location(status.root).catch((error) => {
    if (error.code) throw error;
    return null;
  });
  const previous = await selection();
  let next, mine, made, unsave = async () => {};
  if (kind === "default") {
    if (previous === undefined) return;
  } else {
    if (kind === "project") {
      if (!status.project) throw new Error("This FlatCode engine does not name the project. Update FlatCode and try again.");
      next = { kind: "folder", path: files.inProject(status.project) };
    } else {
      const [uri] = await window.showOpenDialog({
        title: `Choose a project memory ${kind}`, defaultUri: Uri.file(status.project || dir), openLabel: "Select memory",
        canSelectFiles: kind === "file", canSelectFolders: kind === "folder", canSelectMany: false,
        ...(kind === "file" ? { filters: { "Project notes": ["md", "markdown", "txt"] } } : {}),
      }) ?? [];
      if (!uri) return;
      if (uri.scheme !== "file") throw new Error("Choose a local memory location.");
      // Keep the real place, so that a link that changes later cannot lead the notes elsewhere.
      next = { kind, path: await fs.realpath(uri.fsPath) };
    }
    const storage = path.dirname(status.root);
    if (next.path === storage || within(storage, next.path)) throw new Error("Choose a location outside FlatCode's private memory storage.");
    const folder = next.kind === "folder";
    const found = !folder || await fs.stat(next.path).catch(missing) ? await files.open(next) : undefined;
    // FlatCode's own notes follow to a place that has none yet, when the person says so.
    const unchanged = previous && previous.kind === next.kind && previous.path === next.path;
    mine = unchanged || found?.own ? new Map() : await files.own(status.root, previous || undefined);
    const count = [...mine.values()].reduce((sum, text) => sum + files.items(text), 0);
    const inside = status.project && within(status.project, next.path);
    const detail = [
      kind === "project" ? "FlatCode keeps this project's notes in this folder of the project. It reads Markdown and text files directly in it, including future files, and saves new notes in MEMORY.md."
        : folder ? "FlatCode reads Markdown and text files directly in this folder, including future files. It saves new notes in MEMORY.md."
          : "FlatCode reads this file and saves new notes in marked sections. Your other text stays intact.",
      `This enables memory for ${status.project || dir}. Notes can be sent to your selected model. Choose only trusted notes without secrets.`,
      await committed(vscode, folder ? path.join(next.path, "MEMORY.md") : next.path),
      found?.skipped.length ? `Not read: ${found.skipped.join("; ")}.` : "",
    ].filter(Boolean).join("\n\n");
    const use = "Use memory", copy = `Use memory and copy ${count} ${count === 1 ? "note" : "notes"}`;
    const answer = await window.showWarningMessage(`Use ${inside ? `${inside} in this project` : next.path} for project memory?`,
      { modal: true, detail }, ...(count ? [copy, use] : [use]));
    if (answer !== use && answer !== copy) return;
    if (answer !== copy) mine = undefined;
  }

  if (directory() !== dir || host.client()?.memory !== api || JSON.stringify(previous) !== JSON.stringify(await selection())) {
    throw new Error("The project or memory location changed. Choose it again.");
  }
  // Takes back what this call wrote: the copied notes, and folders it made while they are still empty.
  const unwrite = async () => {
    await unsave();
    for (let at = next?.path; made && (at === made || within(made, at)); at = path.dirname(at)) {
      await fs.rmdir(at).catch((error) => {
        if (error.code !== "ENOTEMPTY" && error.code !== "ENOENT") throw error;
      });
    }
  };
  try {
    if (next?.kind === "folder") made = await fs.mkdir(next.path, { recursive: true });
    if (mine) {
      const touched = new Set([...mine].filter(([, text]) => files.items(text)).map(([source]) => source));
      unsave = await (await files.open(next)).save({ touched, docs: mine });
    }
    await files.select(status.root, next);
  } catch (error) {
    await undone(error, unwrite);
  }
  try {
    // Enable also rebuilds the native index. Resetting storage is not consent
    // to turn a disabled project back on.
    if (next || status.state.enabled) await api.enable(args, options);
  } catch (error) {
    await undone(error, async () => {
      await files.select(status.root, previous || undefined);
      await unwrite();
      if (status.state.enabled) await api.rebuild(args, options);
      else await api.disable(args, options);
    });
  }
};
