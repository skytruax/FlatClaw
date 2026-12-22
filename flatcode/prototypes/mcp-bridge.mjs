// Prototype of the connections route (ARCHITECTURE.md section 8): one of FlatClaw's MCP servers, which speak over standard input and output, offered to FlatCode
// over HTTP. With a check of the key, a list of denied tools, and approvals that are held back instead of sent.
//
//   SERVER=../../mcp/public/google-workspace ENTRY=build/index.js DENY=drive_upload,drive_download KEY=... node mcp-bridge.mjs [port]
//
// Not production code: one user, approvals only in memory, no end of idle processes. A tool that needs the person's
// sign-in asks the Portal for it, so calls work only with a Portal at PORTAL_BASE_URL and a valid CAPABILITY_TOKEN.
import http from "node:http";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const { KEY } = process.env, folder = resolve(process.env.SERVER ?? "."), entry = resolve(folder, process.env.ENTRY ?? "build/index.js"), port = Number(process.argv[2] ?? 4100);
if (!KEY) throw new Error("KEY is required");
const denied = new Set((process.env.DENY ?? "").split(",").filter(Boolean)), approvals = [], log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// The MCP library comes from the server's own folder, so this file needs no installation.
const require = createRequire(`${folder}/package.json`), lib = (p) => import(pathToFileURL(require.resolve(`@modelcontextprotocol/sdk/${p}`)).href);
const { Server } = await lib("server/index.js"), { StreamableHTTPServerTransport } = await lib("server/streamableHttp.js");
const { Client } = await lib("client/index.js"), { StdioClientTransport } = await lib("client/stdio.js");
const { ListToolsRequestSchema, CallToolRequestSchema } = await lib("types.js");

// The same environment the Portal gives the server for a person's agent (provisionManagedMcpForUser).
const env = { PATH: process.env.PATH, HOME: "/tmp", CAPABILITY_TOKEN: process.env.CAPABILITY_TOKEN ?? "prototype", PORTAL_BASE_URL: process.env.PORTAL_BASE_URL ?? "http://127.0.0.1:3000", OPENCLAW_AGENT_ID: "prototype", OPENCLAW_WORKSPACE_PATH: "/tmp" };
const child = new Client({ name: "flatcode-bridge", version: "0" }, {});
await child.connect(new StdioClientTransport({ command: "node", args: [entry], env }));

/** The request a tool composed but did not carry out, or null when the tool simply answered. */
function held(result) {
  const text = result.content?.[0]?.text ?? "";
  if (!text.includes("PENDING_HUMAN_APPROVAL")) return null;
  const envelope = JSON.parse(text);
  return envelope.status === "PENDING_HUMAN_APPROVAL" ? envelope : null;
}

function bridge() {
  const server = new Server({ name: "flatclaw", version: "0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const { tools } = await child.listTools(), allowed = tools.filter((t) => !denied.has(t.name));
    log(`tools/list: ${allowed.length} of ${tools.length}`);
    return { tools: allowed };
  });
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    if (denied.has(params.name)) { log("denied", params.name); return { isError: true, content: [{ type: "text", text: "Your administrator has not allowed this tool." }] }; }
    const result = await child.callTool({ name: params.name, arguments: params.arguments ?? {} }), envelope = held(result);
    if (!envelope) { log("called", params.name, result.isError ? "error" : "ok"); return result; }
    const id = `FC-${approvals.length + 1}`;
    approvals.push({ id, tool: params.name, request: envelope.composedRequest });
    log("held", id, params.name, `to ${envelope.composedRequest?.url ?? "?"}`);
    return { content: [{ type: "text", text: `Not done yet. ${envelope.approval?.title ?? params.name} needs approval (${id}). Tell the user to approve it in FlatClaw, under Approvals, and do not try again.` }] };
  });
  return server;
}

http.createServer(async (req, res) => {
  if (req.headers.authorization !== `Bearer ${KEY}`) return void res.writeHead(401, { "content-type": "application/json" }).end('{"error":{"code":"unknown_key","message":"This key is not valid."}}');
  const server = bridge(), transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => { void transport.close(); void server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res);
}).listen(port, "127.0.0.1", async () => log(`bridge on http://127.0.0.1:${port}, ${(await child.listTools()).tools.length} tools behind it`));
