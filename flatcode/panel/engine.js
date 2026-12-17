"use strict";
// What Kilo's engine is told. Kilo's extension calls env() each time it starts the engine (the layer puts the call there).
const vscode = require("vscode");
const fs = require("fs");
const path = require("path");

const NOWHERE = "http://127.0.0.1:9"; // nothing listens there
const OFF = {
  KILO_TELEMETRY_LEVEL: "off", KILO_DISABLE_SHARE: "1", KILO_DISABLE_SESSION_INGEST: "1", KILO_DISABLE_PRESENCE: "1",
  KILO_DISABLE_AUTOUPDATE: "1", KILO_DISABLE_MODELS_FETCH: "1", KILO_MARKETPLACE_BASE_URL: NOWHERE, KILO_API_URL: NOWHERE,
  KILO_AI_GATEWAY_URL: NOWHERE, KILO_AUTO_ROUTING_URL: NOWHERE, KILO_SESSION_INGEST_URL: NOWHERE,
};
let at = null;

/** folder: ours alone, one for each window. database: FlatCode's own sessions, apart from those of a Kilo Code beside it. */
exports.prepare = ({ folder, database, relay }) => { at = { folder, database, relay }; };

/**
 * Writes what the engine reads last, after the user's and the project's own files, which stay as they are.
 * Without a session it holds only what is always so. `own` is what the user's own files say: the providers they switched
 * off, and the names of the MCP servers they added. True when something changed.
 */
exports.write = (session, own) => {
  at.company = Boolean(session);
  const config = session ? JSON.parse(JSON.stringify(session.config).replaceAll("${FLATCODE}", at.relay)) : {};
  config.$schema = "https://app.kilo.ai/config.json"; // without it the engine writes it into the file by itself
  config.share = "disabled";
  config.autoupdate = false;
  config.disabled_providers = [...new Set(["kilo", ...(own?.disabledProviders ?? [])])];
  if (session?.managed?.mcp) for (const name of own?.mcp ?? []) if (!config.mcp?.[name]) config.mcp = { ...config.mcp, [name]: { enabled: false } };
  if (session?.instructions) {
    const file = path.join(at.folder, "instructions.md");
    fs.writeFileSync(file, session.instructions, { mode: 0o600 });
    config.instructions = [file, ...(config.instructions ?? [])];
  }
  const file = path.join(at.folder, "kilo.json"), text = JSON.stringify(config, null, 2);
  if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === text) return false;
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

exports.env = async (base) => ({ ...(await base), ...OFF, ...noProxy(), KILO_CONFIG_DIR: at.folder, KILO_DB: at.database });

exports.noMarketplace = () => vscode.window.showInformationMessage(at.company ? "Your administrator sets up skills and connections in FlatClaw." : "FlatCode has no marketplace. You can add connections and skills of your own on this page.");
