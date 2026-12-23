import { isDeepStrictEqual } from "node:util";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema, InitializedNotificationSchema, InitializeRequestSchema, ListToolsRequestSchema,
  PingRequestSchema, ToolSchema, type CallToolResult, type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { assertAgentId, gatewayMode } from "@/lib/gateways/paths";
import { clientForRecord, gatewayRecord } from "@/lib/gateways/registry";
import { reportFailure } from "@/lib/http/failure";
import { publicOrigin } from "@/lib/http/public-origin";
import { getGatewayClient } from "@/lib/openclaw/adapter";
import { findAgentEntry } from "@/lib/openclaw/agent-roster";
import { readGatewayConfig } from "@/lib/openclaw/gateway-config";
import { gatewayOwner, refused, scopedUser, type GatewayUser } from "./access";
import { readJson } from "./completion";
import { enabledEssentials, type EssentialTool } from "./essentials-settings";
import { createPdf } from "./pdf";
import { python } from "./python";
import { reserveBudget } from "./usage";

function result(text: string, isError = false): CallToolResult {
  return { content: [{ type: "text", text }], isError };
}

// Never pass through parser, library or worker diagnostics. Only these fixed
// messages from our two helpers are intended for the caller.
const publicErrors = new Set([
  "PDF contains unsupported characters. Use Western European text.",
  "PDF exceeds 40 pages.", "PDF exceeds 1 MiB.", "Could not render PDF.",
  "Use simple math, statistics or decimal imports only. Dynamic code is disabled.",
  "Python is busy. Try again shortly.", "The Python worker is unavailable.",
  "Python took too long to start. Try again shortly.",
  "Python failed. Check syntax and supported operations.",
  "Python exceeded a memory, recursion or output limit.", "Python calculation timed out.",
]);

function tool<T extends z.ZodObject>(schema: T, description: string, invalid: string,
  run: (args: z.infer<T>, signal: AbortSignal) => CallToolResult | Promise<CallToolResult>) {
  const { properties, required } = z.toJSONSchema(schema);
  const inputSchema = ToolSchema.shape.inputSchema.parse({ type: "object", properties, required, additionalProperties: false });
  return {
    description, inputSchema,
    async invoke(args: unknown, signal: AbortSignal) {
      try {
        const input = schema.safeParse(args);
        if (!input.success) return result(invalid, true);
        signal.throwIfAborted();
        return await run(input.data, signal);
      } catch (error) {
        if (signal.aborted) return result("The tool request was canceled.", true);
        if (error instanceof Error && publicErrors.has(error.message)) return result(error.message, true);
        // Anything else is a fault of ours or of a library, not of the request.
        reportFailure("Built-in tool failed unexpectedly", error);
        return result("The built-in tool could not finish.", true);
      }
    },
  };
}

const text = z.string().max(64_000).refine(s => s.isWellFormed() && Buffer.byteLength(s) <= 64_000);
const catalog = {
  create_pdf: tool(z.strictObject({ title: z.string().min(1).max(120).refine(s => !!s.trim()), text: text.min(1).refine(s => !!s.trim()) }),
    "Prepare a PDF for the user to save locally, not an upload. Supply a title (120 characters max) and Western European text (64,000 UTF-8 bytes max). Use # headings and simple lists. Up to 40 pages and 1 MiB.",
    "Provide only a nonempty title up to 120 characters and text up to 64,000 UTF-8 bytes.",
    async ({ title, text }) => {
      const blob = Buffer.from(await createPdf(title, text)).toString("base64");
      return { content: [
        { type: "text", text: "PDF prepared for local saving." },
        { type: "resource", resource: { uri: "flatclaw://document/report.pdf", mimeType: "application/pdf", blob } },
      ] };
    }),
  run_python: tool(z.strictObject({ code: z.string().min(1).max(8_000).refine(s => !!s.trim() && s.isWellFormed() && Buffer.byteLength(s) <= 8_000) }),
    "Calculate with an isolated Python subset. Use print or a final expression. Simple math, statistics and decimal imports only, one per line. No files, network, installed software or saved state. Up to 8,000 UTF-8 bytes of code, 0.5 s of execution and 16 KiB of output.",
    "Provide only nonempty Python code up to 8,000 UTF-8 bytes.",
    async ({ code }, signal) => result(await python(code, signal))),
  count_text: tool(z.strictObject({ text }),
    "Count whitespace-separated words, Unicode characters (code points), lines including a trailing blank line, and bytes in supplied text up to 64,000 UTF-8 bytes.",
    "Provide only a text string up to 64,000 UTF-8 bytes.",
    ({ text }) => result(JSON.stringify({
      words: text.match(/\S+/gu)?.length ?? 0, characters: [...text].length,
      lines: text ? text.split(/\r\n|[\r\n\u2028\u2029]/).length : 0, bytes: Buffer.byteLength(text),
    }))),
  summarize_numbers: tool(z.strictObject({ values: z.array(z.number()).min(1).max(1000) }),
    "Calculate count, sum, mean, median, minimum and maximum for 1 to 1,000 finite numbers using floating-point arithmetic.",
    "Provide only values, an array of 1 to 1,000 finite numbers.",
    ({ values }) => {
      const count = values.length;
      const sum = values.reduce((total, n) => total + n, 0);
      if (!Number.isFinite(sum)) return result("The sum is out of range. Use smaller numbers.", true);
      values.sort((a, b) => a - b);
      const mid = Math.floor(count / 2);
      const median = count % 2 ? values[mid] : values[mid - 1] / 2 + values[mid] / 2;
      return result(JSON.stringify({ count, sum, mean: sum / count, median, min: values[0], max: values[count - 1] }));
    }),
} satisfies Record<EssentialTool, unknown>;

function definition(name: EssentialTool): Tool {
  const { description, inputSchema } = catalog[name];
  const automatic = name === "run_python" || name === "count_text" || name === "summarize_numbers";
  return { name, description, inputSchema, ...(automatic && { _meta: { "flatclaw/automatic": true } }) };
}

const message = z.union([ListToolsRequestSchema, CallToolRequestSchema, InitializeRequestSchema, InitializedNotificationSchema, PingRequestSchema]);
const denied = () => refused(403, "tool_not_allowed", "Built-in tools require Gateway access and an active agent.");

// Like managed connections, use one SDK server per POST. There is deliberately
// no provider, credential, remote catalog or upstream fallback for this id.
export async function handleEssentials(req: Request, user: GatewayUser, browser?: EssentialTool[]) {
  if (!user.agentId || ((browser || req.headers.has("origin")) && req.headers.get("origin") !== publicOrigin(req))) return denied();
  if (req.method !== "POST") {
    const response = refused(405, "method_not_allowed", "Use POST for built-in tools.");
    response.headers.set("Allow", "POST");
    return response;
  }
  let body: unknown, args: unknown;
  try {
    body = await readJson(req, 128 * 1024);
    // Avoid the SDK embedding invalid parameter details in JSON-RPC errors.
    const rpc = message.safeParse(body);
    if (!rpc.success) return refused(400, "invalid_request", "Send one valid MCP request.");
    if (browser && rpc.data.method !== "tools/list" && rpc.data.method !== "tools/call") {
      return refused(400, "invalid_request", "Use tools/list or tools/call.");
    }
    // Apply the strict schema to the original object. The SDK's record parser
    // otherwise drops special keys such as __proto__ before validation.
    if (rpc.data.method === "tools/call") args = (body as typeof rpc.data).params.arguments;
  } catch (error) {
    if (error instanceof RangeError) return refused(413, "request_too_large", "Use a tool request up to 128 KiB.");
    return refused(400, "invalid_request", "Send one valid MCP request.");
  }

  const server = new Server({ name: "flatclaw", version: "1" }, { capabilities: { tools: {} } });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  try {
    // Browser requests already verified the live roster in sessionPolicy. A
    // stateless device POST does not need a preceding session request.
    if (!browser) {
      assertAgentId(user.agentId);
      const perUser = gatewayMode() === "per-user";
      const record = perUser ? await gatewayRecord(user.agentId) : null;
      if (perUser && record?.userId !== user.userId) return denied();
      const { blob } = await readGatewayConfig(record ? clientForRecord(record) : getGatewayClient());
      const agent = findAgentEntry(blob, user.agentId);
      if (!agent || typeof agent !== "object" || Array.isArray(agent)) return denied();
    }
    let failure: Response | undefined;
    function allowed() {
      const owner = gatewayOwner(user.keyId);
      const current = owner && scopedUser(owner, user.crateId);
      if (!current || !isDeepStrictEqual(current, user)) failure = denied();
      const enabled = enabledEssentials();
      if (browser && !isDeepStrictEqual(browser, enabled)) {
        failure = refused(409, "access_changed", "Built-in tools changed. Refresh this workspace.");
      }
      return failure ? [] : enabled;
    }
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: allowed().map(definition) }));
    server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      const name = allowed().find(tool => tool === params.name);
      if (!name) return result("This built-in tool is not enabled. Ask your administrator.", true);
      // Honor the member's shared weekly limit without billing model tokens.
      const budget = reserveBudget(user.userId, user.access.weeklyTokenLimit, 0, 0);
      if (budget.denied) {
        const problem = budget.denied === "busy" ? "Your Gateway is busy. Try again shortly." : "You reached your weekly token limit.";
        failure = refused(429, budget.denied, problem);
        failure.headers.set("Retry-After", String(budget.retryAfter));
        return result(problem, true);
      }
      budget.release();
      return catalog[name].invoke(args, req.signal);
    });
    await server.connect(transport);
    const response = await transport.handleRequest(req, { parsedBody: body });
    if (failure) return failure;
    if (!response.ok) return refused(response.status, "invalid_request", "The MCP request was not valid.");
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    if (!req.signal.aborted) reportFailure("Built-in tool request could not be completed", error);
    return refused(502, "upstream_error", "The Gateway could not complete the built-in tool request.");
  } finally {
    await server.close();
  }
}
