// What the panel does at its start, without VS Code: asks the server for the rules, opens the relay, starts the engine.
// For testing a server from the command line. The engine is bin/kilo inside a FlatCode package.
//
//   FLATCODE_SERVER=http://localhost:4200 FLATCODE_KEY=... node connect.mjs <engine> run --auto "List the open orders."
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
const { startRelay } = createRequire(import.meta.url)("../panel/relay.js");

const { FLATCODE_SERVER: address, FLATCODE_KEY: key, ...env } = process.env; // the engine must not inherit the key
const login = { address, headers: { authorization: `Bearer ${key}`, "x-flatcode-panel": "7.9.3", "x-flatcode-device": randomUUID() } };
const r = await fetch(new URL("/api/flatcode/v1/session", address), { headers: login.headers, redirect: "error", signal: AbortSignal.timeout(15_000) });
if (!r.ok) { console.error(`${r.status}: ${(await r.json()).error?.message}`); process.exit(1); }
const session = await r.json(), relay = await startRelay({ login: () => login }, (status) => console.error(`the server answered ${status}`));
const folder = mkdtempSync(join(tmpdir(), "flatcode-"));
writeFileSync(join(folder, "instructions.md"), session.instructions ?? "");
writeFileSync(join(folder, "kilo.json"), JSON.stringify({ ...JSON.parse(JSON.stringify(session.config).replaceAll("${FLATCODE}", relay.url)), instructions: [join(folder, "instructions.md")] }));
console.error(`connected to ${session.server.name} as ${session.user.name}`);
const [engine, ...args] = process.argv.slice(2);
spawn(engine, args, { stdio: "inherit", env: { ...env, KILO_CONFIG_DIR: folder, KILO_TELEMETRY_LEVEL: "off", KILO_DISABLE_SHARE: "1", KILO_DISABLE_SESSION_INGEST: "1", KILO_DISABLE_PRESENCE: "1", KILO_DISABLE_MODELS_FETCH: "1", KILO_API_URL: "http://127.0.0.1:9", KILO_AI_GATEWAY_URL: "http://127.0.0.1:9" } })
  .on("exit", (code) => { relay.close(); rmSync(folder, { recursive: true, force: true }); process.exit(code ?? 1); });
