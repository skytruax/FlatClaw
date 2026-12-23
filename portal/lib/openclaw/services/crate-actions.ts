import { createHash } from "node:crypto";
import { CallToolResultSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { z } from "zod";
import { PENDING_STATUS } from "../approvals";
import { getManagedMcpService } from "../managed-mcp";
import { serviceModeFor } from "@/lib/flatcode/crates";
import { figmaTools } from "./figma-tools";
import { hosted } from "./hosted-tools";

const sealedAction = z.strictObject({
  tool: z.string(), arguments: z.record(z.string(), z.unknown()),
  binding: z.string(), definition: z.string(),
});

export function definition(tool: Tool) {
  return createHash("sha256").update(JSON.stringify([tool.name, tool.description, tool.inputSchema])).digest("hex");
}

function bundledWrite(service: string, name: string) {
  const bundle = getManagedMcpService(service)?.bundle;
  return bundle?.id === service && bundle.writes?.includes(name) && !bundle.tools.includes(name);
}

function validate(service: string, tool: Tool, args: Record<string, unknown>) {
  if (service === "figma") {
    const operation = figmaTools.find(t => t.write && t.tool.name === tool.name);
    if (operation) return operation.validate(args);
  }
  const bundled = bundledWrite(service, tool.name);
  if (bundled || hosted(service)?.write.includes(tool.name)) {
    const { properties, required } = tool.inputSchema;
    if (!properties || Object.keys(args).some(k => !Object.hasOwn(properties, k)) ||
        required?.some(k => !Object.hasOwn(args, k))) throw new Error("Invalid tool arguments");
    if (bundled) {
      // Compile the pinned bridge's sanitized schema afresh, never an HTTP
      // provider's schema or a cached validator for a previous definition.
      const check = new AjvJsonSchemaValidator().getValidator(tool.inputSchema);
      if (!check(args).valid) throw new Error("Invalid tool arguments");
    }
    return args;
  }
  throw new Error("Unsupported FlatCrate action");
}

// Construct the entire proposal on the server. No model-provided identity,
// replay URL, token, or approval policy is accepted.
export function proposeCrateWrite(service: string, tool: Tool, args: Record<string, unknown>, binding: string, direct = false) {
  const encoded = JSON.stringify(args);
  if (!binding || Buffer.byteLength(encoded) > 256 * 1024 || /fc_canvas_(pair|session)_|flatcode_[a-f0-9]{10}_/i.test(encoded)) {
    throw new Error("Cannot submit this action for review");
  }
  return {
    status: PENDING_STATUS, executed: false,
    approval: { service, kind: direct ? "flatcrate.tool" : "flatcrate.action", title: tool.name.replaceAll("_", " "), approverPolicy: { mode: "self" } },
    composedRequest: { tool: tool.name, arguments: direct ? args : validate(service, tool, args), binding, definition: definition(tool) },
    whyNotAutomatic: ["Your team requires approval for this tool. Review the destination and the entire request."],
  };
}

export function reviewedArguments(tool: Tool, request: unknown, binding: string) {
  const action = sealedAction.parse(request);
  if (!binding || action.binding !== binding || action.tool !== tool.name || action.definition !== definition(tool)) return null;
  return action.arguments;
}

// Only the claimed FlatCode queue calls this, after fresh policy and discovery.
export async function executeCrateWrite(
  userId: string, crateId: string, service: string, tool: Tool, request: unknown,
  binding: string, client: Client, current: () => boolean | Promise<boolean>,
) {
  const approved = reviewedArguments(tool, request, binding);
  if (!approved) return false;
  const args = sealedAction.shape.arguments.parse(validate(service, tool, approved));
  const canDispatch = async () => await current() && serviceModeFor(userId, crateId, service) === "write";
  if (!await canDispatch()) return false;
  if (service === "figma") {
    const { figmaCredential } = await import("./crate-adapters");
    const credential = await figmaCredential(userId);
    const operation = figmaTools.find(t => t.write && t.tool.name === tool.name);
    if (!operation || !await canDispatch()) return false;
    await operation.call(credential.token, args, credential.oauth);
  } else if (bundledWrite(service, tool.name) || hosted(service)?.write.includes(tool.name)) {
    const result = await client.request({ method: "tools/call", params: { name: tool.name, arguments: args } },
      CallToolResultSchema, { timeout: 30_000 });
    if (result.isError || (!result.content.length && !result.structuredContent) || result.structuredContent?.status === PENDING_STATUS ||
        result.content.some(block => block.type === "text" && block.text.includes(PENDING_STATUS))) return false;
  } else return false;
  return true;
}
