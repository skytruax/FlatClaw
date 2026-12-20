"use strict";
// The FlatClaw server this panel is connected to: its address, the key, and the rules it sends. CONTRACT.md, sections 1 to 3.
const { createHash, randomUUID } = require("crypto");
const hash = (...parts) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const personal = { id: "personal", name: "My files" };
const crate = /^crate-[0-9a-f]{32}$/;

/** The server knows us and says no. `code` is one of the codes in CONTRACT.md, section 2. */
class Refused extends Error {
  constructor(status, error) { super(error?.message ?? `The server answered ${status}.`); this.status = status; this.code = error?.code ?? "refused"; }
}

/** What a person types, as an address we accept. */
function address(text) {
  const t = text.trim();
  const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`);
  if (url.username || url.password) throw new Error("Use the Portal address without sign-in details.");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) throw new Error("The address must start with https://");
  return url.origin;
}

class Server {
  #login = null;
  #etag = null;
  #account;
  #workspace = personal;
  #stop = new AbortController();

  /** @param {import("vscode").ExtensionContext} context */
  constructor(context) {
    this.context = context;
    this.panel = context.extension.packageJSON.version;
  }

  async load() {
    // Older panels cached one unscoped policy. Never bootstrap from it, even offline.
    if (this.context.globalState.get("session")) await this.context.globalState.update("session", undefined);
    const saved = await this.context.secrets.get("key");
    if (!saved) return null;
    const { origin, key } = saved.startsWith("{") ? JSON.parse(saved) : { origin: this.context.globalState.get("server"), key: saved };
    const login = this.#with(address(origin), key);
    const first = await this.#ask(login, personal);
    const account = this.#identity(login, first.body);
    const id = this.context.workspaceState?.get(`workspace.${account}`) ?? personal.id;
    if (id === personal.id) return this.#use(login, personal, first);
    const space = await this.#listed(login, id);
    const result = await this.#ask(login, space);
    if (account !== this.#identity(login, result.body)) throw new Error("FlatClaw account changed. Reconnect to continue.");
    return this.#use(login, space, result);
  }

  #with(at, key) {
    if (!key || /[^\x21-\x7e]/.test(key)) throw new Error("Enter a valid device key.");
    let device = this.context.globalState.get("device");
    if (!device) void this.context.globalState.update("device", (device = randomUUID()));
    return { address: at, headers: { authorization: `Bearer ${key}`, "x-flatcode-panel": this.panel, "x-flatcode-device": device } };
  }

  get workspace() { return this.#workspace; }
  get origin() { return this.#login?.address; }
  get profile() { return this.#account && hash(this.#account, this.workspace.id); }
  login() { return this.#login && this.#scoped(this.#login, this.workspace); }

  #identity(login, body) {
    // A legacy Gateway has no user ID. Keep that profile private to this device key, not a display name.
    const id = body.user?.id;
    if (id !== undefined && (typeof id !== "string" || !/^[0-9a-f]{64}$/.test(id))) throw new Error("Invalid FlatClaw account.");
    return hash(login.address, id ? "user" : "legacy", id ?? login.headers.authorization);
  }

  #scoped(login, space) {
    if (space.id === personal.id) return login;
    return { ...login, headers: { ...login.headers, "x-flatclaw-workspace": space.id } };
  }

  async #request(login, route, headers = {}, body) {
    const signal = AbortSignal.any([this.#stop.signal, AbortSignal.timeout(body || route.includes("download=1") ? 180_000 : 15_000)]);
    const res = await fetch(new URL(`/api/flatcode/v1/${route}`, login.address), {
      headers: { ...login.headers, ...headers }, redirect: "error", signal, method: body ? "POST" : "GET", body,
    });
    if (res.status === 304) return res;
    if (!res.headers.get("content-type")?.includes("application/json") && !(res.ok && route.includes("download=1"))) {
      throw new Error(`There is no FlatClaw server with FlatCode at this address (answer ${res.status}).`);
    }
    if (!res.ok) throw new Refused(res.status, (await res.json()).error);
    return res;
  }

  async #ask(login, space, etag) {
    const res = await this.#request(this.#scoped(login, space), "session", etag ? { "if-none-match": etag } : {});
    if (etag && res.status === 304) return null;
    const body = await res.json();
    if ((body.workspaceId ?? "personal") !== space.id || (space.id !== "personal" && !body.user?.id)) {
      throw new Refused(403, { message: "FlatClaw did not confirm the selected workspace. Reconnect to continue." });
    }
    // A Gateway connection is always a relay endpoint, never a direct URL or a local command.
    if (body.managed?.mcp) for (const [name, entry] of Object.entries(body.config?.mcp ?? {})) {
      if (!/^[\w-]+$/.test(name) || entry?.type !== "remote" || entry.url !== "${FLATCODE}/mcp/" + name ||
          entry.oauth !== false || entry.command || entry.headers || entry.environment) {
        throw new Refused(403, { message: "FlatClaw returned an invalid managed connection. Ask your administrator." });
      }
    }
    return { body, etag: res.headers.get("etag") };
  }

  #use(login, space, result) {
    this.#account = this.#identity(login, result.body);
    this.#login = login;
    this.#workspace = space;
    this.#etag = result.etag;
    return result.body;
  }

  /** Tries the address and the key, and keeps them only when the server accepts them. */
  async connect(text, key, confirm = async () => true, choose) {
    const login = this.#with(address(text), key.trim());
    const first = await this.#ask(login, personal);
    const account = this.#identity(login, first.body);
    const preference = `workspace.${account}`;
    let space = personal;
    // Only interactive sign-in discovers teams. A legacy session cannot confirm a team identity.
    if (choose && first.body.user?.id) {
      const teams = (await this.workspaces(login)).filter((w) => w.id !== personal.id);
      if (teams.length) {
        const choices = [personal, ...teams];
        const id = await choose(choices, this.context.workspaceState?.get(preference));
        space = choices.find((w) => w.id === id);
        if (!space) throw new Error("Connection canceled.");
      }
    }
    if (!await confirm(space)) throw new Error("Connection canceled.");
    const result = space === personal ? first : await this.#ask(login, space);
    if (this.#identity(login, result.body) !== account) throw new Refused(403, { message: "FlatClaw account changed. Reconnect to continue." });
    await this.context.workspaceState?.update(preference, space === personal ? undefined : space.id);
    // Store the key and its destination atomically, even with several VS Code windows.
    await this.context.secrets.store("key", JSON.stringify({ origin: login.address, key: key.trim() }));
    await this.context.globalState.update("server", login.address);
    return this.#use(login, space, result);
  }

  /** The rules, or null when nothing changed since the last call. */
  async refresh() {
    if (!this.#login) return null;
    const login = this.#login;
    const etag = this.#etag;
    this.#etag = null;
    const result = await this.#ask(login, this.workspace, etag);
    if (login !== this.#login) return null;
    if (result && this.#identity(login, result.body) !== this.#account) throw new Refused(403, { message: "FlatClaw account changed. Reconnect to continue." });
    this.#etag = result ? result.etag : etag;
    return result?.body ?? null;
  }

  async workspaces(login = this.#login) {
    const res = await this.#request(login, "workspaces", { "x-flatclaw-flatcrates": "1" });
    const { workspaces } = await res.json();
    return workspaces.filter((w) => w?.id === "personal" || (w?.kind === "flatcrate" && typeof w.id === "string" && crate.test(w.id)
      && typeof w.name === "string" && w.name.trim())).map((w) => w.id === "personal" ? personal : { id: w.id, name: w.name });
  }

  async #listed(login, id) {
    const space = (await this.workspaces(login)).find((w) => w.id === id);
    if (!space) throw new Refused(403, { message: "Workspace unavailable. Reconnect to open My files." });
    return space;
  }

  // Stage only a preference. Never retarget an engine or relay that has already seen a conversation.
  async select(id) {
    const login = this.#login;
    const space = await this.#listed(login, id);
    const result = await this.#ask(login, space);
    if (login !== this.#login || this.#identity(login, result.body) !== this.#account) throw new Error("FlatClaw account changed.");
    await this.context.workspaceState.update(`workspace.${this.#account}`, space.id);
  }

  file(path, download = false, bytes) {
    if (!this.#login) throw new Error("Connect to FlatClaw Gateway first.");
    if (typeof path !== "string" || (path && path.split("/").some((part) => !part || part === "." || part === ".." || /[\\\x00-\x1f]/.test(part)))) throw new Error("Invalid workspace path.");
    const query = new URLSearchParams({ path, ...(download ? { download: "1" } : {}) });
    return this.#request(this.#login, `workspaces/${this.workspace.id}?${query}`, bytes ? { "content-type": "application/octet-stream" } : {}, bytes);
  }

  close() {
    this.#stop.abort();
    this.#login = this.#etag = null;
  }

  async disconnect() {
    this.close();
    await this.context.secrets.delete("key");
    await this.context.globalState.update("session", undefined);
  }
}

module.exports = { Server, Refused, address };
