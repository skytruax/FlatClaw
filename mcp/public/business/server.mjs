import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { catalog } from "./catalog.mjs";
import { providerAuth } from "./auth.mjs";
import { request } from "./request.mjs";
import { argumentsProblem, errorProblem, problemError, problems } from "../problems.mjs";

const validator = new AjvJsonSchemaValidator();
const checks = new WeakMap();

export function createServer(id, token, fetcher = fetch, mode = "read") {
  const service = catalog.find(s => s.id === id);
  if (!service) throw new Error("Unknown integration");
  const auth = providerAuth(id, service.headers, token);
  const allowed = new Map();
  for (const op of service.operations) {
    if (op.write && mode !== "write") continue;
    if (id === "discord" && !token.startsWith("bot:") && !["get_profile", "list_servers"].includes(op.name)) continue;
    allowed.set(op.name, op);
  }
  const server = new Server({ name: id, version: "1.0.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: Array.from(allowed.values(), op => ({
    name: op.name, description: op.write ? `Requires approval. ${op.description}` : op.description,
    inputSchema: op.inputSchema, annotations: { readOnlyHint: !op.write, destructiveHint: op.write },
  })) }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
    try {
      const op = allowed.get(params.name);
      if (!op || params.task) throw problemError(problems.arguments);
      if (!checks.has(op)) checks.set(op, validator.getValidator(op.inputSchema));
      const args = params.arguments ?? {};
      const checked = checks.get(op)(args);
      if (!checked.valid) throw problemError(argumentsProblem(checked.errorMessage));
      const text = await request(service, op, args, auth, fetcher, signal);
      return { content: [{ type: "text", text }] };
    } catch (error) {
      return { isError: true, content: [{ type: "text", text: errorProblem(error) }] };
    }
  });
  return server;
}
