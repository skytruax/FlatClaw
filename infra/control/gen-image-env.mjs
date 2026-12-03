#!/usr/bin/env node
// Writes the environment file the control image loads at start: one line per MCP server that
// was built into the image, naming its entry file, plus any defaults a server declares.
//
//   node infra/control/gen-image-env.mjs <repo-root> <app-root> > flatclaw.env
//
//   <repo-root>  where mcp/public/* and mcp/private/* were built (the builder stage: /src)
//   <app-root>   where the image keeps them at run time (/app)
//
// The Portal finds a server through the variable its service plugin names (entryEnvVar in
// portal/lib/openclaw/services/<name>.plugin.ts). The rule that ties the two together:
//
//   mcp/<scope>/<dir>/   ->   FLATCLAW_<DIR>_MCP_ENTRY   (dir upper-cased, "-" becomes "_")
//
// and the value is the package's "main". A package may add a "flatclaw" block to its
// package.json when the rule does not fit or the server needs defaults in the image:
//
//   "flatclaw": {
//     "entryEnv": "FLATCLAW_SOMETHING_ELSE_MCP_ENTRY",   // override the variable's name
//     "entry": "dist/server.js",                          // override "main"
//     "env": { "FLATCLAW_EXAMPLE_DB": "/data/example/data.sqlite" }   // extra defaults
//   }
//
// So a repository that adds a server under mcp/private/ gets it wired into its image with no
// edit to the Dockerfile. start-control.sh exports only the names that are not already set, so
// a value set on the service at run time wins over a default from here.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const [repoRoot, appRoot] = process.argv.slice(2);
if (!repoRoot || !appRoot) {
  console.error("usage: gen-image-env.mjs <repo-root> <app-root>");
  process.exit(2);
}

const NAME = /^[A-Z][A-Z0-9_]*$/;
const lines = new Map(); // variable -> { value, from }
const set = (name, value, from) => {
  if (!NAME.test(name)) throw new Error(`${from}: "${name}" is not a valid variable name`);
  if (typeof value !== "string" || /[\r\n]/.test(value)) throw new Error(`${from}: the value of ${name} must be a one-line string`);
  const seen = lines.get(name);
  if (seen && seen.value !== value) throw new Error(`${name} is set twice with different values: by ${seen.from} and by ${from}`);
  lines.set(name, { value, from });
};

for (const scope of ["public", "private"]) {
  const scopeDir = path.join(repoRoot, "mcp", scope);
  if (!existsSync(scopeDir)) continue;
  for (const dir of readdirSync(scopeDir).sort()) {
    const pkgDir = path.join(scopeDir, dir);
    const pkgFile = path.join(pkgDir, "package.json");
    if (!statSync(pkgDir).isDirectory() || !existsSync(pkgFile)) continue;
    const pkg = JSON.parse(readFileSync(pkgFile, "utf8"));
    const extra = pkg.flatclaw ?? {};
    const from = `mcp/${scope}/${dir}/package.json`;
    const entry = extra.entry ?? pkg.main;
    if (!entry) throw new Error(`${from}: no "main" and no flatclaw.entry, so there is no entry file to point at`);
    if (!existsSync(path.join(pkgDir, entry))) throw new Error(`${from}: the entry file ${entry} does not exist (was the server built?)`);
    const entryEnv = extra.entryEnv ?? `FLATCLAW_${dir.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_MCP_ENTRY`;
    set(entryEnv, path.posix.join(appRoot, "mcp", scope, dir, entry), from);
    for (const [name, value] of Object.entries(extra.env ?? {})) set(name, String(value), from);
  }
}

process.stdout.write("# Written at build time by infra/control/gen-image-env.mjs. Do not edit.\n");
for (const [name, { value, from }] of [...lines].sort(([a], [b]) => a.localeCompare(b))) {
  process.stdout.write(`# ${from}\n${name}=${value}\n`);
}
