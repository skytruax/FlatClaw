import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { catalog } from "./catalog.mjs";
import { errorProblem, problemError, problems, statusProblem } from "../problems.mjs";

const slots = /\{(\w+)\}/g;
const identifier = /^[\w=-][\w.=-]{0,149}$/;
function schema(op) {
  const properties = Object.fromEntries(Array.from(op.path.matchAll(slots), ([, key]) =>
    [key, { type: "string", pattern: identifier.source }]));
  if (op.query) properties.query = { type: "string", minLength: 1, maxLength: 400 };
  return { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
}

async function request(service, op, args, token, fetcher) {
  const expected = schema(op).required;
  if (Object.keys(args).length !== expected.length || expected.some(k => typeof args[k] !== "string")) throw problemError(problems.arguments);
  const url = new URL(service.base + op.path.replace(slots, (_, key) => {
    if (!identifier.test(args[key])) throw problemError(problems.arguments);
    return encodeURIComponent(args[key]);
  }));
  const headers = new Headers({ Accept: "application/json" });
  for (const [k, v] of Object.entries(service.headers)) headers.set(k, v.replace("{token}", () => token));
  const body = op.body && { ...op.body };
  if (op.query) {
    const q = args.query.trim();
    if (!q || q.length > 400) throw problemError(problems.arguments);
    if (body) body[op.query] = q;
    else url.searchParams.set(op.query, q);
  }
  if (body) headers.set("Content-Type", "application/json");
  const result = await fetcher(url, { headers, redirect: "error", credentials: "omit", signal: AbortSignal.timeout(15_000),
    method: body ? "POST" : "GET", body: JSON.stringify(body) });
  if (!result.ok || !result.body) {
    await result.body?.cancel();
    // The status is a number the provider chose. Its body and headers stay here.
    throw problemError(result.ok ? problems.empty : statusProblem(result.status));
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of result.body) {
    size += chunk.byteLength;
    if (size > 4 * 1024 * 1024) throw new Error("Response too large");
    chunks.push(chunk);
  }
  const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  // Cloudflare answers every success with an empty errors list.
  if ((Array.isArray(data?.errors) ? data.errors.length : data?.errors) || data?.success === false) throw problemError(problems.rejected);
  const text = JSON.stringify(data, (key, value) => /password|passwd|token|private_key|secret|start_url|join_url|^env$|^environment$/i.test(key) ? undefined : value);
  if (text.includes(JSON.stringify(token).slice(1, -1))) throw new Error("Credential in result");
  return text.length <= 100000 ? text : `${text.slice(0, 100000)}\n[Result truncated]`;
}

export function createServer(id, token, fetcher = fetch) {
  const service = catalog.find(s => s.id === id);
  if (!service || !token) throw new Error("Unknown integration or missing credential");
  const server = new Server({ name: id, version: "1.0.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: service.operations.map(op => ({
    name: op.name, description: op.description, inputSchema: schema(op), annotations: { readOnlyHint: true },
  })) }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    try {
      const op = service.operations.find(o => o.name === params.name);
      if (!op) throw new Error("Unknown operation");
      const text = await request(service, op, params.arguments ?? {}, token, fetcher);
      return { content: [{ type: "text", text }] };
    } catch (error) {
      // Never relay provider errors, headers or URLs to a model. One fixed
      // sentence says whether to change the arguments, reconnect or wait.
      return { isError: true, content: [{ type: "text", text: errorProblem(error) }] };
    }
  });
  return server;
}
