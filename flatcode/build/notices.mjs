// Collects the license texts of every library that goes into the panel and the engine.
//
//   node build/notices.mjs <checkout of Kilo, after its installation> <output file>
//
// It starts from the two programs, follows what they need at run time, and writes each text once with the names of the
// libraries it belongs to. A library without a text of its own is listed with the license it names.
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const [root, out] = process.argv.slice(2);
const seen = new Map(), texts = new Map(), bare = [], missing = new Set();
const read = (folder) => JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));

/** Where Node would find a library, seen from a folder. */
function find(name, from) {
  for (let at = from; ; at = dirname(at)) {
    const folder = join(at, "node_modules", name);
    if (existsSync(join(folder, "package.json"))) return realpathSync(folder);
    if (at === dirname(at)) return null;
  }
}

function visit(folder) {
  const p = read(folder), key = `${p.name}@${p.version}`;
  if (seen.has(key)) return;
  seen.set(key, p);
  const own = !folder.includes("node_modules"); // a part of Kilo itself, covered by Kilo's license
  if (!own) {
    const files = readdirSync(folder).filter((f) => /^(licen[cs]e|copying|notice|unlicense)/i.test(f) && !/\.(js|ts|json)$/i.test(f)).sort();
    const license = typeof p.license === "string" ? p.license : (p.license?.type ?? p.licenses?.map((l) => l.type).join(" or ") ?? "not named");
    if (!files.length) bare.push(`${key}: ${license}${p.repository ? `, ${typeof p.repository === "string" ? p.repository : p.repository.url}` : ""}`);
    for (const f of files) {
      const text = readFileSync(join(folder, f), "utf8").replace(/\r/g, "").trim();
      texts.set(text, [...(texts.get(text) ?? []), key]);
    }
  }
  for (const name of Object.keys({ ...p.dependencies, ...p.optionalDependencies })) {
    const next = find(name, folder);
    if (next) visit(next); else missing.add(name); // libraries for other operating systems are not installed
  }
}

for (const program of ["packages/kilo-vscode", "packages/opencode"]) visit(realpathSync(join(root, program)));
if (texts.size < 50) throw new Error(`only ${texts.size} license texts found. The installation is not complete, or Kilo has changed its folders.`);

const line = "=".repeat(100);
const parts = [...texts].map(([text, names]) => ({ names: [...new Set(names)].sort(), text })).sort((a, b) => a.names[0].localeCompare(b.names[0]));
writeFileSync(out, [
  "Software from other people in this package, with its licenses.\nSee also LICENSE.txt, NOTICE.md and the folder bin/licenses.\n",
  ...parts.map(({ names, text }) => `${line}\n${names.join("\n")}\n${line}\n\n${text}\n`),
  `${line}\nWithout a license text of their own, under the license they name\n${line}\n\n${bare.sort().join("\n")}\n`,
].join("\n"));
console.log(`${seen.size} libraries, ${texts.size} license texts, ${bare.length} without a text, ${missing.size} not installed here`);
