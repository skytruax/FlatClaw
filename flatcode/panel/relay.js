"use strict";
// The only way from Kilo's engine to the FlatClaw server.
//
// The engine gets the address http://127.0.0.1:<port>/<nonce> and nothing else. The key stays in this process: on
// Linux any program of the same user can read the environment another program was started with, and the agent's own
// shell commands are such programs. See CONTRACT.md, section 6.
const http = require("http");
const https = require("https");
const { randomBytes, timingSafeEqual } = require("crypto");

const PATH = /^\/([\w-]+)\/(openai\/(?:models|chat\/completions)|mcp\/[\w-]+)(\?.*)?$/;
const MAX_CHAT = 8 * 1024 * 1024; // Same request limit as the Gateway.
const HOP = new Set(["connection", "keep-alive", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade", "host", "authorization"]);
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const keep = (headers) => Object.fromEntries(Object.entries(headers).filter(([name]) => !HOP.has(name) && !/^x-flat(claw|code)-/i.test(name)));

function refuse(res, status, code, message) {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ error: { type: "relay", code, message } }));
}

// Only requests to a Gateway advertising reasoning controls need parsing. Never log the body or a JSON error.
async function chat(req, res, reasoning) {
  const tooLarge = () => refuse(res, 413, "too_large", "The chat request exceeds 8 MiB.");
  if (Number(req.headers["content-length"]) > MAX_CHAT) return tooLarge();
  if (req.headers["content-encoding"] && req.headers["content-encoding"] !== "identity") {
    return refuse(res, 415, "unsupported_encoding", "Send an uncompressed chat request.");
  }
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > MAX_CHAT) return tooLarge();
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks, size);
    const body = JSON.parse(bytes.toString("utf8"));
    if (typeof body?.model !== "string") return refuse(res, 400, "invalid_model", "A model ID is required.");
    const effort = reasoning.effort(body.model);
    if (!effort && !Object.hasOwn(body, "reasoning_effort")) return bytes;
    // JSON omits undefined. In particular, do not let an engine variant override a default or lock.
    body.reasoning_effort = effort;
    const prepared = Buffer.from(JSON.stringify(body));
    return prepared.length <= MAX_CHAT ? prepared : tooLarge();
  } catch {
    if (!res.destroyed) refuse(res, 400, "invalid_chat", "Cannot read the chat request.");
  }
}

/**
 * @param {{ login(): { address: string, headers: Record<string, string> } | null }} server one validated profile for the life of this engine
 * @param {(status: number) => void} onRefused the server answered 401 or 403
 * @param {ReturnType<import("./reasoning.js").create>} [reasoning] preferences for this profile only
 */
exports.startRelay = async function startRelay(server, onRefused, reasoning) {
  const nonce = randomBytes(24).toString("base64url");
  const agents = { "http:": new http.Agent({ keepAlive: true }), "https:": new https.Agent({ keepAlive: true }) };
  let open = 0, quietSince = Date.now();
  const relay = http.createServer(async (req, res) => {
    const m = PATH.exec(req.url ?? "");
    // The Host check stops a web page that points a name of its own at 127.0.0.1.
    if (!/^127\.0\.0\.1:\d+$/.test(req.headers.host ?? "") || !m || !same(m[1], nonce)) return void res.writeHead(404).end();
    const login = server.login();
    if (!login) return refuse(res, 401, "not_connected", "FlatCode is not connected to a FlatClaw server.");
    const url = new URL(`/api/flatcode/v1/${m[2]}${m[3] ?? ""}`, login.address);
    open++;
    let up, body;
    res.on("close", () => { open--; quietSince = Date.now(); up?.destroy(); });
    const headers = { ...keep(req.headers), ...login.headers };
    if (req.method === "POST" && m[2] === "openai/chat/completions" && reasoning?.configured()) {
      body = await chat(req, res, reasoning);
      if (!body || res.destroyed || !server.login()) return;
      headers["content-length"] = body.length;
    }
    up = (url.protocol === "https:" ? https : http).request(url, { method: req.method, agent: agents[url.protocol], headers }, (answer) => {
      if (answer.statusCode === 401 || answer.statusCode === 403) onRefused(answer.statusCode);
      res.writeHead(answer.statusCode, keep(answer.headers));
      answer.pipe(res);
    });
    up.on("error", (e) => {
      if (res.destroyed) return; // the engine went away first
      if (res.headersSent) return void res.destroy();
      refuse(res, 502, "server_unreachable", `The FlatClaw server cannot be reached (${e.code ?? "network error"}).`);
    });
    if (body) up.end(body);
    else req.pipe(up);
  });
  await new Promise((ok, no) => relay.once("error", no).listen(0, "127.0.0.1", ok));
  return {
    url: `http://127.0.0.1:${relay.address().port}/${nonce}`,
    /** Milliseconds since the last request ended. 0 while one is running. */
    quiet: () => (open ? 0 : Date.now() - quietSince),
    close: () => { relay.close(); relay.closeAllConnections(); for (const a of Object.values(agents)) a.destroy(); },
  };
};
