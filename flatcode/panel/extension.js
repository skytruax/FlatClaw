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
const modelTimer = require("./model-timer.js");
const files = require("./files.js");
const reasoning = require("./reasoning.js");

const EVERY = 5 * 60_000, AWAY = 10 * 60_000, QUIET = 10_000;
let stop = async () => {};

exports.activate = async (context) => {
  const store = context.globalState;
  let server = new Server(context), relay, timers, kilo, effort, switching = false, locked = false;
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "flatcode-"));
  // Whole conversations lie in these two folders, so they are for this person alone, also on a computer that many share.
  const data = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "flatcode");
  for (const dir of [context.globalStorageUri.fsPath, data]) { fs.mkdirSync(dir, { recursive: true }); fs.chmodSync(dir, 0o700); }

  let page = null, trouble = "", checked = 0, asking = null, waiting = null, pages = null, own = {};
  let session = null;
  try { session = await server.load(); }
  catch (e) {
    trouble = e instanceof Refused ? e.message : "Cannot verify the FlatClaw workspace. Reload to retry or reconnect to My files.";
    if (e.status === 401) await server.disconnect();
  }
  const bar = vscode.window.createStatusBarItem("flatcode.server", vscode.StatusBarAlignment.Right);
  Object.assign(bar, { name: "FlatClaw", command: "flatcode.server.menu" });

  async function show() {
    bar.text = `${trouble ? "$(warning)" : "$(plug)"} FlatClaw Gateway: ${server.workspace.name}`;
    bar.tooltip = trouble || (session ? `${session.server.name}, ${session.user.name}` : "");
    session ? bar.show() : bar.hide();
    await vscode.commands.executeCommand("setContext", "flatcode.server.hasReasoning", effort?.available() ?? false);
    // The first page: our connect page, until there is a server or the person has chosen a provider of their own.
    await vscode.commands.executeCommand("setContext", "flatcode.server.state", !locked && (session || (store.get("own") && !trouble)) ? "chat" : "connect");
    void page?.webview.postMessage({ message: trouble, address: store.get("server"), back: Boolean(session) });
  }

  /** Reads the rules again in the engine. It refuses while a session runs, so wait until no request was made for a while. */
  function apply() {
    if (locked || !engine.write(session, own)) return;
    clearTimeout(waiting);
    const go = async () => {
      if (locked) return;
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
    if (locked || !session || !server.login()) return Promise.resolve();
    return (asking ??= (async () => {
      checked = Date.now();
      try {
        const next = await server.refresh();
        if (locked) return;
        trouble = "";
        await (next ? use(next) : show());
      } catch (e) {
        if (locked) return;
        trouble = e instanceof Refused ? e.message : `The FlatClaw server cannot be reached (${e.cause?.code ?? e.message}).`;
        if (e instanceof Refused && [401, 403].includes(e.status)) {
          lock();
          if (e.status === 401) await server.disconnect();
          await store.update("own", undefined);
        }
        await show();
      }
    })().finally(() => { asking = null; }));
  }

  function lock() {
    if (locked) return;
    locked = true;
    clearTimeout(waiting);
    timers?.dispose();
    server.close();
    relay?.close();
    pages?.lock();
    session = null;
    bar.hide();
  }
  async function confirm(message) {
    return await vscode.window.showWarningMessage(message, { modal: true, detail: "This reloads VS Code, stops running chats and cancels model timers. Local project files do not change." }, "Reload Window") === "Reload Window";
  }
  async function reload() {
    lock();
    await vscode.commands.executeCommand("workbench.action.reloadWindow");
  }
  async function change(run) {
    if (switching) throw new Error("A FlatClaw change is already in progress.");
    switching = true;
    try { await run(); } finally { switching = false; }
  }
  function connect(address, key) {
    return change(async () => {
      const candidate = new Server(context);
      const next = await candidate.connect(address, key, (space) => !kilo || confirm(`Connect to FlatClaw Gateway in ${space.name}?`), pickWorkspace);
      if (kilo) return reload();
      server = candidate;
      trouble = "";
      session = next;
      await start();
      await use(next);
    });
  }
  function disconnect() {
    return change(async () => {
      if (kilo && !await confirm("Disconnect from FlatClaw Gateway?")) throw new Error("Disconnect canceled.");
      await server.disconnect();
      if (kilo) await reload();
    });
  }
  async function pickWorkspace(spaces, current) {
    const choices = spaces.map(({ id, name }) => ({ id, label: name,
      description: `${id === "personal" ? "Personal" : `Shared FlatCrate ${id.slice(-8)}`}${id === current ? " (current)" : ""}` }));
    const pick = await vscode.window.showQuickPick(choices, { title: "Choose a FlatClaw workspace for this project", matchOnDescription: true,
      placeHolder: "Files in a FlatCrate are shared. Chats stay private on this computer." });
    return pick?.id;
  }
  async function workspace() {
    if (!session) throw new Error("Connect to FlatClaw Gateway first.");
    const spaces = await server.workspaces();
    const id = await pickWorkspace(spaces, server.workspace.id);
    if (!id || id === server.workspace.id) return;
    if (!await confirm(`Switch to ${spaces.find((w) => w.id === id).name}?`)) return;
    await server.select(id);
    await reload();
  }
  const managed = (run) => async () => {
    try { await run(); }
    catch (e) {
      void vscode.window.showErrorMessage(e.message);
      if (e instanceof Refused && [401, 403].includes(e.status)) await refresh();
    }
  };
  const switchWorkspace = managed(() => change(workspace));
  const browse = managed(() => files.browse(vscode.window, server));
  const chooseReasoning = managed(() => effort?.choose(vscode.window));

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
            if (!session) {
              if (switching) return;
              await server.disconnect();
              await store.update("own", true);
              if (locked) return reload();
              await start();
            }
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
    vscode.commands.registerCommand("flatcode.server.workspace", switchWorkspace),
    vscode.commands.registerCommand("flatcode.server.files", browse),
    vscode.commands.registerCommand("flatcode.server.reasoning", chooseReasoning),
    vscode.commands.registerCommand("flatcode.server.menu", async () => {
      const items = [
        { label: "$(arrow-swap) Switch FlatClaw workspace", run: switchWorkspace },
        { label: "$(folder-opened) Browse FlatClaw files", run: browse },
        ...(effort?.available() ? [{ label: "$(settings-gear) Set FlatClaw reasoning", run: chooseReasoning }] : []),
        { label: "$(link-external) Manage connections", run: () => server.origin && vscode.env.openExternal(vscode.Uri.parse(`${server.origin}/me/flatcrates`)) },
        { label: "$(check-all) Open my approvals", run: () => server.origin && vscode.env.openExternal(vscode.Uri.parse(`${server.origin}/me/approvals`)) },
        { label: "$(refresh) Read the rules again", run: refresh },
        { label: "$(key) Use another server or key", run: () => vscode.commands.executeCommand("flatcode.server.connect") },
        { label: "$(debug-disconnect) Disconnect", run: disconnect },
      ];
      const pick = await vscode.window.showQuickPick(session ? items : items.slice(-2, -1), { title: trouble || (session ? `${session.server.name}, ${session.user.name}` : "FlatClaw") });
      await pick?.run();
    }),
    vscode.window.onDidChangeWindowState((w) => { if (w.focused && Date.now() - checked > AWAY) void refresh(); }),
  );

  // Do not start a standalone engine and then feed it managed credentials or vice versa.
  async function start() {
    if (kilo) return;
    const profile = session ? path.join(context.globalStorageUri.fsPath, "profiles", server.profile) : undefined;
    if (profile) fs.mkdirSync(profile, { recursive: true, mode: 0o700 });
    const scoped = engine.context(context, server.profile);
    if (profile) effort = reasoning.create(scoped.globalState, () => session);
    relay = await startRelay(server, () => void refresh(), effort);
    engine.prepare({ folder, profile, database: path.join(profile ?? context.globalStorageUri.fsPath, "sessions.db"), relay: relay.url });
    timers = modelTimer.create({
      client: () => engine.client(),
      managed: () => session?.managed?.providers ? session.config.provider.flatclaw.models : null,
      notify: (message, failed) => void (failed ? vscode.window.showWarningMessage(message) : vscode.window.showInformationMessage(message)),
    });
    context.subscriptions.push(timers);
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
    }, display.create(store, (text) => void vscode.window.showErrorMessage(text), server.profile), timers);
    engine.write(session, own);
    kilo = require("../dist/extension.js");
    await kilo.activate(scoped);
  }

  const timer = setInterval(refresh, EVERY);
  stop = async () => { clearInterval(timer); clearTimeout(waiting); timers?.dispose(); server.close(); if (!locked) relay?.close(); await kilo?.deactivate?.(); fs.rmSync(folder, { recursive: true, force: true }); };
  if (session || (store.get("own") && !trouble)) await start();
  await show();
};

exports.deactivate = () => stop();
