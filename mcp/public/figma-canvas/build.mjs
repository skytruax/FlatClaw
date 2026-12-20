// Admin: node build.mjs https://portal.example.org <numeric-plugin-id>
// Use the ID issued by Figma for your development plugin. Distribute only
// within your organization and import dist/manifest.json, not the template.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export async function build(origin, id) {
  if (!/^https:\/\/[a-z0-9.-]+(?::\d{1,5})?$/.test(origin) || new URL(origin).origin !== origin ||
      !/^[1-9][0-9]{0,24}$/.test(id)) {
    throw new Error("Specify the exact HTTPS Portal origin and numeric Figma plugin ID.");
  }
  const read = name => readFile(new URL(name, import.meta.url), "utf8");
  const manifest = JSON.parse(await read("manifest.json"));
  const endpoint = `${origin}/api/portal/me/figma-canvas/bridge`;
  manifest.id = id;
  manifest.networkAccess.allowedDomains = [endpoint];
  const ui = (await read("ui.html")).replace("PORTAL_ORIGIN", origin).replace("BRIDGE_ENDPOINT", endpoint);
  return { "manifest.json": JSON.stringify(manifest, null, 2), "ui.html": ui, "code.js": await read("code.js") };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const files = await build(process.argv[2], process.argv[3]);
  const out = new URL("dist/", import.meta.url);
  await mkdir(out, { recursive: true });
  for (const [name, data] of Object.entries(files)) await writeFile(new URL(name, out), data);
}
