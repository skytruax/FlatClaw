import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import catalog from "./catalog.json" with { type: "json" };
import probes from "./probes.json" with { type: "json" };
import pkg from "./package.json" with { type: "json" };
import lock from "./package-lock.json" with { type: "json" };
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { confirmCost } from "./policy.mjs";
import { isProblem, problems } from "../problems.mjs";
import additions from "./test/inventory.json" with { type: "json" };

const root = import.meta.dirname;
const args = ["--import", join(root, "test/offline.mjs"), join(root, pkg.main)];
const forbidden = {
  notion: "API-dispatch", todoist: "execute", gitlab: "gitlab_api_request", supabase: "confirm_cost",
  context7: "fetch", brave_search: "brave_call", tavily: "tavily_call", perplexity: "perplexity_call",
};

// Named exclusions make upgrades fail review if a kit adds a capability.
// Supabase docs requires a network call just to list tools, so it is not
// selected. Cost confirmation is private to the approved creation operation.
const excluded = {
  ...Object.fromEntries(Object.entries(additions).map(([id, row]) => [id, row.excluded])),
  supabase: ["confirm_cost", "submit_feedback", "delete_feedback"],
  gitlab: [
    "get_pipeline_variables", "list_pipeline_triggers", "get_pipeline_trigger", "create_pipeline_trigger", "trigger_pipeline",
    "get_pipeline_schedule", "get_pipeline_schedule_variable", "create_pipeline_schedule_variable", "update_pipeline_schedule_variable",
    "download_job_artifacts", "upload_markdown", "download_attachment", "download_release_asset", "list_webhooks", "create_webhook",
    "update_webhook", "list_webhook_events", "get_webhook_event", "list_project_variables", "get_project_variable", "create_project_variable",
    "update_project_variable", "list_group_variables", "get_group_variable", "create_group_variable", "update_group_variable", "orbit_query", "discover_tools",
  ],
};

function fixtureToken(id) {
  return ({ sendgrid: 'SG.', klaviyo: 'pk_' }[id] ?? '') + `dummy-${id}`;
}

for (const addon of catalog) test(`${addon.id}: every installed tool has a permission decision`, { timeout: 45_000 }, async t => {
  const client = new Client({ name: "inventory-audit", version: "1" });
  t.after(() => client.close());
  const features = addon.id === "supabase" ? ["--features=account,database,debugging,development,functions,branching,storage,notebooks,feedback"] : [];
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: ["--import", join(root, "test/offline.mjs"), join(root, addon.entry), ...features],
    cwd: join(root, "test"), stderr: "ignore",
    env: { HOME: "", GITLAB_DISABLE_VERSION_CHECK: "true", GITLAB_TOOLSETS: "all",
      ...(addon.id === 'weather' && { ENABLED_TOOLS: 'full' }),
      ...(addon.secretEnv && { [addon.secretEnv]: fixtureToken(addon.id) }) },
  }));
  const result = await client.listTools();
  assert.equal(result.nextCursor, undefined, "New provider pagination requires review");
  assert.deepEqual(result.tools.map(t => t.name).sort(), [...addon.tools, ...addon.writes ?? [], ...excluded[addon.id] ?? []].sort());
});
const invalid = {
  notion: [["API-post-search", { query: "docs", filter: { url: "https://example.invalid" } }],
    ["API-post-search", { query: '{"headers":{"Authorization":"mine"}}' }], ["API-retrieve-a-page", { page_id: "../users/me" }]],
  todoist: [["find-sections", { projectId: "https://example.invalid" }]],
  gitlab: [["get_issue", { project_id: "1", issue_iid: "2%2fnotes" }], ["list_commits", { project_id: "1", path: "package.json" }]],
  supabase: [["get_project", { id: ".." }]],
  context7: [["query-docs", { libraryId: "/org/../lib", query: "example" }]],
  brave_search: [["brave_web_search", { query: "docs", goggles: ["https://example.invalid"] }]],
  tavily: [["tavily_search", { query: "docs", api_key: "mine" }], ["tavily_crawl", { url: "file:///etc/hosts" }]],
  perplexity: [["perplexity_search", { query: "docs", headers: { Authorization: "mine" } }], ["perplexity_context", { urls: ["http://127.0.0.1/"] }]],
  firecrawl: [["firecrawl_search", { query: "fixture", scrapeOptions: { headers: { x: "raw" } } }]],
  klaviyo: [["klaviyo_metrics_list", { fetch_all: true }], ["klaviyo_profiles_get", { id: "../lists" }]],
  shadcn_ui: [["get_component", { componentName: "../private" }]],
  pinecone: [["list-indexes", { llm_provider: "private" }]],
  runpod: [["get-cost-center", { id: "a?query=x" }]],
  yahoo_finance: [["yahoo_get_stock_info", { ticker: "../private" }]],
};

test("the catalog is a closed set of pinned npm executables with reviewed licenses", () => {
  assert.equal(catalog.length, 38);
  assert.deepEqual(catalog.map(a => a.id).sort(), [...Object.keys(forbidden), ...Object.keys(additions)].sort());
  assert.deepEqual(lock.packages[""].dependencies, pkg.dependencies);
  const notices = readFileSync(join(root, "THIRD_PARTY_NOTICES.txt"), "utf8");
  for (const [name, version] of Object.entries(pkg.dependencies)) {
    assert.equal(version, lock.packages[`node_modules/${name}`].version);
    assert.ok(notices.includes(`${name}@${version}`), name);
  }
  const licenses = new Set([
    "MIT", "Apache-2.0", "ISC", "BSD-2-Clause", "BSD-3-Clause", "CC0-1.0", "Unlicense", "Python-2.0",
    "0BSD", "BlueOak-1.0.0", "(MIT OR CC0-1.0)", "(MPL-2.0 OR Apache-2.0)",
  ]);
  for (const [path, info] of Object.entries(lock.packages)) {
    if (!path) continue;
    assert.match(info.resolved, /^https:\/\/registry\.npmjs\.org\//, path);
    assert.match(info.integrity, /^sha512-/, path);
    const publicDomain = path === 'node_modules/uri-templates' && info.version === '0.2.0' &&
      info.license === 'http://geraintluff.github.io/tv4/LICENSE.txt';
    assert.ok(licenses.has(info.license) || publicDomain, `${path}: ${info.license}`);
    assert.ok(!info.hasInstallScript, path);
  }
  for (const addon of catalog) {
    assert.deepEqual(Object.keys(addon).filter(k => k !== "writes").sort(), ["id", "name", "category", "description", "help", "url", "tools", "secretEnv", "entry", "source"].sort());
    assert.match(addon.id, /^[a-z0-9_]+$/);
    assert.match(addon.secretEnv, /^(?:[A-Z][A-Z0-9_]*)?$/);
    assert.equal(new URL(addon.url).protocol, "https:");
    assert.equal(new URL(addon.source).protocol, "https:");
    assert.ok(addon.name && addon.category && addon.help && addon.description && addon.tools.length);
    const all = addon.tools.concat(addon.writes ?? []);
    assert.equal(new Set(all).size, all.length);
    const name = Object.keys(pkg.dependencies).find(name => addon.entry.startsWith(`node_modules/${name}/`));
    assert.ok(name, addon.entry);
    const dir = join(root, "node_modules", name);
    const meta = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    assert.equal(meta.version, pkg.dependencies[name]);
    const bins = typeof meta.bin === 'string' ? [meta.bin] : Object.values(meta.bin);
    assert.ok(bins.some(bin => join(dir, bin) === realpathSync(join(root, addon.entry))), addon.entry);
    assert.ok(["MIT", "Apache-2.0", "ISC"].includes(meta.license));
    const copyright = { clarity: 'Copyright (c) Microsoft Corporation.', voltagent: 'Copyright (c) 2025 VoltAgent Inc.' }[addon.id];
    if (copyright) assert.ok(notices.includes(copyright));
    else {
      const notice = readFileSync(join(dir, name === "tavily-mcp" ? "LICENCE" : "LICENSE"), "utf8");
      assert.match(notice, { MIT: /Permission is hereby granted/i, ISC: /Permission to use/i, 'Apache-2.0': /Apache License/ }[meta.license]);
    }
  }
  for (const [id, probe] of Object.entries(probes)) {
    assert.ok(catalog.find(a => a.id === id)?.secretEnv);
    assert.equal(new URL(probe.url).protocol, "https:");
    assert.ok(!probe.url.includes("{token}"));
    assert.ok(Object.values(probe.headers).some(value => /^(Bearer )?\{token\}$/.test(value)));
  }
});

test("Notion POST exceptions are only the two reviewed query routes", () => {
  const { paths } = JSON.parse(readFileSync(join(root, "node_modules/@notionhq/notion-mcp-server/scripts/notion-openapi.json"), "utf8"));
  const exposed = Object.entries(paths).flatMap(([path, methods]) => Object.entries(methods)
    .filter(([verb, op]) => verb !== "get" && catalog.find(a => a.id === "notion").tools.includes(`API-${op.operationId}`))
    .map(([verb, op]) => [verb, path, op.operationId]));
  assert.deepEqual(exposed, [
    ["post", "/v1/search", "post-search"],
    ["post", "/v1/data_sources/{data_source_id}/query", "query-data-source"],
  ]);
});

test("unknown IDs, missing credentials and header injection fail before launch", () => {
  for (const [id, token] of [["../notion", "dummy"], ["constructor", "dummy"], ["notion", ""], ["notion", "dummy\r\nheader"]]) {
    const result = spawnSync(process.execPath, args, {
      env: { FLATCLAW_ADDON: id, ADDON_TOKEN: token, NOTION_TOKEN: "must-not-inherit" },
      encoding: "utf8", timeout: 10_000,
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /FLATCLAW_ADDON|ADDON_TOKEN/);
    assert.doesNotMatch(result.stderr, /must-not-inherit|dummy/);
  }
});

for (const addon of catalog) for (const write of addon.writes ? [false, true] : [false]) {
  test(`${addon.id} ${write ? "read/write" : "read"}: exact offline stdio inventory and restricted dispatch`, { timeout: 60_000 }, async t => {
    const client = new Client({ name: "offline-preflight", version: "1.0.0" });
    const transport = new StdioClientTransport({
      command: process.execPath, args, cwd: join(root, "test"), stderr: "pipe",
      env: {
        FLATCLAW_ADDON: addon.id, ...(addon.secretEnv && { ADDON_TOKEN: fixtureToken(addon.id) }),
        ...(write && { FLATCLAW_ADDON_MODE: "write" }),
        PERPLEXITY_BASE_URL: "must-not-inherit", BRAVE_API_KEY_FILE: "must-not-inherit", HOME: "must-not-inherit",
        GITLAB_API_URL: "must-not-inherit", NOTION_TOKEN: "must-not-inherit", CONTEXT7_API_KEY: "must-not-inherit",
      },
    });
    let errors = "";
    transport.stderr.on("data", chunk => { errors += chunk; });
    t.after(async () => {
      await client.close();
      assert.equal(errors, "");
    });
    await client.connect(transport);
    assert.deepEqual(Object.keys(client.getServerCapabilities()), ["tools"]);
    const inventory = await client.listTools();
    assert.equal(inventory.nextCursor, undefined);
    assert.deepEqual(inventory.tools.map(tool => tool.name), write ? addon.tools.concat(addon.writes) : addon.tools);
    const validator = new AjvJsonSchemaValidator();
    if (additions[addon.id]) {
      const sample = additions[addon.id].sample;
      assert.ok(validator.getValidator(inventory.tools[0].inputSchema)(sample).valid, addon.id);
      assert.ok(!addon.writes, addon.id);
      assert.ok(!JSON.stringify(inventory).includes(fixtureToken(addon.id)));
    }
    for (const { name, inputSchema, annotations } of inventory.tools) {
      assert.equal(annotations.readOnlyHint, addon.tools.includes(name));
      assert.equal(inputSchema.additionalProperties, false);
      assert.doesNotThrow(() => validator.getValidator(inputSchema), name);
      for (const field of Object.keys(inputSchema.properties)) assert.doesNotMatch(field, /^(path|local_path|file_path|api_key|token|endpoint|headers|proxy|goggles|jmespath)$/i);
      const rejected = await client.callTool({ name, arguments: { endpoint: "https://example.invalid" } });
      // The model learns which argument the tool does not take, never the value it sent.
      const said = rejected.content[0].text;
      assert.ok(rejected.isError && isProblem(said) && said.startsWith(`${problems.arguments} Details: unknown argument endpoint`), name);
      assert.doesNotMatch(said, /example\.invalid/, name);
    }
    for (const [name, input] of invalid[addon.id] ?? []) {
      const rejected = await client.callTool({ name, arguments: input });
      const said = rejected.content[0].text;
      assert.ok(rejected.isError && isProblem(said) && said.startsWith(problems.arguments), name);
      assert.doesNotMatch(said, /example\.invalid/, name);
    }
    for (const name of [forbidden[addon.id] ?? 'raw_request', ...excluded[addon.id] ?? [], "constructor", "__proto__", ...(write ? [] : addon.writes ?? [])]) {
      const rejected = await client.callTool({ name, arguments: {} });
      assert.equal(rejected.isError, true);
      assert.equal(rejected.content[0].text, "Tool not allowed");
    }
    if (['time', 'ant_design', 'voltagent'].includes(addon.id)) {
      const response = await client.callTool({ name: addon.tools[0], arguments: additions[addon.id].sample });
      assert.ok(!response.isError && response.content[0].text.length > 5, addon.id);
    }
    if (addon.id === "perplexity" || addon.id === "tavily") {
      const response = await client.callTool({ name: addon.tools[0], arguments: { query: "fixture" } });
      assert.match(response.content[0].text, /Offline result/);
      assert.doesNotMatch(JSON.stringify(response), /dummy-/);
    }
    if (addon.id === "perplexity") {
      const failed = await client.callTool({ name: "perplexity_search", arguments: { query: "fail" } });
      assert.equal(failed.isError, true);
      assert.ok(isProblem(failed.content[0].text));
      assert.doesNotMatch(JSON.stringify(failed), /Private failure|dummy-perplexity/);
    }
  });
}

test("Supabase only confirms the exact approved cost internally", async () => {
  const cost = { amount: 0, recurrence: "hourly" };
  const confirmation_id = "x".repeat(43) + "=";
  const client = { async callTool(call) {
    assert.deepEqual(call, { name: "confirm_cost", arguments: { type: "branch", ...cost } });
    return { content: [{ type: "text", text: JSON.stringify({ confirmation_id }) }] };
  } };
  assert.deepEqual(await confirmCost(client, "create_branch", { project_id: "p", cost }), { project_id: "p", confirm_cost_id: confirmation_id });
});
