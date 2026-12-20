"use strict";
// What Kilo's engine is told. Kilo's extension calls env() each time it starts the engine (the layer puts the call there).
const vscode = require("vscode");
const fs = require("fs");
const path = require("path");
const { createHash } = require("crypto");

const NOWHERE = "http://127.0.0.1:9"; // nothing listens there
const SOURCES = new Map([["primary", "Primary"], ["synthetic", "Synthetic"], ["sglang", "SGLang"]]);
const OFF = {
  KILO_TELEMETRY_LEVEL: "off", KILO_DISABLE_SHARE: "1", KILO_DISABLE_SESSION_INGEST: "1", KILO_DISABLE_PRESENCE: "1",
  KILO_DISABLE_AUTOUPDATE: "1", KILO_DISABLE_MODELS_FETCH: "1", KILO_MARKETPLACE_BASE_URL: NOWHERE, KILO_API_URL: NOWHERE,
  KILO_AI_GATEWAY_URL: NOWHERE, KILO_AUTO_ROUTING_URL: NOWHERE, KILO_SESSION_INGEST_URL: NOWHERE,
};
let at = null;

/** folder: ours alone, one for each window. database: FlatCode's own sessions, apart from those of a Kilo Code beside it. */
exports.prepare = ({ folder, database, relay, profile }) => { at = { folder, database, relay, profile }; };

exports.managerState = (root, original) => at.profile
  ? path.join(at.profile, "projects", createHash("sha256").update(root).digest("hex"), "agent-manager.json") : original;

// VS Code also remembers recent models, projects, approvals and open tabs outside the database.
exports.context = (context, profile) => {
  if (!profile) return context;
  const prefix = `profile.${profile}.`;
  const scoped = (store) => ({
    get: (key, fallback) => store.get(prefix + key, fallback),
    update: (key, value) => store.update(prefix + key, value),
    keys: () => store.keys().filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length)),
    setKeysForSync: () => {}, // profile state stays on this machine
  });
  return Object.create(context, { globalState: { value: scoped(context.globalState) }, workspaceState: { value: scoped(context.workspaceState) } });
};

/**
 * Writes what the engine reads last, after the user's and the project's own files, which stay as they are.
 * Without a session it holds only what is always so. `own` is what the user's own files say: the providers they switched
 * off, and the names of the MCP servers they added. True when something changed.
 */
exports.write = (session, own) => {
  at.company = Boolean(session);
  const config = session ? JSON.parse(JSON.stringify(session.config).replaceAll("${FLATCODE}", at.relay)) : {};
  if (session?.managed?.providers) {
    const gateway = config.provider.flatclaw;
    gateway.name = "FlatClaw Gateway";
    gateway.whitelist = Object.keys(gateway.models);
    for (const [id, model] of Object.entries(gateway.models)) {
      const source = SOURCES.get(session.modelSources?.[id]);
      if (source) model.name = `${model.name || id} (${source})`;
    }
  }
  config.$schema = "https://app.kilo.ai/config.json"; // without it the engine writes it into the file by itself
  config.share = "disabled";
  config.autoupdate = false;
  const disabled = session?.managed?.providers ? config.disabled_providers : own?.disabledProviders;
  config.disabled_providers = [...new Set(["kilo", ...(disabled ?? [])])];
  if (session?.managed?.mcp) for (const name of own?.mcp ?? []) if (!Object.hasOwn(config.mcp ?? {}, name)) config.mcp = { ...config.mcp, [name]: { enabled: false } };
  // The engine caches tools/list. A mode change can leave every MCP address unchanged.
  const revision = JSON.stringify([session?.workspaceRevision, session?.toolRevision]);
  let changed = revision !== at.revision;
  at.revision = revision;
  if (session?.instructions) {
    const file = path.join(at.folder, "instructions.md");
    if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== session.instructions) {
      fs.writeFileSync(file, session.instructions, { mode: 0o600 });
      changed = true;
    }
    config.instructions = [file, ...(config.instructions ?? [])];
  }
  const file = path.join(at.folder, "kilo.json"), text = JSON.stringify(config, null, 2);
  if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === text) return changed;
  fs.writeFileSync(file, text, { mode: 0o600 });
  return true;
};

/** The relay is on this computer, so a company proxy must not be asked for it. */
function noProxy() {
  const listed = vscode.workspace.getConfiguration("http").get("noProxy");
  const all = [...(Array.isArray(listed) ? listed : []), ...(process.env.NO_PROXY ?? process.env.no_proxy ?? "").split(","), "127.0.0.1"];
  const text = [...new Set(all.map((x) => x.trim()).filter(Boolean))].join(",");
  return { NO_PROXY: text, no_proxy: text };
}

exports.env = async (base) => ({ ...(await base), ...OFF, ...noProxy(), KILO_CONFIG_DIR: at.folder, KILO_DB: at.database,
  ...(at.profile && {
    XDG_DATA_HOME: path.join(at.profile, "data"), XDG_STATE_HOME: path.join(at.profile, "state"),
    XDG_CACHE_HOME: path.join(at.profile, "cache"), XDG_CONFIG_HOME: path.join(at.profile, "config"),
    HOME: at.profile, USERPROFILE: at.profile, APPDATA: path.join(at.profile, "config"),
    // These overrides are inherited independently of HOME, even after loading the Gateway rules.
    KILO_CONFIG: "", KILO_CONFIG_CONTENT: "", KILO_DISABLE_PROJECT_CONFIG: "1",
    KILO_AUTH_CONTENT: "", KILO_PERMISSION: "", KILO_TEST_HOME: at.profile, KILO_TEST_MANAGED_CONFIG_DIR: "",
  }),
});

exports.noMarketplace = () => vscode.window.showInformationMessage(at.company ? "Your administrator sets up skills and connections in FlatClaw." : "FlatCode has no marketplace. You can add connections and skills of your own on this page.");
