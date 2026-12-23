import { createHash, randomUUID } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { link, lstat, mkdir, open, opendir, unlink, type FileHandle } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { Readable } from "node:stream";
import { isDeepStrictEqual } from "node:util";
import { gatewayMode, portalDataDir, workspacePathFor } from "@/lib/gateways/paths";
import { authorize, refused, type GatewayUser } from "./access";
import { spaces } from "./catalog";
import { crateId, cratesFor, fileModeFor } from "./crates";

const MAX_UPLOAD = 50 * 1024 * 1024;
const MAX_DOWNLOAD = 500 * 1024 * 1024; // Existing Portal uploads can be this large.
const MAX_ENTRIES = 5000;
const MAX_PARTS = 16;
const MAX_PATH_BYTES = 1024;
const noStore = { "Cache-Control": "private, no-store" };
const denied = () => refused(403, "workspace_not_allowed", "You do not have access to this folder. Ask your administrator.");
const notFound = () => refused(404, "file_not_found", "That file or folder is not available.");
const tooLarge = () => refused(413, "file_too_large", "Choose a file no larger than 50 MB.");

function workspaces(user: GatewayUser) {
  return [
    { id: "personal", name: "My files" },
    ...spaces().filter(s => s.id !== "personal" && user.access.workspaceIds.includes(s.id)),
  ];
}

// The Portal file explorer hides managed files when listing. Here even a direct
// request for a child of a managed folder must fail, for both reads and writes.
const managed = /^(?:agents?|boot|bootstrap|claude|heartbeat|identity|memory|skills?|soul|tools|user)\.md(?:$|[.~-])/i;
const internal = /^(?:node_modules|skills|memory|sessions|openclaw|gateway-device|exec-approvals|workspace-state)(?:$|[.~-])/i;
const config = /^(?:agents?|config|device|kilo|mcp|models|opencode)\.(?:json[5c]?|ya?ml|toml)(?:$|[.~-])/i;
const sensitive = /(?:^|[._-])(?:auth|oauth|vault|credentials?|secrets?|tokens?|passwords?|api[-_]?keys?|id_(?:rsa|ed25519|ecdsa)|env|key|pem|pfx|p12|sqlite3?|db)(?:$|[._~-])/i;

// A team folder holds a team's documents and no agent files. There only names
// that are a credential store, a key file, an environment file or a database
// are refused, so that "Key_Findings.pdf", "token-budget.xlsx" and
// "skills-matrix.xlsx" are ordinary files.
const secretFile = /^(?:credentials?|secrets?|tokens?|passwords?|api[-_]?keys?|auth|oauth|vault)(?:\.[a-z0-9]{1,5})?$|^id_(?:rsa|ed25519|ecdsa|dsa)(?:\.pub)?$|(?:^|\.)env(?:\.[\w-]+)?$|\.(?:pem|key|pfx|p12|p8|ppk|kdbx|jks|keystore|sqlite3?|db)$/i;

function safeName(name: string, team: boolean) {
  return name.length > 0 && Buffer.byteLength(name) <= 255 && name.trim() === name &&
    !name.startsWith(".") && !name.endsWith(".") && !/[\\/:*?"<>|\p{Cc}\p{Cf}\uFFFD]/u.test(name) &&
    !/%[0-9a-f]{2}/i.test(name) && !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name) &&
    (team ? !secretFile.test(name)
      : !managed.test(name) && !internal.test(name) && !config.test(name) && !sensitive.test(name));
}

function rootFor(user: GatewayUser, id: string) {
  if (crateId.test(id)) return { base: portalDataDir(), parts: ["flatcode-workspaces", "crates", id], perUser: false };
  if (id === "personal" && user.agentId) {
    const path = workspacePathFor(user.agentId);
    return { base: dirname(path), parts: [basename(path)], perUser: gatewayMode() === "per-user" };
  }
  const parts = id === "personal"
    ? ["personal", createHash("sha256").update(user.userId).digest("hex")]
    : ["shared", id]; // Only validated catalog IDs, never display names.
  return { base: portalDataDir(), parts: ["flatcode-workspaces", ...parts], perUser: false };
}

// The Linux control container has procfs. Pin each directory before using
// it as a parent. A realpath check followed by open(path) would let a gateway
// swap an already checked directory for a symlink in between the two calls.
const dirFlags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
const fdPath = (dir: FileHandle) => `/proc/self/fd/${dir.fd}`;
const errno = (err: unknown) => (err as NodeJS.ErrnoException)?.code;

async function directory(root: ReturnType<typeof rootFor>, folders: string[], create: boolean) {
  let dir = await open(root.base, dirFlags);
  try {
    // The supervisor owns the gateway registry directory and assigns each
    // agent's state directory to its Unix account. Never chown by user path.
    const owner = root.perUser ? await dir.stat() : null;
    const uid = owner?.uid ?? process.geteuid!();
    for (const part of [...root.parts, ...folders]) {
      const path = join(fdPath(dir), part);
      let created = false;
      if (create) {
        try {
          await mkdir(path, { mode: 0o700 });
          created = true;
        } catch (err) {
          if (errno(err) !== "EEXIST") throw err;
        }
      }
      const parent = dir;
      dir = await open(path, dirFlags);
      await parent.close();
      if (created && owner) await dir.chown(owner.uid, owner.gid);
      if ((await dir.stat()).uid !== uid) throw notFound();
    }
    return { dir, owner, uid };
  } catch (err) {
    await dir.close();
    throw err;
  }
}

function regular(file: Stats, uid: number) {
  return file.uid === uid && file.isFile() && file.nlink === 1;
}

async function list(dir: FileHandle, uid: number, folders: string[], team: boolean) {
  const files = [];
  let scanned = 0;
  for await (const entry of await opendir(fdPath(dir))) {
    if (++scanned > MAX_ENTRIES) {
      throw refused(413, "folder_too_large", "This folder has too many items to display. Try a smaller folder.");
    }
    const name = entry.name;
    const path = [...folders, name].join("/");
    if (!safeName(name, team) || folders.length >= MAX_PARTS || Buffer.byteLength(path) > MAX_PATH_BYTES) continue;
    let info;
    try {
      info = await lstat(join(fdPath(dir), name));
    } catch (err) {
      if (errno(err) === "ENOENT") continue; // The agent moved it during the listing.
      throw err;
    }
    const directory = info.isDirectory();
    if (directory ? info.uid !== uid : !regular(info, uid)) continue;
    files.push({ name, path, directory, size: directory ? 0 : info.size });
  }
  files.sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name));
  return Response.json({ files }, { headers: noStore });
}

async function download(dir: FileHandle, uid: number, name: string, head: boolean) {
  const file = await open(join(fdPath(dir), name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let streaming = false;
  try {
    const info = await file.stat();
    if (!regular(info, uid)) throw notFound();
    if (info.size > MAX_DOWNLOAD) throw refused(413, "file_too_large", "This file is too large to download.");
    const encoded = encodeURIComponent(name).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16)}`);
    const headers = {
      ...noStore,
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename="${name.replace(/[^\w. -]/g, "_")}"; filename*=UTF-8''${encoded}`,
      "Content-Length": String(info.size),
      "X-Content-Type-Options": "nosniff",
    };
    if (head || !info.size) return new Response(null, { headers });
    const stream = file.createReadStream({ end: info.size - 1 });
    const body = Readable.toWeb(stream, { strategy: { highWaterMark: 1 } });
    const response = new Response(body as ReadableStream<Uint8Array>, { headers });
    streaming = true; // createReadStream owns the handle, including on cancellation.
    return response;
  } finally {
    if (!streaming) await file.close();
  }
}

type Recheck = () => GatewayUser | Response;

async function upload(req: Request, user: GatewayUser, id: string, parts: string[], recheck: Recheck, privateDraft = false) {
  const length = req.headers.get("content-length");
  if (length !== null && !/^\d+$/.test(length)) return refused(400, "invalid_length", "Check the file size and try again.");
  if (Number(length) > MAX_UPLOAD) return tooLarge();
  if (/^multipart\//i.test(req.headers.get("content-type") ?? "")) {
    return refused(415, "invalid_upload", "Send one file at a time as the request body.");
  }

  const path = parts.join("/");
  const name = parts.pop()!;
  const root = rootFor(user, id);
  // Stage on the same volume, outside every workspace. In per-user mode the
  // agent also owns its state directory, so stage one level higher.
  const staging = root.perUser ? dirname(root.base) : root.base;
  const temp = join(staging, `.flatcode-upload-${randomUUID()}`);
  const file = await open(temp, "wx", 0o600);
  let size = 0;
  try {
    await req.body?.pipeTo(new WritableStream<Uint8Array>({
      async write(chunk) {
        size += chunk.byteLength;
        if (size > MAX_UPLOAD) throw tooLarge();
        await file.writeFile(chunk);
      },
    }), { signal: req.signal });
    if (req.signal.aborted || (length !== null && size !== Number(length))) {
      throw refused(400, "incomplete_upload", "The upload did not finish. Try again.");
    }
    const current = recheck();
    if (current instanceof Response) return current;
    const writable = (live: GatewayUser) => privateDraft
      ? id === "personal" && live.crateId === user.crateId && !!live.agentId && live.access.enabled
      : canAccess(live, id, true);
    if (current.userId !== user.userId || current.agentId !== user.agentId || !writable(current)) {
      return denied();
    }
    const { dir, owner } = await directory(root, parts, true);
    try {
      if (owner) await file.chown(owner.uid, owner.gid);
      const latest = recheck();
      if (latest instanceof Response) return latest;
      if (!isDeepStrictEqual(latest, user) || !writable(latest)) return denied();
      // link, unlike rename, cannot replace an existing entry, even when two
      // members drop the same name at once.
      await link(temp, join(fdPath(dir), name));
    } finally {
      await dir.close();
    }
  } finally {
    await Promise.all([file.close(), unlink(temp)]);
  }
  return Response.json({ file: { name, path, directory: false, size } }, { status: 201, headers: noStore });
}

// Trusted private renderers may create a new personal draft, not list, read
// or overwrite any personal files from a team workspace. No caller paths.
export async function savePdfDraft(user: GatewayUser, encoded: unknown, recheck: Recheck) {
  if (!user.crateId || !user.agentId || typeof encoded !== "string" || encoded.length > 699052) throw new Error("Invalid PDF draft");
  const pdf = Buffer.from(encoded, "base64");
  if (pdf.length > 512 * 1024 || pdf.toString("base64") !== encoded || pdf.subarray(0, 5).toString() !== "%PDF-" ||
      !pdf.subarray(-16).toString().trimEnd().endsWith("%%EOF")) throw new Error("Invalid PDF data");
  const name = `FlatClaw-Brief-${randomUUID()}.pdf`;
  const req = new Request("https://workspace.invalid/", { method: "POST", body: new Uint8Array(pdf) });
  const response = await upload(req, user, "personal", [name], recheck, true);
  if (response.status !== 201) throw new Error("Could not save draft");
  return name;
}

export async function workspaceResponse(req: Request, id?: string): Promise<Response> {
  const user = authorize(req);
  return user instanceof Response ? user : workspaceFiles(req, user, id);
}

function canAccess(user: GatewayUser, id: string, writing: boolean) {
  if (user.crateId && user.crateId !== id) return false;
  if (crateId.test(id)) {
    const mode = fileModeFor(user.userId, id);
    return mode === "write" || (!writing && mode === "read");
  }
  return user.keyId !== "portal" && workspaces(user).some(s => s.id === id);
}

export async function workspaceFiles(req: Request, user: GatewayUser, id?: string, browserCheck?: Recheck): Promise<Response> {
  try {
    if (id === undefined) {
      const groups = browserCheck || req.headers.get("x-flatclaw-flatcrates") === "1"
        ? cratesFor(user.userId).map(({ id, name, kind, files }) => ({ id, name, kind, files })) : [];
      return Response.json({ workspaces: [...workspaces(user), ...groups] }, { headers: noStore });
    }
    const writing = req.method === "POST";
    if (!canAccess(user, id, writing)) return denied();

    const query = new URL(req.url).searchParams;
    const path = query.get("path") ?? "";
    const parts = path ? path.split("/") : [];
    const reading = query.get("download") === "1";
    if (query.getAll("path").length > 1 || query.getAll("download").length > 1 || (writing && reading) ||
        ((writing || reading) && !path) || parts.length > MAX_PARTS || Buffer.byteLength(path) > MAX_PATH_BYTES) {
      return refused(400, "invalid_path", "Choose a valid file or folder name inside this workspace.");
    }
    const team = crateId.test(id);
    if (!parts.every(part => safeName(part, team))) {
      return refused(400, "invalid_path", "That file or folder name is not accepted here. Names of credential, key, database and agent settings files are reserved. Rename it and try again.");
    }
    if (writing) return await upload(req, user, id, parts, browserCheck ?? (() => user.keyId === "portal" ? user : authorize(req)));
    const name = reading ? parts.pop() : undefined;
    const location = await directory(rootFor(user, id), parts, false).catch(err => {
      if (!path && errno(err) === "ENOENT") return null; // No files yet.
      throw err;
    });
    if (!location) return Response.json({ files: [] }, { headers: noStore });
    const { dir, uid } = location;
    try {
      if (!name) return await list(dir, uid, parts, team);
      return await download(dir, uid, name, req.method === "HEAD");
    } finally {
      await dir.close();
    }
  } catch (err) {
    if (err instanceof Response) return err;
    switch (errno(err)) {
      case "EEXIST": return refused(409, "file_exists", "That name is already in use. Choose a different name.");
      case "ENOENT": case "ELOOP": case "ENOTDIR": case "EACCES": case "ENXIO": return notFound();
      case "EDQUOT": case "ENOSPC": return refused(507, "storage_full", "Storage is full. Ask your administrator.");
      default: return refused(500, "workspace_error", "The workspace is unavailable. Try again later.");
    }
  }
}
