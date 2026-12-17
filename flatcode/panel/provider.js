"use strict";
// FlatClaw as one of the providers, and the settings that FlatClaw manages once it is chosen.
//
// Kilo's pages and Kilo's extension talk in messages. This file stands between them. It adds FlatClaw to the list of
// providers, takes over when a person connects or disconnects it, and refuses changes to what the administrator manages.
// Nothing in Kilo's code is changed for this. The message names used here are Kilo's; the panel tests notice when they change.
const ID = "flatclaw";
const METADATA = { icon: "synthetic", priority: -1, noteKey: "Your company's models, connections and rules" }; // -1 puts it above the providers Kilo lists first
const HIDDEN = ["kilo", "anaconda-desktop"]; // Kilo's own service, and that of its owner
const ENTRY = { id: ID, name: "FlatClaw", source: "custom", env: [], options: {}, models: {}, metadata: METADATA };
const METHOD = { type: "api", label: "FlatClaw server", prompts: [{ type: "text", key: "address", message: "Server address", placeholder: "https://" }] };

/** The parts of the configuration a server can manage, by the name it uses in `managed` (CONTRACT.md, section 3). */
const PARTS = {
  providers: ["provider", "enabled_providers", "disabled_providers"],
  mcp: ["mcp"],
  rules: ["permission", "instructions", "experimental", "compaction"],
};

/**
 * @param {typeof import("vscode").window} window
 * @param {{ session(): any, connect(address: string, key: string): Promise<void>, disconnect(): Promise<void>, own(config: any): void, say(text: string): void }} flatclaw
 * @param {(webview: import("vscode").Webview, owner: import("vscode").WebviewView | import("vscode").WebviewPanel) => void} [enhance]
 */
exports.install = (window, flatclaw, enhance) => {
  const managed = (part) => flatclaw.session()?.managed?.[part] === true;
  const sentence = () => `${flatclaw.session().server.name} manages this in FlatClaw. Ask your administrator.`;

  /** From the extension to a page. */
  function toPage(m) {
    if (m?.type === "providersLoaded") {
      const providers = Object.fromEntries(Object.entries(m.providers ?? {}).filter(([id]) => !HIDDEN.includes(id))), there = providers[ID];
      providers[ID] = there ? { ...there, metadata: METADATA } : ENTRY;
      return { ...m, providers, authMethods: { ...m.authMethods, [ID]: [METHOD] } };
    }
    if (m?.type === "configLoaded" || m?.type === "configUpdated") flatclaw.own(m);
    // Kilo's pages know "managed" for the switch that answers every question with yes, and need no choice of style then.
    if (m?.type === "autoApproveState" && managed("rules")) return { ...m, active: false, unrestricted: false, blocked: "managed" };
    if (m?.type === "workStyleLoaded" && m.style === "unset" && managed("rules")) return { ...m, style: "skipped" };
    return m;
  }

  /** From a page to the extension. True when it has been answered here. */
  function fromPage(m, answer) {
    const about = { requestId: m?.requestId, providerID: m?.providerID };
    if (m?.type === "connectProvider" && m.providerID === ID) {
      flatclaw.connect(m.metadata?.address ?? "", m.apiKey ?? "").then(
        () => answer({ type: "providerConnected", ...about }),
        (e) => answer({ type: "providerActionError", action: "connect", message: e.message, ...about }),
      );
      return true;
    }
    if (m?.type === "disconnectProvider" && m.providerID === ID) {
      flatclaw.disconnect().then(
        () => answer({ type: "providerDisconnected", ...about }),
        (e) => answer({ type: "providerActionError", action: "disconnect", message: e.message, ...about }),
      );
      return true;
    }
    if (["connectProvider", "disconnectProvider", "saveCustomProvider", "authorizeProviderOAuth"].includes(m?.type) && managed("providers")) {
      answer({ type: "providerActionError", action: m.type === "disconnectProvider" ? "disconnect" : "connect", message: sentence(), ...about });
      return true;
    }
    if (m?.type === "updateConfig") {
      const keys = new Set([...Object.keys(m.config ?? {}), ...Object.keys(m.projectConfig ?? {}), ...[...(m.globalUnset ?? []), ...(m.projectUnset ?? [])].map((path) => path[0])]);
      if (!Object.entries(PARTS).some(([part, names]) => managed(part) && names.some((n) => keys.has(n)))) return false;
      flatclaw.say(sentence());
      answer({ type: "configUpdateFailed", message: sentence(), ...(m.requestId === undefined ? {} : { requestId: m.requestId }) });
      return true;
    }
    if ((m?.type === "removeMcp" && managed("mcp")) || (["toggleAutoApprove", "applyWorkStyle", "setWorkStyle"].includes(m?.type) && managed("rules"))) { flatclaw.say(sentence()); return true; }
    return false;
  }

  const pages = new Set();
  function between(webview, owner) {
    enhance?.(webview, owner);
    const post = webview.postMessage.bind(webview), listen = webview.onDidReceiveMessage;
    webview.postMessage = (m) => post(toPage(m));
    webview.onDidReceiveMessage = (listener, self, disposables) => {
      const hear = (m) => listener.call(self, m), end = listen((m) => { if (!fromPage(m, post)) return hear(m); });
      const both = { dispose() { pages.delete(hear); end.dispose(); } };
      pages.add(hear);
      disposables?.push(both);
      return both;
    };
  }

  const view = window.registerWebviewViewProvider, panel = window.createWebviewPanel, serializer = window.registerWebviewPanelSerializer;
  window.registerWebviewViewProvider = (id, provider, options) =>
    view.call(window, id, { resolveWebviewView: (v, context, token) => { between(v.webview, v); return provider.resolveWebviewView(v, context, token); } }, options);
  window.createWebviewPanel = (...args) => { const p = panel.apply(window, args); between(p.webview, p); return p; };
  window.registerWebviewPanelSerializer = (type, s) => serializer.call(window, type, { deserializeWebviewPanel: (p, state) => { between(p.webview, p); return s.deserializeWebviewPanel(p, state); } });
  /** Asks Kilo's extension something in the name of every open page, for example for the state of the connections. */
  return { ask: (type) => { for (const hear of [...pages]) void hear({ type }); } };
};
