"use strict";
// Files are selected explicitly through native VS Code dialogs, never supplied by a model or webview.
const fs = require("fs/promises");
const { basename } = require("path");
const MiB = 1024 * 1024;

async function upload(window, server, prefix) {
  const [source] = await window.showOpenDialog({ canSelectMany: false, canSelectFolders: false, openLabel: "Choose file to upload" }) ?? [];
  if (!source) return;
  if (source.scheme !== "file") throw new Error("Choose a local file.");
  const name = basename(source.fsPath), space = server.workspace;
  const detail = space.id === "personal" ? "Only your account can see this file." : "All members of this FlatCrate can see this file.";
  if (await window.showWarningMessage(`Upload ${name} to ${space.name}/${prefix}?`, { modal: true, detail }, "Upload") !== "Upload") return;
  const file = await fs.open(source.fsPath, "r");
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > 50 * MiB) throw new Error("Choose a file up to 50 MiB.");
    const bytes = Buffer.alloc(info.size);
    const { bytesRead } = await file.read(bytes);
    if (bytesRead !== info.size) throw new Error("The file changed. Try again.");
    await (await server.file(prefix + name, false, bytes)).json();
  } finally { await file.close(); }
  void window.showInformationMessage(`Uploaded ${name} to ${space.name}.`);
}

async function download(window, server, item) {
  const target = await window.showSaveDialog({ title: `Download ${item.name} to a new file`, saveLabel: "Download" });
  if (!target) return;
  if (target.scheme !== "file") throw new Error("Choose a local destination.");
  const file = await fs.open(target.fsPath, "wx", 0o600);
  try {
    const res = await server.file(item.path, true);
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > 500 * MiB) throw new Error("File exceeds 500 MiB.");
      await file.writeFile(chunk);
    }
  } catch (e) {
    await file.close();
    await fs.unlink(target.fsPath);
    throw e;
  } finally { await file.close(); }
  void window.showInformationMessage(`Downloaded ${item.name}.`);
}

exports.browse = async (window, server) => {
  const folders = [];
  for (;;) {
    const path = folders.join("/"), prefix = path ? `${path}/` : "";
    const { files } = await (await server.file(path)).json();
    const choices = [{ label: "$(cloud-upload) Upload a file", action: "upload" }];
    if (path) choices.push({ label: "$(arrow-up) Parent folder", action: "up" });
    for (const item of files) {
      if (!item.name || /[/\\\x00-\x1f]/.test(item.name) || [".", ".."].includes(item.name) || item.path !== prefix + item.name) throw new Error("Invalid file listing.");
      choices.push({ label: `${item.directory ? "$(folder)" : "$(file)"} ${item.name}`, description: item.directory ? "Open folder" : `Download (${item.size} bytes)`, item });
    }
    const pick = await window.showQuickPick(choices, { title: `${server.workspace.name}/${path}`, placeHolder: "Select a folder or download a file. Nothing is added to chat." });
    if (!pick) return;
    if (pick.action === "up") folders.pop();
    else if (pick.action === "upload") await upload(window, server, prefix);
    else if (pick.item.directory) folders.push(pick.item.name);
    else return download(window, server, pick.item);
  }
};
