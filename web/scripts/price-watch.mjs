#!/usr/bin/env node
/**
 * Prices for the Builds page (flatclaw.org/builds). Two kinds, each with the date it was read:
 *
 *   cloud     Each provider's published on-demand list price for the instances named in
 *             web/data/builds.json (cloud.estimates.rows[].key). Read from the providers' own
 *             public price lists, which are meant to be read by programs:
 *               azure:<armSkuName>:<armRegionName>   the Azure Retail Prices API
 *               aws:<instanceType>:<region>          the AWS price list for EC2 (bulk file per region)
 *   hardware  The parts of the local builds. Newegg has no public price API and its product
 *             pages now answer programs with a Cloudflare challenge (HTTP 403, since
 *             October 14, 2026), so this script does not fetch them. A person reads the prices
 *             in a browser and records them with --record. Every price keeps its own date.
 *
 * It writes  <out>/prices.json         { updatedAt, source, items, cloud, cloudMeta }
 *            <out>/price-history.json  [epochSeconds, price] points per hardware item (capped)
 *
 *   node web/scripts/price-watch.mjs [--out <dir>] [--history-from <url>]
 *       The scheduled run. Carries the hardware prices in <out>/prices.json forward untouched and
 *       reads the cloud list prices again. If any read fails it says which, writes nothing and
 *       exits 1, so a failed run is never published and never looks like a fresh one.
 *
 *   node web/scripts/price-watch.mjs --template
 *       Prints the hardware parts as tab-separated lines for a person to fill in.
 *
 *   node web/scripts/price-watch.mjs --record <file> [--date YYYY-MM-DD] [--out <dir>] [--history-from <url>]
 *       Applies a filled-in list: each line with a price becomes that item's price, dated today
 *       (or --date, for a read done earlier). Lines without a price are left as they were.
 *
 * --history-from pulls the published history first, so points accumulate across machines.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const WEB = join(here, "..");
const has = (name) => process.argv.includes(`--${name}`);
const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const OUT = arg("out") ?? join(WEB, "public", "builds");
const HISTORY_FROM = arg("history-from");
const MAX_POINTS = 600;
/* An honest name: these are price lists published for programs, and this is a program. */
const AGENT = { "User-Agent": "flatclaw-price-watch (+https://flatclaw.org/builds)" };
const AZURE_API = "https://prices.azure.com/api/retail/prices";
const AWS_BASE = "https://pricing.us-east-1.amazonaws.com";

const builds = JSON.parse(readFileSync(join(WEB, "data", "builds.json"), "utf8"));

/* ------------------------------------------------------------------ what the page needs */

/** Hardware parts by Newegg item number, plus the parts that have no item number yet. */
function hardwareParts() {
  const items = new Map();
  const unnumbered = [];
  for (const b of builds.builds) {
    for (const variant of b.local.variants) {
      for (const p of variant.parts) {
        const where = `${b.id}/${variant.id}/${p.id}`;
        if (p.quote) continue;
        if (!p.newegg) { unnumbered.push({ where, pick: p.pick, searchUrl: p.searchUrl ?? "" }); continue; }
        const e = items.get(p.newegg) ?? { parts: [], pick: p.pick };
        e.parts.push(where);
        items.set(p.newegg, e);
      }
    }
  }
  return { items, unnumbered };
}

/** The cloud price keys the page shows, without repeats. */
function cloudKeys() {
  const keys = new Set();
  for (const b of builds.builds) for (const r of b.cloud.estimates?.rows ?? []) if (r.key) keys.add(r.key);
  return [...keys].sort();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ Azure */

async function azurePrice(sku, region) {
  const filter = `serviceName eq 'Virtual Machines' and armRegionName eq '${region}' and armSkuName eq '${sku}' and priceType eq 'Consumption'`;
  const url = `${AZURE_API}?${new URLSearchParams({ $filter: filter })}`;
  let res = await fetch(url, { headers: AGENT, signal: AbortSignal.timeout(60_000) });
  if (res.status === 429) {
    // The API asks callers to slow down now and then. One wait, one more try, then it is a failure.
    await sleep(30_000);
    res = await fetch(url, { headers: AGENT, signal: AbortSignal.timeout(60_000) });
  }
  if (!res.ok) throw new Error(`Azure Retail Prices API answered HTTP ${res.status}`);
  const body = await res.json();
  const linux = (body.Items ?? []).filter((i) => !/Windows/.test(i.productName) && !/Spot|Low Priority/.test(i.skuName) && i.unitOfMeasure === "1 Hour");
  if (linux.length !== 1) throw new Error(`expected one Linux pay-as-you-go price for ${sku} in ${region}, found ${linux.length}`);
  return linux[0].retailPrice;
}

/* ------------------------------------------------------------------ AWS */

/** Split one CSV line with quoted fields. */
function csvLine(line) {
  const out = [];
  let cur = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

async function awsListVersion(region) {
  const res = await fetch(`${AWS_BASE}/offers/v1.0/aws/AmazonEC2/current/region_index.json`, { headers: AGENT, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`AWS price list index answered HTTP ${res.status}`);
  const index = await res.json();
  const entry = index.regions?.[region];
  if (!entry?.currentVersionUrl) throw new Error(`the AWS price list index has no entry for ${region}`);
  return { url: entry.currentVersionUrl.replace(/\.json$/, ".csv"), version: entry.currentVersionUrl.split("/")[5], published: index.publicationDate };
}

/** On-demand Linux hourly prices for the wanted instance types, read from one region's price list (a large file, streamed). */
async function awsPrices(region, types, listUrl) {
  const res = await fetch(`${AWS_BASE}${listUrl}`, { headers: AGENT, signal: AbortSignal.timeout(900_000) });
  if (!res.ok) throw new Error(`AWS price list for ${region} answered HTTP ${res.status}`);
  const needles = types.map((t) => `"${t}"`);
  const found = new Map();
  let header = null, rest = "";
  const decoder = new TextDecoder();
  const take = (line) => {
    if (!header) { if (line.startsWith('"SKU"')) header = csvLine(line); return; }
    if (!needles.some((n) => line.includes(n))) return;
    const f = csvLine(line);
    const col = (name) => f[header.indexOf(name)];
    if (col("TermType") !== "OnDemand" || col("Tenancy") !== "Shared" || col("Operating System") !== "Linux") return;
    if (col("Pre Installed S/W") !== "NA" || col("CapacityStatus") !== "Used" || col("Unit") !== "Hrs") return;
    if (!/per On Demand Linux /.test(col("PriceDescription"))) return;
    const type = col("Instance Type");
    if (!types.includes(type)) return;
    if (found.has(type)) throw new Error(`two on-demand Linux prices for ${type} in ${region}`);
    found.set(type, Number(col("PricePerUnit")));
  };
  for await (const chunk of res.body) {
    const text = rest + decoder.decode(chunk, { stream: true });
    const lines = text.split("\n");
    rest = lines.pop();
    for (const line of lines) take(line);
  }
  if (rest) take(rest);
  return found;
}

/* ------------------------------------------------------------------ files */

async function loadHistory() {
  const local = join(OUT, "price-history.json");
  if (HISTORY_FROM) {
    // The published file IS the history. Only a 404 (nothing published yet) seeds from the local
    // file; any other failure stops the run, or a rewound history would be published.
    const r = await fetch(HISTORY_FROM, { signal: AbortSignal.timeout(30_000), cache: "no-store" });
    if (r.ok) return await r.json();
    if (r.status !== 404) throw new Error(`history-from ${HISTORY_FROM}: HTTP ${r.status}; not continuing from the local snapshot`);
    console.error(`[price-watch] history-from ${HISTORY_FROM}: 404, seeding from the local file`);
  }
  return existsSync(local) ? JSON.parse(readFileSync(local, "utf8")) : {};
}

const prevPath = join(OUT, "prices.json");
const loadPrev = () => (existsSync(prevPath) ? JSON.parse(readFileSync(prevPath, "utf8")) : { items: {} });
const SOURCE = "newegg.com for hardware, read by a person; the Azure Retail Prices API and the AWS price list for cloud";

function write(out, history) {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(prevPath, JSON.stringify(out, null, 1) + "\n");
  writeFileSync(join(OUT, "price-history.json"), JSON.stringify(history) + "\n");
}

/* ------------------------------------------------------------------ --template */

if (has("template")) {
  const { items, unnumbered } = hardwareParts();
  const prev = loadPrev();
  const lines = [
    "# Hardware prices for flatclaw.org/builds. Open each link in a browser, read the price Newegg",
    "# itself sells at, and fill in the price column. Leave the price empty to keep the old one.",
    "# Columns are separated by tabs: item, price, in stock (yes/no), seller (Newegg/marketplace), then notes.",
    "# item\tprice\tin_stock\tseller\tlink\tpart, last price and the date it was read",
  ];
  for (const [item, meta] of items) {
    const old = prev.items?.[item];
    const last = old?.price != null ? `$${old.price} read ${String(old.checkedAt).slice(0, 10)}` : "never read";
    lines.push(`${item}\t\tyes\tNewegg\thttps://www.newegg.com/p/${item}\t${meta.pick} (${last})`);
  }
  for (const u of unnumbered) {
    lines.push(`# no item number yet: ${u.pick} (${u.where}). Find it at ${u.searchUrl || "newegg.com"}, set "newegg" on the part in web/data/builds.json, then add a line here.`);
  }
  console.log(lines.join("\n"));
  process.exit(0);
}

/* ------------------------------------------------------------------ --record */

if (has("record")) {
  const file = arg("record");
  if (!file || !existsSync(file)) throw new Error("--record needs the path of a filled-in list (see --template)");
  const when = arg("date") ? new Date(`${arg("date")}T12:00:00Z`) : new Date();
  if (Number.isNaN(when.getTime())) throw new Error(`--date ${arg("date")} is not a date (YYYY-MM-DD)`);
  const { items } = hardwareParts();
  const prev = loadPrev();
  const history = await loadHistory();
  const out = { ...prev, updatedAt: new Date().toISOString(), source: SOURCE, items: { ...(prev.items ?? {}) } };
  const sec = Math.floor(when.getTime() / 1000);
  let recorded = 0, kept = 0;
  for (const raw of readFileSync(file, "utf8").split("\n")) {
    if (!raw.trim() || raw.startsWith("#")) continue;
    const [item, priceText, stock, seller, link] = raw.split("\t").map((s) => (s ?? "").trim());
    if (!items.has(item)) throw new Error(`"${item}" is not an item number of any part in web/data/builds.json`);
    if (!priceText) { kept++; continue; }
    const price = Number(priceText.replace(/[$,]/g, ""));
    if (!(price > 0)) throw new Error(`${item}: "${priceText}" is not a price`);
    const old = out.items[item] ?? {};
    out.items[item] = {
      title: old.title ?? items.get(item).pick,
      price,
      list: null,
      rebate: 0,
      inStock: /^y/i.test(stock) ? true : /^n/i.test(stock) ? false : null,
      seller: /market/i.test(seller) ? "marketplace" : "Newegg",
      url: link || old.url || `https://www.newegg.com/p/${item}`,
      parts: items.get(item).parts,
      checkedAt: when.toISOString(),
      readBy: "hand",
    };
    const h = history[item] ?? [];
    h.push([sec, price]);
    history[item] = h.sort((a, b) => a[0] - b[0]).slice(-MAX_POINTS);
    recorded++;
    console.log(`  ${item}  $${price.toFixed(2)}  read ${when.toISOString().slice(0, 10)}  ${items.get(item).pick.slice(0, 70)}`);
  }
  if (!recorded) { console.error("[price-watch] no line carried a price; nothing written"); process.exit(1); }
  write(out, history);
  console.log(`[price-watch] ${recorded} recorded, ${kept} left as they were → ${OUT}`);
  process.exit(0);
}

/* ------------------------------------------------------------------ the scheduled run: cloud list prices */

const prev = loadPrev();
const history = await loadHistory();
const now = new Date();
const keys = cloudKeys();
const cloud = {};
const failures = [];
const cloudMeta = { ...(prev.cloudMeta ?? {}) };

for (const key of keys.filter((k) => k.startsWith("azure:"))) {
  const [, sku, region] = key.split(":");
  try {
    const hourly = await azurePrice(sku, region);
    cloud[key] = { hourly, readAt: now.toISOString(), source: "Azure Retail Prices API" };
    console.log(`  ${key}  $${hourly}/h`);
  } catch (err) {
    failures.push(`${key}: ${err instanceof Error ? err.message : String(err)}`);
  }
  await sleep(1500);
}

const awsByRegion = new Map();
for (const key of keys.filter((k) => k.startsWith("aws:"))) {
  const [, type, region] = key.split(":");
  awsByRegion.set(region, [...(awsByRegion.get(region) ?? []), type]);
}
for (const [region, types] of awsByRegion) {
  try {
    const list = await awsListVersion(region);
    const known = prev.cloudMeta?.aws?.[region];
    const reusable = known?.version === list.version && types.every((t) => prev.cloud?.[`aws:${t}:${region}`]);
    let found;
    if (reusable) {
      // Same published list as the last run: the prices in it have not changed, and it was checked just now.
      found = new Map(types.map((t) => [t, prev.cloud[`aws:${t}:${region}`].hourly]));
      console.log(`  aws ${region}: price list ${list.version} unchanged since the last run`);
    } else {
      found = await awsPrices(region, types, list.url);
    }
    for (const t of types) {
      if (!found.has(t)) { failures.push(`aws:${t}:${region}: no on-demand Linux price in price list ${list.version}`); continue; }
      cloud[`aws:${t}:${region}`] = { hourly: found.get(t), readAt: now.toISOString(), source: `AWS price list ${list.version}` };
      console.log(`  aws:${t}:${region}  $${found.get(t)}/h`);
    }
    cloudMeta.aws = { ...(cloudMeta.aws ?? {}), [region]: { version: list.version, published: list.published } };
  } catch (err) {
    for (const t of types) failures.push(`aws:${t}:${region}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

const other = keys.filter((k) => !k.startsWith("azure:") && !k.startsWith("aws:"));
for (const key of other) failures.push(`${key}: no reader for this provider`);

if (failures.length) {
  for (const f of failures) console.error(`  FAILED  ${f}`);
  console.error(`[price-watch] FAILED: ${failures.length} of ${keys.length} cloud prices could not be read. Nothing was written, so nothing will be published.`);
  process.exit(1);
}

const out = { updatedAt: now.toISOString(), source: SOURCE, items: prev.items ?? {}, cloud, cloudMeta };
write(out, history);
const dated = Object.values(out.items).map((i) => i.checkedAt).filter(Boolean).sort();
console.log(`[price-watch] ${keys.length} cloud prices read → ${OUT}`);
console.log(`[price-watch] hardware: ${Object.keys(out.items).length} prices carried forward, read by hand between ${String(dated[0]).slice(0, 10)} and ${String(dated[dated.length - 1]).slice(0, 10)}. Refresh them with --template and --record.`);
