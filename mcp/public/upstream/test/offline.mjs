// Loaded before any upstream modules in inventory tests. Node 24's permission
// model restricts filesystem and subprocesses but does not restrict sockets.
import net from "node:net";
import dns from "node:dns";
import dgram from "node:dgram";
import childProcess from "node:child_process";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { syncBuiltinESMExports } from "node:module";

function forbidden() {
  console.error("Unexpected network access in offline preflight");
  process.exit(77);
}

net.Socket.prototype.connect = forbidden;
net.Server.prototype.listen = forbidden;
dns.lookup = dns.promises.lookup = forbidden;
dgram.createSocket = forbidden;
globalThis.fetch = forbidden;

// Preload the same guard in the real subprocess without introducing any
// test-only launch options, paths or credential overrides into production.
if (process.argv[1] === fileURLToPath(new URL("../index.mjs", import.meta.url))) {
  const uid = "11111111-2222-4333-a444-555555555555";
  const direct = {
    pipedrive: ["https://api.pipedrive.com/api/v2/deals/1", "PATCH", "x-api-token", "dummy-pipedrive", { stage_id: 2 }],
    ynab: [`https://api.ynab.com/v1/plans/${uid}/months/2026-12-01/categories/${uid}`, "PATCH", "authorization", "Bearer dummy-ynab", { category: { budgeted: 1000 } }],
    deepl: ["https://api.deepl.com/v3/glossaries", "POST", "authorization", "DeepL-Auth-Key dummy-deepl",
      { name: "New", dictionaries: [{ source_lang: "en", target_lang: "de", entries_format: "tsv", entries: "red\trot" }] }],
  }[process.env.FLATCLAW_ADDON];
  if (direct) globalThis.fetch = async (url, options) => {
    assert.equal(process.env.FLATCLAW_ADDON_MODE, "write");
    assert.equal(String(url), direct[0]);
    assert.equal(options.method, direct[1]);
    assert.equal(options.headers.get(direct[2]), direct[3]);
    assert.deepEqual(JSON.parse(options.body), direct[4]);
    assert.equal(options.redirect, "error");
    return Response.json({ internal: "not forwarded" });
  };
  const { default: catalog } = await import("../catalog.json", { with: { type: "json" } });
  const { spawn } = childProcess;
  childProcess.spawn = (command, args, options) => {
    assert.equal(command, process.execPath);
    assert.ok(args.includes("--permission"));
    assert.equal(options.shell, false);
    assert.ok(!args.includes(process.env.ADDON_TOKEN));
    assert.ok(!Object.values(options.env).includes("must-not-inherit"));
    assert.equal(options.env.ADDON_TOKEN, undefined);
    if (process.env.FLATCLAW_ADDON === "sendgrid") assert.equal(options.env.READ_ONLY, String(process.env.FLATCLAW_ADDON_MODE !== "write"));
    if (process.env.FLATCLAW_ADDON === "hetzner_cloud") assert.equal(options.env.HETZNER_READ_ONLY, String(process.env.FLATCLAW_ADDON_MODE !== "write"));
    for (const { id, secretEnv } of catalog) {
      if (secretEnv) assert.equal(options.env[secretEnv], id === process.env.FLATCLAW_ADDON ? process.env.ADDON_TOKEN : undefined);
    }
    const guard = [`--allow-fs-read=${import.meta.filename}`, `--import=${import.meta.url}`];
    return spawn(command, [...guard, ...args], options);
  };
} else {
  childProcess.spawn = forbidden;
  // Exercise real request construction and result parsing without sockets.
  // The bridge must acknowledge writes without forwarding provider bodies.
  if (process.env.HETZNER_API_TOKEN) globalThis.fetch = async (url, options) => {
    assert.equal(String(url), "https://api.hetzner.cloud/v1/servers/42");
    assert.equal(options.method, "PUT");
    assert.deepEqual(JSON.parse(options.body), { name: "staging" });
    assert.equal(options.headers.authorization, "Bearer dummy-hetzner_cloud");
    return Response.json({ server: { id: 42, name: "staging" } });
  };
  if (process.env.SENDGRID_API_KEY) globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://api.sendgrid.com/v3/templates/d-123/versions");
    assert.equal(options.method, "POST");
    assert.equal(options.headers.Authorization, "Bearer SG.dummy-sendgrid");
    assert.deepEqual(JSON.parse(options.body), { name: "News", subject: "News", html_content: "<p>Hi</p>", active: 0, generate_plain_content: true });
    return Response.json({ id: "v1" });
  };
  if (process.env.KLAVIYO_API_KEY) globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://a.klaviyo.com/api/lists");
    assert.equal(options.method, "POST");
    assert.equal(options.headers.Authorization, "Klaviyo-API-Key pk_dummy-klaviyo");
    assert.deepEqual(JSON.parse(options.body), { data: { type: "list", attributes: { name: "News" } } });
    return Response.json({ data: { type: "list", id: "l1", attributes: { name: "News" } } });
  };
  if (process.env.ROLLBAR_ACCESS_TOKEN) globalThis.fetch = async (url, options) => {
    assert.equal(options.headers["X-Rollbar-Access-Token"], "dummy-rollbar");
    if (url === "https://api.rollbar.com/api/1/item_by_counter/7") return Response.json({ err: 0, result: { id: 42, counter: 7, status: "active", last_occurrence_id: 8 } });
    if (url === "https://api.rollbar.com/api/1/instance/8") return Response.json({ err: 0, result: { data: { request: "private" } } });
    assert.equal(url, "https://api.rollbar.com/api/1/item/42");
    assert.equal(options.method, "PATCH");
    assert.deepEqual(JSON.parse(options.body), { status: "resolved", level: "info" });
    return Response.json({ err: 0, result: { id: 42 } });
  };
  if (process.env.RUNPOD_API_KEY) globalThis.fetch = async (url, options) => {
    const request = new Request(url, options);
    assert.equal(request.headers.get("authorization"), "Bearer dummy-runpod");
    if (request.url === "https://api.runpod.io/v2/pods/p1") return Response.json({ id: "p1", name: "staging", env: { X: "private" }, args: "private" });
    assert.equal(request.url, "https://api.runpod.io/v2/tags");
    assert.equal(request.method, "POST");
    assert.deepEqual(await request.json(), { key: "env", value: "dev" });
    return Response.json({ id: "tag1" });
  };
  if (process.env.PINECONE_API_KEY) globalThis.fetch = async (url, options) => {
    const request = new Request(url, options);
    assert.equal(request.headers.get("api-key"), "dummy-pinecone");
    if (request.url === "https://api.pinecone.io/indexes/articles") return Response.json({ name: "articles", host: "index.example.invalid" });
    assert.equal(request.url, "https://index.example.invalid/records/namespaces/news/upsert");
    assert.equal(request.method, "POST");
    assert.deepEqual(await request.json(), { id: "r1", chunk_text: "Example" });
    return Response.json({});
  };
  if (process.env.XERO_CLIENT_BEARER_TOKEN) {
    const { xeroClient } = await import("../node_modules/@xeroapi/xero-mcp-server/dist/clients/xero-client.js");
    xeroClient.authenticate = async () => { xeroClient.tenantId = "fixture"; };
    xeroClient.getShortCode = async () => "fixture";
    xeroClient.accountingApi.createContacts = async (tenant, { contacts }) => {
      assert.equal(tenant, "fixture");
      if (contacts[0].name === "Fail") throw new Error("Private failure dummy-xero");
      assert.deepEqual(contacts, [{ name: "Demo", emailAddress: "fixture@example.invalid", phones: undefined }]);
      return { body: { contacts: [{ name: "Demo", contactID: "c1" }] } };
    };
  }
  const result = { title: "Offline result", url: "https://example.invalid/", content: "Fixture", snippet: "Fixture", score: 1 };
  if (process.env.PERPLEXITY_API_KEY) {
    globalThis.fetch = async (url, options) => {
      assert.equal(url, "https://api.perplexity.ai/search");
      assert.equal(options.method, "POST");
      assert.equal(options.headers.Authorization, "Bearer dummy-perplexity");
      const { query } = JSON.parse(options.body);
      if (query === "fail") throw new Error("Private failure dummy-perplexity");
      assert.equal(query, "fixture");
      return Response.json({ results: [result] });
    };
  }
  if (process.env.TAVILY_API_KEY) {
    const { default: axios } = await import("axios");
    axios.defaults.adapter = async config => {
      assert.equal(config.url, "https://api.tavily.com/search");
      assert.equal(config.method, "post");
      assert.equal(config.headers.Authorization, "Bearer dummy-tavily");
      assert.equal(JSON.parse(config.data).query, "fixture");
      return { status: 200, data: { results: [result], query: "fixture" } };
    };
  }
}
syncBuiltinESMExports();
