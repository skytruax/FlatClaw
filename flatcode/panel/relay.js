"use strict";
// The only way from Kilo's engine to the FlatClaw server.
//
// The engine gets the address http://127.0.0.1:<port>/<nonce> and nothing else. The key stays in this process: on
// Linux any program of the same user can read the environment another program was started with, and the agent's own
// shell commands are such programs. See CONTRACT.md, section 6.
const http = require("http");
const https = require("https");
const { randomBytes, timingSafeEqual } = require("crypto");

const PATH = /^\/([\w-]+)\/(openai|mcp)(\/[^?#]*)?(\?.*)?$/;
const HOP = new Set(["connection", "keep-alive", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade", "host", "authorization"]);
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const keep = (headers) => Object.fromEntries(Object.entries(headers).filter(([name]) => !HOP.has(name)));

function refuse(res, status, code, message) {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ error: { type: "relay", code, message } }));
}

/**
 * @param {{ login(): { address: string, headers: Record<string, string> } | null }} server read for every request, so that a new key needs no restart
 * @param {(status: number) => void} onRefused the server answered 401 or 403
 */
exports.startRelay = async function startRelay(server, onRefused) {
  const nonce = randomBytes(24).toString("base64url");
  const agents = { "http:": new http.Agent({ keepAlive: true }), "https:": new https.Agent({ keepAlive: true }) };
  let open = 0, quietSince = Date.now();
  const relay = http.createServer((req, res) => {
    const m = PATH.exec(req.url ?? "");
    // The Host check stops a web page that points a name of its own at 127.0.0.1.
    if (!/^127\.0\.0\.1:\d+$/.test(req.headers.host ?? "") || !m || !same(m[1], nonce)) return void res.writeHead(404).end();
    const login = server.login();
    if (!login) return refuse(res, 401, "not_connected", "FlatCode is not connected to a FlatClaw server.");
    const url = new URL(`/api/flatcode/v1/${m[2]}${m[3] ?? ""}${m[4] ?? ""}`, login.address);
    open++;
    res.on("close", () => { open--; quietSince = Date.now(); up.destroy(); });
    const up = (url.protocol === "https:" ? https : http).request(url, { method: req.method, agent: agents[url.protocol], headers: { ...keep(req.headers), ...login.headers } }, (answer) => {
      if (answer.statusCode === 401 || answer.statusCode === 403) onRefused(answer.statusCode);
      res.writeHead(answer.statusCode, keep(answer.headers));
      answer.pipe(res);
    });
    up.on("error", (e) => {
      if (res.destroyed) return; // the engine went away first
      console.error("[FlatCode] relay:", e.message);
      if (res.headersSent) return void res.destroy(e);
      refuse(res, 502, "server_unreachable", `The FlatClaw server cannot be reached (${e.code ?? e.message}).`);
    });
    req.pipe(up);
  });
  await new Promise((ok, no) => relay.once("error", no).listen(0, "127.0.0.1", ok));
  return {
    url: `http://127.0.0.1:${relay.address().port}/${nonce}`,
    /** Milliseconds since the last request ended. 0 while one is running. */
    quiet: () => (open ? 0 : Date.now() - quietSince),
    close: () => { relay.close(); relay.closeAllConnections(); for (const a of Object.values(agents)) a.destroy(); },
  };
};
