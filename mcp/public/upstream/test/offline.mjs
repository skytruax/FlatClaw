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
  const { default: catalog } = await import("../catalog.json", { with: { type: "json" } });
  const { spawn } = childProcess;
  childProcess.spawn = (command, args, options) => {
    assert.equal(command, process.execPath);
    assert.ok(args.includes("--permission"));
    assert.equal(options.shell, false);
    assert.ok(!args.includes(process.env.ADDON_TOKEN));
    assert.ok(!Object.values(options.env).includes("must-not-inherit"));
    assert.equal(options.env.ADDON_TOKEN, undefined);
    for (const { id, secretEnv } of catalog) {
      if (secretEnv) assert.equal(options.env[secretEnv], id === process.env.FLATCLAW_ADDON ? process.env.ADDON_TOKEN : undefined);
    }
    const guard = [`--allow-fs-read=${import.meta.filename}`, `--import=${import.meta.url}`];
    return spawn(command, [...guard, ...args], options);
  };
} else {
  childProcess.spawn = forbidden;
  // Exercise the two servers with security overrides, including their real
  // request construction and result parsing, without opening any sockets.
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
