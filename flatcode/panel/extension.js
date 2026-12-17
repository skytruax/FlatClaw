"use strict";
// FlatCode's entry file. VS Code starts this file, and it starts Kilo's extension.
//
// FlatCode works with any provider. When FlatClaw is the one, the models, the connections and the rules come from the
// FlatClaw server, and the person's own settings wait untouched until they disconnect.
const vscode = require("vscode");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { randomBytes } = require("crypto");
const { startRelay } = require("./relay.js");
const { Server, Refused } = require("./server.js");
const engine = require("./engine.js");
const provider = require("./provider.js");
const display = require("./display.js");

const EVERY = 5 * 60_000, AWAY = 10 * 60_000, QUIET = 10_000;
let stop = async () => {};

exports.activate = async (context) => {
  const store = context.globalState, server = new Server(context);
  await server.load();
  const relay = await startRelay(server, () => void refresh());
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "flatcode-"));
  // Whole conversations lie in these two folders, so they are for this person alone, also on a computer that many share.
  const data = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "flatcode");
  for (const dir of [context.globalStorageUri.fsPath, data]) { fs.mkdirSync(dir, { recursive: true }); fs.chmodSync(dir, 0o700); }
  engine.prepare({ folder, database: path.join(context.globalStorageUri.fsPath, "sessions.db"), relay: relay.url });

  let page = null, trouble = "", checked = 0, asking = null, waiting = null, pages = null, own = {};
  let session = server.login() ? server.remembered() : null;
  const bar = vscode.window.createStatusBarItem("flatcode.server", vscode.StatusBarAlignment.Right);
  Object.assign(bar, { name: "FlatClaw", command: "flatcode.server.menu" });

  async function show() {
    bar.text = `${trouble ? "$(warning)" : "$(plug)"} FlatClaw`;
    bar.tooltip = trouble || (session ? `${session.server.name}, ${session.user.name}` : "");
    session ? bar.show() : bar.hide();
    // The first page: our connect page, until there is a server or the person has chosen a provider of their own.
    await vscode.commands.executeCommand("setContext", "flatcode.server.state", session || store.get("own") ? "chat" : "connect");
    void page?.webview.postMessage({ message: trouble, address: store.get("server"), back: Boolean(session) });
  }

  /** Reads the rules again in the engine. It refuses while a session runs, so wait until no request was made for a while. */
  function apply() {
    if (!engine.write(session, own)) return;
    clearTimeout(waiting);
    const go = async () => {
      if (relay.quiet() <= QUIET) { waiting = setTimeout(go, 2_000); return; }
      try { await vscode.commands.executeCommand("flatcode.reload"); } catch (e) { console.error("[FlatCode] the engine did not read its rules again:", e); }
      // The open pages do not ask for these again by themselves.
      waiting = setTimeout(() => { for (const question of ["requestMcpStatus", "requestWorkStyle", "requestAutoApproveState"]) pages?.ask(question); }, 5_000);
    };
    waiting = setTimeout(go, 0);
  }

  async function use(next) {
    session = next;
    apply();
    await show();
    if (next?.notice && store.get("notice") !== next.notice) {
      await store.update("notice", next.notice);
      void vscode.window.showInformationMessage(next.notice);
    }
  }

  /** Asks the server for the rules. One question at a time. */
  function refresh() {
    if (!server.login()) return Promise.resolve();
    return (asking ??= (async () => {
      checked = Date.now();
      try {
        const next = await server.refresh();
        trouble = "";
        await (next ? use(next) : show());
      } catch (e) {
        console.error("[FlatCode]", e);
        trouble = e instanceof Refused ? e.message : `The FlatClaw server cannot be reached (${e.cause?.code ?? e.message}).`;
        if (e instanceof Refused && e.status === 401) { await server.disconnect(); await store.update("own", undefined); await use(null); }
        else await show();
      }
    })().finally(() => { asking = null; }));
  }

  async function connect(address, key) {
    trouble = "";
    try { await use(await server.connect(address, key)); }
    catch (e) { console.error("[FlatCode]", e); throw e.cause?.code ? new Error(`The server cannot be reached (${e.cause.code}).`, { cause: e }) : e; }
  }
  async function disconnect() { await server.disconnect(); trouble = ""; await use(null); }

  context.subscriptions.push(
    bar,
    vscode.window.registerWebviewViewProvider("flatcode.server.connect", {
      resolveWebviewView(view) {
        page = view;
        view.onDidDispose(() => { page = null; });
        view.webview.options = { enableScripts: true, localResourceRoots: [] };
        view.webview.onDidReceiveMessage(async (m) => {
          if (m.type === "ready") return show();
          if (m.type === "own") {
            trouble = "";
            if (!session) await store.update("own", true);
            await show();
            // Without a company's server the first thing a person needs is a provider.
            if (!session) await vscode.commands.executeCommand("flatcode.settingsButtonClicked", "providers");
            return;
          }
          try { await connect(m.address, m.key); } catch (e) { trouble = e.message; await show(); }
        });
        view.webview.html = fs.readFileSync(path.join(__dirname, "connect.html"), "utf8").replaceAll("NONCE", randomBytes(16).toString("base64url"));
      },
    }),
    vscode.commands.registerCommand("flatcode.server.connect", async () => {
      await vscode.commands.executeCommand("setContext", "flatcode.server.state", "connect");
      await vscode.commands.executeCommand("flatcode.server.connect.focus");
    }),
    vscode.commands.registerCommand("flatcode.server.disconnect", disconnect),
    vscode.commands.registerCommand("flatcode.server.refresh", refresh),
    vscode.commands.registerCommand("flatcode.server.menu", async () => {
      const items = [
        { label: "$(check-all) Open my approvals", run: () => vscode.env.openExternal(vscode.Uri.parse(session.server.approvalsUrl)) },
        { label: "$(refresh) Read the rules again", run: refresh },
        { label: "$(key) Use another server or key", run: () => vscode.commands.executeCommand("flatcode.server.connect") },
        { label: "$(debug-disconnect) Disconnect", run: disconnect },
      ];
      const pick = await vscode.window.showQuickPick(session ? items : items.slice(2, 3), { title: trouble || (session ? `${session.server.name}, ${session.user.name}` : "FlatClaw") });
      await pick?.run();
    }),
    vscode.window.onDidChangeWindowState((w) => { if (w.focused && Date.now() - checked > AWAY) void refresh(); }),
  );

  // From here on, the pages that are opened are Kilo's.
  pages = provider.install(vscode.window, {
    session: () => session,
    connect,
    disconnect,
    say: (text) => void vscode.window.showInformationMessage(text),
    own(m) {
      const servers = [m.globalConfig, m.projectConfig, m.workspaceConfig, m.config].flatMap((c) => Object.keys(c?.mcp ?? {}));
      own = { disabledProviders: [...(m.globalConfig?.disabled_providers ?? [])].sort(), mcp: [...new Set(servers)].filter((n) => !session?.config.mcp?.[n]).sort() };
      apply();
    },
  }, display.create(store, (text) => void vscode.window.showErrorMessage(text)));
  engine.write(session, own);
  const kilo = require("../dist/extension.js");
  await kilo.activate(context);

  const timer = setInterval(refresh, EVERY);
  stop = async () => { clearInterval(timer); clearTimeout(waiting); relay.close(); await kilo.deactivate?.(); fs.rmSync(folder, { recursive: true, force: true }); };
  await show();
  void refresh();
};

exports.deactivate = () => stop();
