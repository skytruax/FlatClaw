import { createHash } from "node:crypto";
import { CallToolResultSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { z } from "zod";
import { PENDING_STATUS } from "../approvals";
import { serviceModeFor } from "@/lib/flatcode/crates";
import { figmaTools } from "./figma-tools";
import { canvasArgs, canvasCall, canvasTools } from "./figma-canvas";
import { hosted } from "./hosted-tools";

const sealedAction = z.strictObject({
  tool: z.string(), arguments: z.record(z.string(), z.unknown()),
  binding: z.string(), definition: z.string(),
});

function definition(tool: Tool) {
  return createHash("sha256").update(JSON.stringify([tool.name, tool.description, tool.inputSchema])).digest("hex");
}

function validate(service: string, tool: Tool, args: Record<string, unknown>) {
  if (service === "figma_canvas" && canvasTools.some(t => t.write && t.tool.name === tool.name)) {
    return canvasArgs(tool.name, args);
  }
  if (service === "figma") {
    const operation = figmaTools.find(t => t.write && t.tool.name === tool.name);
    if (operation) return operation.validate(args);
  }
  if (hosted(service)?.write.includes(tool.name)) {
    const { properties, required } = tool.inputSchema;
    if (!properties || Object.keys(args).some(k => !Object.hasOwn(properties, k)) ||
        required?.some(k => !Object.hasOwn(args, k))) throw new Error("Invalid tool arguments");
    return args;
  }
  throw new Error("Unsupported FlatCrate action");
}

// Construct the entire proposal on the server. No model-provided identity,
// replay URL, token, or approval policy is accepted.
export function proposeCrateWrite(service: string, tool: Tool, args: Record<string, unknown>, binding: string) {
  const encoded = JSON.stringify(args);
  if (!binding || Buffer.byteLength(encoded) > 256 * 1024 || /fc_canvas_(pair|session)_|flatcode_[a-f0-9]{10}_/i.test(encoded)) {
    throw new Error("Cannot submit this action for review");
  }
  return {
    status: PENDING_STATUS, executed: false,
    approval: { service, kind: "flatcrate.action", title: tool.name.replaceAll("_", " "), approverPolicy: { mode: "self" } },
    composedRequest: { tool: tool.name, arguments: validate(service, tool, args), binding, definition: definition(tool) },
    whyNotAutomatic: ["Review the destination and the entire request before approving. This operation can change external data."],
  };
}

// Only the claimed FlatCode queue calls this, after fresh policy and discovery.
export async function executeCrateWrite(
  userId: string, crateId: string, service: string, tool: Tool, request: unknown,
  binding: string, client: Client, updatedAt: number | null | undefined, current: () => boolean,
) {
  const action = sealedAction.parse(request);
  if (!binding || action.binding !== binding || action.tool !== tool.name || action.definition !== definition(tool)) return false;
  const args = sealedAction.shape.arguments.parse(validate(service, tool, action.arguments));
  const canDispatch = () => current() && serviceModeFor(userId, crateId, service) === "write";
  if (!canDispatch()) return false;
  if (service === "figma_canvas" && updatedAt) {
    await canvasCall(userId, crateId, tool.name, args, updatedAt);
  } else if (service === "figma") {
    const { figmaCredential } = await import("./crate-adapters");
    const credential = await figmaCredential(userId);
    const operation = figmaTools.find(t => t.write && t.tool.name === tool.name);
    if (!operation || !canDispatch()) return false;
    await operation.call(credential.token, args, credential.oauth);
  } else if (hosted(service)?.write.includes(tool.name)) {
    const result = await client.request({ method: "tools/call", params: { name: tool.name, arguments: args } },
      CallToolResultSchema, { timeout: 30_000 });
    if (result.isError || result.structuredContent?.status === PENDING_STATUS) return false;
  } else return false;
  return true;
}
