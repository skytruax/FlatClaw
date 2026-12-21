// Match the Gateway's workspace basenames (lib/flatcode/workspaces.ts) without
// importing its server-only filesystem and authorization code into the client.
const managed = /^(?:agents?|boot|bootstrap|claude|heartbeat|identity|memory|skills?|soul|tools|user)\.md(?:$|[.~-])/i;
const internal = /^(?:node_modules|skills|memory|sessions|openclaw|gateway-device|exec-approvals|workspace-state)(?:$|[.~-])/i;
const config = /^(?:agents?|config|device|kilo|mcp|models|opencode)\.(?:json[5c]?|ya?ml|toml)(?:$|[.~-])/i;
const sensitive = /(?:^|[._-])(?:auth|oauth|vault|credentials?|secrets?|tokens?|passwords?|api[-_]?keys?|id_(?:rsa|ed25519|ecdsa)|env|key|pem|pfx|p12|sqlite3?|db)(?:$|[._~-])/i;

export function checkName(name: string) {
  if (!name || name.trim() !== name || new TextEncoder().encode(name).length > 255 ||
    name.startsWith(".") || name.endsWith(".") || /[\\/:*?"<>|\p{Cc}\p{Cf}\p{Cs}\uFFFD]/u.test(name) ||
    /%[0-9a-f]{2}/i.test(name) || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name) ||
    managed.test(name) || internal.test(name) || config.test(name) || sensitive.test(name)) {
    throw new Error("Choose a non-reserved file name without a path, up to 255 bytes.");
  }
}

function printable(text: string) {
  return !/[\p{Cc}\p{Cs}]/u.test(text.replace(/[\t\r\n]/g, "")) && !/^\uFEFF?%PDF-/.test(text);
}

async function decodeText(file: Blob) {
  const bytes = await file.arrayBuffer();
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    return printable(text) ? text : null;
  } catch (err) {
    if (err instanceof TypeError) return null; // invalid UTF-8
    throw err;
  }
}

export async function textFile(file: Blob, limit: number): Promise<string> {
  if (file.size > limit) throw new Error(`Choose a text file up to ${limit / 1024} KiB.`);
  const text = await decodeText(file);
  if (text === null) throw new Error("Only UTF-8 text files are supported here.");
  return text;
}

// Records created before versioning have no token. A subsequent save or
// delete/reimport always changes it, even at the same size and lastModified.
type StoredFile = { scopeKey: string; name: string; data: Blob; modified: number; version?: string };
const snapshots = new WeakMap<File, Pick<StoredFile, "scopeKey" | "version">>();

export function localId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join("");
}

function record(scopeKey: string, file: File): StoredFile {
  checkName(file.name);
  return { scopeKey, name: file.name, data: file, modified: file.lastModified, version: localId() };
}

async function access<T>(scopeKey: string, mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  if (!scopeKey?.trim()) throw new Error("Select a workspace to access local files.");
  if (typeof indexedDB === "undefined") throw new Error("Local file storage is unavailable in this browser.");

  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("flatclaw-browser-files", 1);
    open.onupgradeneeded = () => {
      const store = open.result.createObjectStore("files", { keyPath: ["scopeKey", "name"] });
      store.createIndex("scope", "scopeKey");
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction("files", mode);
      const request = operation(tx.objectStore("files"));
      // Request success alone does not guarantee that the write committed.
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => {
        if (tx.error?.name === "ConstraintError") reject(new Error("A local file with that name already exists."));
        else if (tx.error?.name === "QuotaExceededError") reject(new Error("Browser storage is full."));
        else reject(tx.error ?? new Error("This file changed. Refresh files and try again."));
      };
    });
  } finally {
    db.close();
  }
}

function localRows(scopeKey: string, count?: number): Promise<StoredFile[]> {
  return access(scopeKey, "readonly", store => store.index("scope").getAll(scopeKey, count));
}

export async function listLocal(scopeKey: string): Promise<{ name: string; size: number }[]> {
  const rows = await localRows(scopeKey);
  return rows.map(({ name, data }) => ({ name, size: data.size })).sort((a, b) => a.name.localeCompare(b.name));
}

export async function readLocal(scopeKey: string, name: string): Promise<File> {
  checkName(name);
  const row: StoredFile | undefined = await access(scopeKey, "readonly", store => store.get([scopeKey, name]));
  if (!row) throw new Error("Local file not found. Refresh files and try again.");
  const file = new File([row.data], name, { type: row.data.type, lastModified: row.modified });
  snapshots.set(file, { scopeKey, version: row.version });
  return file;
}

export async function createLocal(scopeKey: string, file: File): Promise<void> {
  const row = record(scopeKey, file);
  await access(scopeKey, "readwrite", store => store.add(row));
  snapshots.set(file, { scopeKey, version: row.version });
}

export async function changeLocal(scopeKey: string, original: File, replacement?: File, mayWrite?: () => boolean): Promise<void> {
  checkName(original.name);
  const snapshot = snapshots.get(original);
  if (snapshot?.scopeKey !== scopeKey) throw new Error("Read the local file in this project before editing it.");
  const next = replacement && record(scopeKey, replacement);
  if (next && next.name !== original.name) throw new Error("The file name cannot be changed.");
  await access(scopeKey, "readwrite", store => {
    const key = [scopeKey, original.name];
    const current = store.get(key);
    current.onsuccess = () => {
      const row: StoredFile | undefined = current.result;
      if (!row || row.version !== snapshot.version || row.modified !== original.lastModified || row.data.size !== original.size ||
        (mayWrite && !mayWrite())) store.transaction.abort();
      else if (next) store.put(next);
      else store.delete(key);
    };
    return current;
  });
  if (replacement && next) snapshots.set(replacement, { scopeKey, version: next.version });
}

const MAX_TEXT = 1024 * 1024;

// Only * and ? have special meaning. Avoid model-provided regular expressions
// or recursive backtracking on repeated wildcards.
function matches(pattern: string, name: string) {
  const glob = Array.from(pattern), chars = Array.from(name);
  let i = 0, j = 0, star = -1, retry = 0;
  while (j < chars.length) {
    if (glob[i] === "*") { star = i++; retry = j; }
    else if (glob[i] === "?" || glob[i] === chars[j]) { i++; j++; }
    else if (star >= 0) { i = star + 1; j = ++retry; }
    else return false;
  }
  return glob.slice(i).every(char => char === "*");
}

function isText(name: string, data: Blob) {
  if (/\.(pdf|bin|zip|jpe?g|gif|png|webp|docx?|xlsx?|pptx?|exe|wasm)$/i.test(name)) return false;
  // File pickers sometimes infer a media type for source files (e.g. .ts).
  if (/\.(ts|tsx|mjs|js|jsx|csv|md|jsonl|json|yml|yaml|toml)$/i.test(name)) return true;
  return !data.type || /^(text\/|application\/(?:json|xml|javascript|yaml|toml|x-yaml|octet-stream)(?:;|$))/i.test(data.type);
}

// Keep each original line ending for exact edits without splitting a large
// file into an unbounded number of strings.
function* lines(text: string) {
  let start = 0;
  for (const match of text.matchAll(/\r\n?|\n/g)) {
    const end = match.index + match[0].length;
    yield text.slice(start, end);
    start = end;
  }
  if (start < text.length) yield text.slice(start);
}

export async function searchLocal(scopeKey: string, glob: string, literal: string | undefined, signal: AbortSignal) {
  const rows = await localRows(scopeKey, 513);
  const files: { name: string; size: number }[] = [];
  const hits: { path: string; line: number; excerpt: string }[] = [];
  let truncated = rows.length > 512, scanned = 0, skipped = 0, remaining = 4 * MAX_TEXT;
  for (const { name, data } of rows.slice(0, 512)) {
    signal.throwIfAborted();
    if (!matches(glob, name)) continue;
    checkName(name);
    if (literal === undefined) {
      if (files.length === 150) { truncated = true; break; }
      files.push({ name, size: data.size });
      continue;
    }
    if (data.size > MAX_TEXT || !isText(name, data)) { skipped++; continue; }
    if (scanned === 64 || data.size > remaining) { truncated = true; break; }
    remaining -= data.size;
    scanned++;
    const text = await decodeText(data);
    if (text === null) { skipped++; continue; }
    if (!text.includes(literal)) continue;
    let line = 0;
    for (const value of lines(text)) {
      line++;
      const index = value.indexOf(literal);
      if (index < 0) continue;
      const excerpt = value.slice(Math.max(0, index - 48), index + literal.length + 48).replace(/[\r\n]+$/, "");
      hits.push({ path: name, line, excerpt });
      if (hits.length === 50) { truncated = true; break; }
    }
    if (hits.length === 50) break;
  }
  return JSON.stringify(literal === undefined ? { files, truncated } : { matches: hits, truncated, skipped });
}

export async function readPage(file: File, offset = 1, limit = 200, column = 1) {
  if (!isText(file.name, file)) throw new Error("Choose a local UTF-8 text file.");
  const contents = await textFile(file, MAX_TEXT);
  let text = "", line = 0;
  for (const value of lines(contents)) {
    if (++line < offset) continue;
    if (line >= offset + limit) return JSON.stringify({ text, next: { offset: line } });
    const start = line === offset ? column - 1 : 0;
    if (start >= value.length || /[\uDC00-\uDFFF]/.test(value[start])) throw new Error("Invalid page column.");
    // At most three UTF-8 bytes per code unit; reserve room for JSON keys.
    let end = start + 20_000 - text.length;
    if (end < value.length) {
      if (/[\uDC00-\uDFFF]/.test(value[end]) || (value[end] === "\n" && value[end - 1] === "\r")) end--;
      return JSON.stringify({ text: text + value.slice(start, end), next: { offset: line, column: end + 1 } });
    }
    text += value.slice(start);
  }
  return JSON.stringify({ text, next: null });
}

export async function editLocal(scopeKey: string, original: File, oldText: string, newText: string, mayWrite: () => boolean) {
  if (!isText(original.name, original)) throw new Error("Choose a local UTF-8 text file.");
  const source = await textFile(original, MAX_TEXT);
  const index = source.indexOf(oldText);
  if (!oldText || index < 0 || source.indexOf(oldText, index + 1) !== -1) {
    throw new Error("The text to replace must match exactly once. No file was changed.");
  }
  const result = source.slice(0, index) + newText + source.slice(index + oldText.length);
  const file = new File([result], original.name, { type: original.type || "text/plain" });
  if (!printable(result) || file.size > MAX_TEXT) throw new Error("The edited file must be UTF-8 text up to 1 MiB.");
  if (!mayWrite()) throw new Error("The local editor is open or the request stopped. No edit was made.");
  await changeLocal(scopeKey, original, file, mayWrite);
  return file;
}
