"use strict";
// The FlatClaw server this panel is connected to: its address, the key, and the rules it sends. CONTRACT.md, sections 1 to 3.
const { randomUUID } = require("crypto");

/** The server knows us and says no. `code` is one of the codes in CONTRACT.md, section 2. */
class Refused extends Error {
  constructor(status, error) { super(error?.message ?? `The server answered ${status}.`); this.status = status; this.code = error?.code ?? "refused"; }
}

/** What a person types, as an address we accept. */
function address(text) {
  const t = text.trim();
  const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) throw new Error("The address must start with https://");
  return url.origin;
}

class Server {
  #login = null;
  #etag = null;

  /** @param {import("vscode").ExtensionContext} context */
  constructor(context) {
    this.context = context;
    this.panel = context.extension.packageJSON.version;
  }

  async load() {
    const at = this.context.globalState.get("server"), key = await this.context.secrets.get("key");
    if (at && key) this.#login = this.#with(at, key);
  }

  #with(at, key) {
    let device = this.context.globalState.get("device");
    if (!device) void this.context.globalState.update("device", (device = randomUUID()));
    return { address: at, headers: { authorization: `Bearer ${key}`, "x-flatcode-panel": this.panel, "x-flatcode-device": device } };
  }

  login() { return this.#login; }

  /** The rules of the last visit, so that the panel opens while the server cannot be reached. They hold no secret. */
  remembered() { return this.context.globalState.get("session") ?? null; }

  async #ask(login, etag) {
    const res = await fetch(new URL("/api/flatcode/v1/session", login.address), { headers: { ...login.headers, ...(etag ? { "if-none-match": etag } : {}) }, redirect: "error", signal: AbortSignal.timeout(15_000) });
    if (res.status === 304) return null;
    const type = res.headers.get("content-type") ?? "";
    if (!type.includes("application/json")) throw new Error(`There is no FlatClaw server with FlatCode at this address (answer ${res.status}).`);
    const body = await res.json();
    if (!res.ok) throw new Refused(res.status, body.error);
    this.#etag = res.headers.get("etag");
    await this.context.globalState.update("session", body);
    return body;
  }

  /** Tries the address and the key, and keeps them only when the server accepts them. */
  async connect(text, key) {
    const login = this.#with(address(text), key.trim());
    const session = await this.#ask(login, null);
    await this.context.globalState.update("server", login.address);
    await this.context.secrets.store("key", key.trim());
    this.#login = login;
    return session;
  }

  /** The rules, or null when nothing changed since the last call. */
  async refresh() {
    if (!this.#login) return null;
    return this.#ask(this.#login, this.#etag);
  }

  async disconnect() {
    this.#login = this.#etag = null;
    await this.context.secrets.delete("key");
    await this.context.globalState.update("session", undefined);
  }
}

module.exports = { Server, Refused, address };
