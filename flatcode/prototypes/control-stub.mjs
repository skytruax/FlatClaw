// A stand-in for the control server, so that the panel can be built and tested before the Portal has its routes.
// It speaks the contract in ../CONTRACT.md with one user, one key and one made-up connection. No dependencies.
//
//   node control-stub.mjs [port]                                                             a scripted model answers
//   UPSTREAM=https://host/openai/v1 UPSTREAM_KEY=... MODELS=id,id node control-stub.mjs      a real model answers
//
// The first of MODELS is the default, and SMALL names the one for titles. An entry may be JSON instead of an id:
// MODELS='[{"id":"kimi","upstream":"moonshotai/Kimi-K3.1-Pro","name":"Kimi K3.1 Pro","images":true}]'. STUB_KEY is the key.
// It listens on this computer only. POST /stub, without a key, changes what the server says while it runs:
// {"models":["a","b"]}, {"revoked":true}, {"notice":"Maintenance tonight"}.
import http from "node:http";
import { Readable } from "node:stream";
import { createHash } from "node:crypto";

const PORT = Number(process.argv[2] ?? 4200), KEY = process.env.STUB_KEY ?? "flatcode_ana_0000", UP = process.env.UPSTREAM, UPKEY = process.env.UPSTREAM_KEY ?? "";
const listed = process.env.MODELS ?? "scripted", state = { models: listed.startsWith("[") ? JSON.parse(listed) : listed.split(","), revoked: false, notice: null, reasoningDisplay: null };
/** A model as the server knows it. `upstream` never leaves the server. */
const model = (m) => (typeof m === "string" ? { id: m, upstream: m, name: m.split("/").pop() } : { upstream: m.id, name: m.id, ...m });
const models = () => state.models.map(model);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const json = (rs, code, o, h = {}) => rs.writeHead(code, { "content-type": "application/json", ...h }).end(JSON.stringify(o));
const read = async (rq) => { const b = []; for await (const c of rq) b.push(c); return Buffer.concat(b).toString("utf8"); };

/** The answer to GET /session: who the user is, and their rules. */
function session() {
  const entry = (m) => [m.id, { name: m.name, reasoning: true, tool_call: true, ...(m.images ? { attachment: true, modalities: { input: ["text", "image"], output: ["text"] } } : {}),
    limit: { context: m.context ?? 524288, input: m.input ?? 262144, output: m.output ?? 32000 } }];
  return {
    server: { name: "Example Company", approvalsUrl: `http://127.0.0.1:${PORT}/approvals`, minimumPanel: "0" },
    user: { name: "Ana Reyes" },
    notice: state.notice,
    managed: { providers: true, mcp: true, rules: true },
    instructions: "Your name is FlatCode. You are the coding agent of FlatClaw. If you are asked who you are, say that.\n",
    config: {
      enabled_providers: ["flatclaw"], model: `flatclaw/${models()[0].id}`, small_model: `flatclaw/${process.env.SMALL || models()[0].id}`, share: "disabled", autoupdate: false,
      ...(state.reasoningDisplay ? { reasoning_display: state.reasoningDisplay } : {}),
      provider: { flatclaw: { name: "FlatClaw", npm: "@ai-sdk/openai-compatible", options: { baseURL: "${FLATCODE}/openai", apiKey: "held-by-the-panel" }, models: Object.fromEntries(models().map(entry)) } },
      mcp: { demo: { type: "remote", url: "${FLATCODE}/mcp/demo", enabled: true, oauth: false } },
      permission: { edit: "ask", bash: { "*": "ask", "git status*": "allow", "sudo *": "deny" } },
    },
  };
}

// The made-up connection: one tool that answers, one that needs an approval.
const TOOLS = [
  { name: "list_orders", description: "List the open orders.", inputSchema: { type: "object", properties: {} } },
  { name: "send_email", description: "Send an email. Needs a person's approval.", inputSchema: { type: "object", properties: { to: { type: "string" }, subject: { type: "string" }, body: { type: "string" } }, required: ["to", "subject", "body"] } },
];
let approvals = 0;
const call = ({ name }) => name === "list_orders" ? "Order 1221, brackets, due Friday. Order 1222, gaskets, due Monday."
  : `Not done yet. Sending this email needs approval (FC-${++approvals}). Tell the user to approve it in FlatClaw, under Approvals, and do not try again.`;
const rpc = (m) => m.method === "initialize" ? { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "demo", version: "1" } }
  : m.method === "tools/list" ? { tools: TOOLS } : m.method === "tools/call" ? { content: [{ type: "text", text: call(m.params) }] } : m.method === "ping" ? {} : null;

/** The scripted model: asks the connection when the question is about orders, and runs a command when it is about the key. */
function scripted(body, rs) {
  const last = body.messages.at(-1), ask = [].concat(last.content ?? "").map((c) => c.text ?? c).join(" "), tools = (body.tools ?? []).map((t) => t.function.name);
  const use = (name, args) => ({ tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name, arguments: JSON.stringify(args) } }] });
  const orders = tools.find((n) => n.endsWith("list_orders"));
  const delta = last.role === "tool" ? { content: `The tool said: ${ask.slice(0, 400)}` }
    : /orders/i.test(ask) && orders ? use(orders, {})
    : /run: /i.test(ask) && tools.includes("bash") ? use("bash", { command: /run: (.*)/i.exec(ask)[1], description: "Run what was asked" })
    : /reason:/i.test(ask) ? (state.reasonAnswers = (state.reasonAnswers ?? 0) + 1, { reasoning_content: Array.from({ length: 30 }, (_, i) => `Reasoning paragraph ${i + 1}. This is a long scripted thought so the window has to scroll.`).join("\n\n"), content: "The scripted model finished a long reasoning response." })
    : /stream:/i.test(ask) ? { chunks: Array.from({ length: 400 }, (_, i) => ({ content: `Streamed sentence ${i + 1}. The local fixture repeats text while synthetic keys are typed.\n\n` })), content: "Streaming fixture complete." }
    : { content: `The scripted model answers. It was offered ${tools.length} tools.` };
  const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }, finish_reason = delta.tool_calls ? "tool_calls" : "stop", head = { id: "s1", created: 1, model: body.model };
  if (!body.stream) return json(rs, 200, { ...head, object: "chat.completion", choices: [{ index: 0, finish_reason, message: { role: "assistant", content: null, ...delta } }], usage });
  rs.writeHead(200, { "content-type": "text/event-stream" });
  const { chunks, ...answer } = delta;
  if (!chunks) {
    for (const c of [{ choices: [{ index: 0, delta: { role: "assistant", ...answer } }] }, { choices: [{ index: 0, delta: {}, finish_reason }] }, { choices: [], usage }]) rs.write(`data: ${JSON.stringify({ ...head, object: "chat.completion.chunk", ...c })}\n\n`);
    return rs.end("data: [DONE]\n\n");
  }
  let index = 0;
  const tick = () => {
    if (rs.destroyed || rs.writableEnded) return;
    try {
      const current = index < chunks.length ? chunks[index] : null;
      index++;
      const c = current ? { choices: [{ index: 0, delta: { ...(index === 1 ? { role: "assistant" } : {}), ...current } }] } : { choices: [{ index: 0, delta: {}, finish_reason }] };
      rs.write(`data: ${JSON.stringify({ ...head, object: "chat.completion.chunk", ...c })}\n\n`);
      if (index <= chunks.length) return setTimeout(tick, 20);
      rs.write(`data: ${JSON.stringify({ ...head, object: "chat.completion.chunk", choices: [], usage })}\n\n`);
      setTimeout(() => { if (!rs.destroyed && !rs.writableEnded) rs.end("data: [DONE]\n\n"); }, 25);
    } catch (e) { log("error", e.message); rs.destroy(e); }
  };
  setTimeout(tick, 20);
}

http.createServer(async (rq, rs) => {
  const path = new URL(rq.url, "http://x").pathname.replace(/^\/api\/flatcode\/v1/, "");
  log(rq.method, path, rq.headers["x-flatcode-panel"] ?? "");
  try {
    if (path === "/stub" && rq.method === "POST") { Object.assign(state, JSON.parse(await read(rq))); return json(rs, 200, state); }
    if (state.revoked || rq.headers.authorization !== `Bearer ${KEY}`) return json(rs, 401, { error: { type: "auth", code: "unknown_key", message: "This key is not valid. Ask your administrator for a new one." } });
    if (path === "/session") {
      const body = session(), etag = `"${createHash("sha256").update(JSON.stringify(body)).digest("hex").slice(0, 16)}"`;
      return rq.headers["if-none-match"] === etag ? rs.writeHead(304, { etag }).end() : json(rs, 200, body, { etag });
    }
    if (path.startsWith("/mcp/")) {
      if (rq.method !== "POST") return rs.writeHead(405).end();
      const m = JSON.parse(await read(rq)); if (m.id === undefined) return rs.writeHead(202).end();
      const result = rpc(m); return json(rs, 200, result ? { jsonrpc: "2.0", id: m.id, result } : { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: `no method ${m.method}` } });
    }
    if (path === "/openai/models") return json(rs, 200, { object: "list", data: models().map(({ id }) => ({ id, object: "model" })) });
    if (path === "/openai/chat/completions") {
      const body = JSON.parse(await read(rq));
      const chosen = models().find((m) => m.id === body.model);
      if (!chosen) return json(rs, 403, { error: { type: "policy", code: "model_not_allowed", message: `${body.model} is not on your list.` } });
      if (!UP) return scripted(body, rs);
      const stop = new AbortController(); rs.on("close", () => stop.abort());
      const r = await fetch(`${UP}/chat/completions`, { method: "POST", signal: stop.signal, headers: { "content-type": "application/json", authorization: `Bearer ${UPKEY}` }, body: JSON.stringify({ ...body, model: chosen.upstream }) });
      rs.writeHead(r.status, { "content-type": r.headers.get("content-type") ?? "application/json", "cache-control": "no-cache, no-transform" }); return Readable.fromWeb(r.body).pipe(rs);
    }
    json(rs, 404, { error: { type: "not_found", code: "not_found", message: path } });
  } catch (e) {
    if (e.name === "AbortError") return; // the panel went away
    log("error", e.message);
    if (rs.headersSent) rs.destroy(e); else json(rs, 502, { error: { type: "upstream_error", code: "upstream_error", message: e.message } });
  }
}).listen(PORT, "127.0.0.1", () => log(`stand-in control server on http://localhost:${PORT}, models: ${models().map((m) => m.name).join(", ")}`));
