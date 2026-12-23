// A local stand-in for the control server. Test both clients without a running tenant.
// It speaks the contract in ../CONTRACT.md with one user, one key and one made-up connection. No dependencies.
//
//   node control-stub.mjs [port]                                                             a scripted model answers
//   UPSTREAM=https://host/openai/v1 UPSTREAM_KEY=... MODELS=id,id node control-stub.mjs      a real model answers
//
// The first of MODELS is the default, and SMALL names the one for titles. An entry may be JSON instead of an id:
// MODELS='[{"id":"kimi","upstream":"moonshotai/Kimi-K3.1-Pro","name":"Kimi K3.1 Pro","images":true}]'. STUB_KEY is the key.
// It listens on this computer only. POST /stub, without a key, changes what the server says while it runs:
// {"models":["a","b"]}, {"revoked":true}, {"notice":"Maintenance tonight"}, {"agentAvailable":false}.
// {"reasoning":{"scripted":{"levels":["low","high"],"default":"low","locked":false}}} enables the effort picker.
import http from "node:http";
import { Readable } from "node:stream";
import { createHash } from "node:crypto";
import { inventory, probes, review, rpc as inventoryRpc, services } from "./tool-inventory.mjs";

const PORT = Number(process.argv[2] ?? 4200), KEY = process.env.STUB_KEY ?? "flatcode_ana_0000", UP = process.env.UPSTREAM, UPKEY = process.env.UPSTREAM_KEY ?? "";
const listed = process.env.MODELS ?? "scripted", state = { models: listed.startsWith("[") ? JSON.parse(listed) : listed.split(","), revoked: false, notice: null, reasoningDisplay: null };
/** A model as the server knows it. `upstream` never leaves the server. */
const model = (m) => (typeof m === "string" ? { id: m, upstream: m, name: m.split("/").pop() } : { upstream: m.id, name: m.id, ...m });
const models = () => state.models.map(model).filter((entry) => entry.id !== "default");
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const json = (rs, code, o, h = {}) => rs.writeHead(code, { "content-type": "application/json", ...h }).end(JSON.stringify(o));
const read = async (rq) => { const b = []; for await (const c of rq) b.push(c); return Buffer.concat(b).toString("utf8"); };
const files = new Map([["personal", new Map()], ["estimates", new Map([["Bid.csv", Buffer.from("Item,Cost\nCleanup,1200\n")]])]]);
const crate = { id: `crate-${"a".repeat(32)}`, name: "Project team", kind: "flatcrate" };
files.set(crate.id, new Map([["Shared.csv", Buffer.from("Item,Count\nBrackets,2\n")]]));
const mode = (id) => id === crate.id ? (state.readOnly ? "read" : "write") : id === review.id ? "review" : "personal";
const catalog = (id) => inventory(mode(id), state.expanded);
const large = () => !UP && state.inventory === true;

/** The answer to GET /session: who the user is, and their rules. */
function session(workspaceId, essentials = false) {
  const connections = large() ? Object.keys(catalog(workspaceId)) : [workspaceId === crate.id ? "team" : "demo"];
  const connectionAccess = workspaceId === "personal" ? {} : Object.fromEntries(connections.map(id => [id, mode(workspaceId)]));
  if (essentials) connections.unshift("essentials");
  const entry = (m) => [m.id, { name: m.name, reasoning: true, tool_call: true, ...(m.images ? { attachment: true, modalities: { input: ["text", "image"], output: ["text"] } } : {}),
    limit: { context: m.context ?? 524288, input: m.input ?? 262144, output: m.output ?? 32000 } }];
  return {
    server: { name: "Example Company", approvalsUrl: `http://127.0.0.1:${PORT}/me/approvals`, minimumPanel: "7.9.1" },
    user: { name: "Ana Reyes", id: createHash("sha256").update("stand-in-user").digest("hex") }, workspaceId,
    ...(essentials && { connectionAccess, builtInTools: builtIns.map(tool => tool.name) }),
    ...(large() && { workspaceRevision: mode(workspaceId), toolRevision: state.expanded ? "expanded" : "standard" }),
    modelSources: Object.fromEntries(models().map((m) => [m.id, m.source ?? "primary"])),
    ...(state.reasoning && { reasoning: Object.fromEntries(models().filter((m) => Object.hasOwn(state.reasoning, m.id)).map((m) => [m.id, state.reasoning[m.id]])) }),
    notice: state.notice,
    managed: { providers: true, mcp: true, rules: true },
    instructions: "Your name is FlatCode. You are the coding agent of FlatClaw. If you are asked who you are, say that.\n",
    config: {
      enabled_providers: ["flatclaw"], model: `flatclaw/${models()[0].id}`, small_model: `flatclaw/${process.env.SMALL || models()[0].id}`, share: "disabled", autoupdate: false,
      ...(state.reasoningDisplay ? { reasoning_display: state.reasoningDisplay } : {}),
      provider: { flatclaw: { name: "FlatClaw Gateway", npm: "@ai-sdk/openai-compatible", options: { baseURL: "${FLATCODE}/openai", apiKey: "held-by-the-panel" }, models: Object.fromEntries(models().map(entry)) } },
      mcp: Object.fromEntries(connections.map((id) => [id, { type: "remote", url: "${FLATCODE}/mcp/" + id, enabled: true, oauth: false }])),
      permission: { edit: "ask", bash: { "*": "ask", "git status*": "allow", "sudo *": "deny" } },
    },
  };
}

const builtIns = [["count_text", "text"], ["web_search", "query"], ["web_fetch", "url"]].map(([name, key]) => ({
  name, description: `Offline fixture: ${name}`, _meta: { "flatclaw/automatic": true },
  inputSchema: { type: "object", properties: { [key]: { type: "string" } }, required: [key] },
}));

// The demo team has explicitly selected send_email for human review.
const TOOLS = [
  { name: "list_orders", _meta: { "flatclaw/authorized": true }, description: "List the open orders.", inputSchema: { type: "object", properties: {} } },
  { name: "send_email", _meta: { "flatclaw/requiresApproval": true }, description: "Send an email. Needs a person's approval.", inputSchema: { type: "object", properties: { to: { type: "string" }, subject: { type: "string" }, body: { type: "string" } }, required: ["to", "subject", "body"] } },
];
const pending = [];
let approvals = 0;
function call({ name }, service) {
  if (name === "list_orders") return "Order 1221, brackets, due Friday. Order 1222, gaskets, due Monday.";
  const reference = `FC-${(++approvals).toString(16).toUpperCase().padStart(20, "0")}`;
  pending.unshift({ source: "gateway", service, at: Date.now(), reference });
  if (pending.length > 51) pending.pop();
  return `Not done yet. This action needs approval (${reference}). Tell the user to review it in FlatClaw, under Approvals, and do not try again.`;
}
const rpc = (m, service) => m.method === "initialize" ? { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "demo", version: "1" } }
  : m.method === "tools/list" ? { tools: TOOLS } : m.method === "tools/call" ? { content: [{ type: "text", text: call(m.params, service) }] } : m.method === "ping" ? {} : null;

/** The scripted model: asks the connection when the question is about orders, and runs a command when it is about the key. */
function scripted(body, rs, requested, workspace) {
  const last = body.messages.at(-1), ask = [].concat(last.content ?? "").map((c) => c.text ?? c).join(" "), tools = (body.tools ?? []).map((t) => t.function.name);
  const use = (name, args) => ({ tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name, arguments: JSON.stringify(args) } }] });
  const orders = tools.find((n) => n.endsWith("list_orders"));
  // Background title requests can quote the same text but have no tools.
  const probe = large() && tools.length > 0 && /inventory: (\w+)/i.exec(ask)?.[1];
  function checkInventory() {
    const set = workspace === "local" ? inventory("local") : catalog(workspace);
    const expected = Object.entries(set).flatMap(([id, names]) => names.map((name) => `${id}_${name}`));
    const offered = tools.filter((name) => services.some((id) => name.startsWith(`${id}_`)));
    const exact = expected.length === offered.length && expected.every((name) => offered.includes(name));
    if (probe === "count") return { content: `${exact ? "Complete" : "Unexpected"} catalog: ${offered.length}.` };
    const id = probe === "write" ? "slack" : probe;
    const name = probe === "write" ? "slack_send_message" : `${id}_${probes[id]}`;
    return offered.includes(name) ? use(name, { sample: id }) : { content: "Not offered by this workspace." };
  }
  function checklist() {
    if (!state.todoFixture || !tools.includes("todowrite")) return;
    const content = "Verify the fixture result";
    const save = status => use("todowrite", { todos: [{ content, status, priority: "high" }] });
    if (last.role === "tool" && ask.includes(content)) {
      if (state.reminders) return { content: "Checklist verified." };
      return { chunks: Array.from({ length: 250 }, (_, i) => ({ content: i ? " step" : "Working on fixture" })) };
    }
    if (last.role !== "user") return;
    if (ask.includes("FlatCode to-do check.")) {
      state.reminders = (state.reminders ?? 0) + 1;
      return ask.includes(content) ? save("completed") : { content: "Missing board" };
    }
    if (ask.includes("start checklist")) return save("in_progress");
    if (ask.includes("follow up first")) return { content: "Answered the follow-up first." };
  }
  function memory() {
    if (!tools.length && ask.startsWith("```kilo-memory-evidence-v1") && ask.includes("long capture fixture")) {
      const result = ask.includes("## close_reason")
        ? { operations: [{ op: "upsert_environment_fact", section: "Tooling", key: "formatter", value: "The project formatter is Topaz." }] }
        : { topic: "Formatter", summary: "The project uses Topaz for formatting." };
      return { content: JSON.stringify(result) };
    }
    if (!tools.length) return;
    const request = JSON.stringify(body.messages.findLast(m => m.role === "user")?.content ?? "");
    if (request.includes("location fixture")) {
      const context = JSON.stringify(body.messages.filter(m => m.role === "system" || m.role === "developer"));
      const seen = ["Moonstone", "Beryl", "Zircon", "Calcite"].filter(word => context.includes(word));
      return { content: `Location fixture: ${seen.join(", ") || "none"}.` };
    }
    if (request.includes("formatter recall fixture")) {
      if (last.role === "tool") return { content: ask.includes("Topaz") ? "Formatter recalled in new chat." : "Missing formatter." };
      if (tools.includes("kilo_memory_recall")) return use("kilo_memory_recall", { mode: "typed", query: "formatter" });
      return { content: "Missing recall tool." };
    }
    if (!tools.includes("glob") || !request.includes("long capture fixture")) return;
    const count = body.messages.filter(m => m.role === "tool").length;
    if (count < 25) return use("glob", { pattern: `sample-${count}.js` });
    return { content: "Long turn finished. The project uses Topaz for formatting." };
  }
  const delta = memory() ?? checklist() ?? (last.role === "tool" ? { content: `The tool said: ${ask.slice(0, 400)}` }
    : probe ? checkInventory()
    : /Scheduled model switch\./.test(ask) ? { content: `Continued with ${body.model}.` }
    : /timer check/i.test(ask) ? { content: `Timer check answered by ${body.model}.` }
    : /effort check/i.test(ask) ? { content: `Requested: ${requested ?? "omitted"}. Applied: ${body.reasoning_effort ?? "unset"}.` }
    : /search: /i.test(ask) && tools.includes("semantic_search") ? use("semantic_search", { query: /search: (.*)/i.exec(ask)[1] })
    : /orders/i.test(ask) && orders ? use(orders, {})
    : /run: /i.test(ask) && tools.includes("bash") ? use("bash", { command: /run: (.*)/i.exec(ask)[1], description: "Run what was asked" })
    : /reason:/i.test(ask) ? (state.reasonAnswers = (state.reasonAnswers ?? 0) + 1, { reasoning_content: Array.from({ length: 30 }, (_, i) => `Reasoning paragraph ${i + 1}. This is a long scripted thought so the window has to scroll.`).join("\n\n"), content: "The scripted model finished a long reasoning response." })
    : /stream:/i.test(ask) ? { chunks: Array.from({ length: 400 }, (_, i) => ({ content: `Streamed sentence ${i + 1}. The local fixture repeats text while synthetic keys are typed.\n\n` })), content: "Streaming fixture complete." }
    : { content: `The scripted model answers. It was offered ${tools.length} tools.` });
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
    } catch { log("Could not send a scripted stream."); rs.destroy(); }
  };
  setTimeout(tick, 20);
}

http.createServer(async (rq, rs) => {
  const path = new URL(rq.url, "http://x").pathname.replace(/^\/api\/flatcode\/v1/, "");
  log(rq.method, path, rq.headers["x-flatcode-panel"] ?? "");
  try {
    if (path === "/stub" && rq.method === "POST") { Object.assign(state, JSON.parse(await read(rq))); return json(rs, 200, state); }
    if (large() && path === "/local/chat/completions") {
      if (rq.headers.authorization !== "Bearer scripted-local" || Object.keys(rq.headers).some((name) => /^x-flat(claw|code)-/.test(name))) {
        return json(rs, 403, { error: { message: "Incorrect direct credentials." } });
      }
      return scripted(JSON.parse(await read(rq)), rs, undefined, "local");
    }
    if (state.revoked || rq.headers.authorization !== `Bearer ${KEY}`) return json(rs, 401, { error: { type: "auth", code: "unknown_key", message: "This key is not valid. Ask your administrator for a new one." } });
    const workspace = rq.headers["x-flatclaw-workspace"] ?? "personal";
    const crates = (state.member === false ? [] : large() ? [crate, review] : [crate]).map(c => ({ ...c, files: state.filesReadOnly ? "read" : "write" }));
    if (workspace !== "personal" && !crates.some((c) => workspace === c.id)) return json(rs, 403, { error: { code: "workspace_not_allowed", message: "Workspace unavailable." } });
    if (state.agentAvailable === false || !models().length) {
      if (path === "/session" || path === "/openai/models") return json(rs, 503, { error: { type: "policy", code: "inference_unavailable", message: "Check your OpenClaw agent with your administrator." } });
      if (path === "/openai/chat/completions") return json(rs, 502, { error: { type: "policy", code: "upstream_error", message: "Your OpenClaw model is unavailable." } });
    }
    if (path === "/approvals" || path === "/scheduled-tasks") {
      if (rq.method !== "GET") return rs.writeHead(405).end();
      if (rq.headers["x-flatclaw-workspace"] != null || rq.url.includes("?")) return rs.writeHead(400).end();
      if (state.agentAvailable === false) return json(rs, 403, { error: { code: "no_agent" } });
      if (path === "/scheduled-tasks") return json(rs, 200, { tasks: [] });
      return json(rs, 200, { pending: pending.slice(0, 50), resolved: [], incomplete: false, truncated: pending.length > 50 });
    }
    if (path === "/session") {
      const body = session(workspace, rq.headers["x-flatclaw-essentials"] === "1"), etag = `"${createHash("sha256").update(JSON.stringify(body)).digest("hex").slice(0, 16)}"`;
      return rq.headers["if-none-match"] === etag ? rs.writeHead(304, { etag }).end() : json(rs, 200, body, { etag });
    }
    if (path === "/workspaces") return json(rs, 200, { workspaces: [{ id: "personal", name: "My files" }, { id: "estimates", name: "Estimating" }, ...(rq.headers["x-flatclaw-flatcrates"] === "1" ? crates : [])] });
    if (path.startsWith("/workspaces/")) {
      const folder = files.get(path.slice("/workspaces/".length));
      if (!folder || (folder === files.get(crate.id) && state.member === false)) return json(rs, 404, { error: { message: "Workspace unavailable." } });
      const params = new URL(rq.url, "http://local").searchParams, name = params.get("path");
      const item = ([name, bytes]) => ({ name, path: name, directory: false, size: bytes.length });
      if (!name && rq.method === "GET") return json(rs, 200, { files: [...folder].map(item) });
      if (rq.method === "POST" && name && !name.includes("/")) {
        if (state.filesReadOnly && crates.some(c => files.get(c.id) === folder)) return json(rs, 403, { error: { message: "Read-only workspace." } });
        if (folder.has(name)) return json(rs, 409, { error: { message: "File exists." } });
        const bytes = []; for await (const chunk of rq) bytes.push(chunk);
        folder.set(name, Buffer.concat(bytes));
        return json(rs, 201, { file: item([name, folder.get(name)]) });
      }
      if (params.get("download") === "1" && folder.has(name)) return rs.writeHead(200, { "content-type": "application/octet-stream" }).end(folder.get(name));
      return json(rs, 404, { error: { message: "File unavailable." } });
    }
    if (path.startsWith("/mcp/")) {
      const id = path.slice("/mcp/".length);
      if (!Object.hasOwn(session(workspace, true).config.mcp, id)) return json(rs, 403, { error: { code: "tool_not_allowed", message: "Connection unavailable." } });
      if (rq.method !== "POST") return rs.writeHead(405).end();
      const m = JSON.parse(await read(rq)); if (m.id === undefined) return rs.writeHead(202).end();
      if (id === "essentials" && m.method === "tools/list") return json(rs, 200, { jsonrpc: "2.0", id: m.id, result: {
        tools: builtIns,
      } });
      if (id === "essentials" && m.method === "tools/call") {
        const tool = builtIns.find(t => t.name === m.params?.name);
        const input = tool && m.params?.arguments?.[tool.inputSchema.required[0]];
        if (typeof input !== "string") return json(rs, 400, { error: { message: "Invalid tool request." } });
        const fixture = { title: "Offline fixture", url: "https://example.org/", snippet: "Sample result" };
        const text = tool.name === "count_text" ? `Characters: ${[...input].length}` :
          JSON.stringify(tool.name === "web_search" ? { results: [fixture] } : { ...fixture, text: fixture.snippet });
        return json(rs, 200, { jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text }] } });
      }
      const result = large() && id !== "essentials" ? inventoryRpc(id, catalog(workspace)[id], m, mode(workspace)) : rpc(m, id);
      if (large() && m.method === "tools/list" && !m.params?.cursor) state.lists = (state.lists ?? 0) + 1;
      if (large() && m.method === "tools/call" && result.isError) state.denials = (state.denials ?? 0) + 1;
      return json(rs, 200, result ? { jsonrpc: "2.0", id: m.id, result } : { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: `no method ${m.method}` } });
    }
    if (path === "/openai/models") return json(rs, 200, { object: "list", data: models().map(({ id }) => ({ id, object: "model" })) });
    if (path === "/openai/chat/completions") {
      const body = JSON.parse(await read(rq));
      const chosen = models().find((m) => m.id === body.model);
      if (!chosen) return json(rs, 403, { error: { type: "policy", code: "model_not_allowed", message: `${body.model} is not on your list.` } });
      const requested = body.reasoning_effort;
      if (state.reasoning) {
        const rule = Object.hasOwn(state.reasoning, chosen.id) && state.reasoning[chosen.id];
        if (requested !== undefined && !rule?.levels?.includes(requested)) {
          return json(rs, 400, { error: { type: "policy", code: "invalid_effort", message: "Unsupported reasoning effort." } });
        }
        const effort = rule?.locked ? rule.levels[0] : requested ?? rule?.default;
        if (effort != null) body.reasoning_effort = effort;
      }
      if (!UP) return scripted(body, rs, requested, workspace);
      const stop = new AbortController(); rs.on("close", () => stop.abort());
      const r = await fetch(`${UP}/chat/completions`, { method: "POST", signal: stop.signal, headers: { "content-type": "application/json", authorization: `Bearer ${UPKEY}` }, body: JSON.stringify({ ...body, model: chosen.upstream }) });
      rs.writeHead(r.status, { "content-type": r.headers.get("content-type") ?? "application/json", "cache-control": "no-cache, no-transform" }); return Readable.fromWeb(r.body).pipe(rs);
    }
    json(rs, 404, { error: { type: "not_found", code: "not_found", message: path } });
  } catch (e) {
    if (e.name === "AbortError") return; // the panel went away
    log("The stand-in could not process the request.");
    if (rs.headersSent) rs.destroy(); else json(rs, 502, { error: { type: "upstream_error", code: "upstream_error", message: "The stand-in could not process the request." } });
  }
}).listen(PORT, "127.0.0.1", () => log(`stand-in control server on http://localhost:${PORT}, models: ${models().map((m) => m.name).join(", ")}`));
