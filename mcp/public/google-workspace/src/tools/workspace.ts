import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { formatData, handleToolCall } from "../tool-helpers.js";

export const id = z.string().min(1).max(1024).regex(/^[\w@-][\w.@=+-]*$/);
export const name = z.string().trim().min(1).max(1024);
export const page = { page_size: z.int().min(1).max(100).optional(), page_token: z.string().max(4096).optional() };
export const paging = (args: { page_size?: number; page_token?: string }) => ({ pageToken: args.page_token, pageSize: args.page_size });
export const base64 = z.string().max(4 * 1024 * 1024).base64();
export const mime = z.string().max(150).regex(/^[\w.+-]+\/[\w.+-]+$/);
export const timestamp = z.iso.datetime({ offset: true });
export function required<T>(value: T | undefined, key: string): T {
  if (value === undefined) throw new Error(`${key} is required for this action`);
  return value;
}
export function fields(obj: Record<string, unknown>) {
  const keys = Object.keys(obj).filter(k => obj[k] !== undefined);
  if (!keys.length) throw new Error("Provide at least one field to update");
  return keys.join(",");
}

// Limit native batch verbs and disallow URL-based image/data fetches even
// inside nested native payloads. Literal text is not a fetch target.
function safeValue(value: unknown, depth = 0): boolean {
  if (depth > 20) return false;
  if (typeof value === "string") return !/(?:IMPORT(?:XML|DATA|HTML|FEED|RANGE)|IMAGE)\s*\(/i.test(value);
  return !value || typeof value !== "object" || Object.entries(value).every(([key, v]) =>
    !/(?:uri|url)$|^(?:__proto__|constructor|prototype|dataSource|user_google_email|from_email)$/i.test(key) && safeValue(v, depth + 1));
}
export function batch(verbs: string) {
  const allowed = new Set(verbs.split(" "));
  return z.array(z.record(z.string(), z.record(z.string(), z.unknown())).refine(entry => {
    const keys = Object.keys(entry);
    return keys.length === 1 && allowed.has(keys[0]) && safeValue(entry);
  }, "One supported native request per entry; no remote sources")).min(1).max(200).describe(`Native requests: ${verbs}`);
}

export function tools(server: McpServer) {
  return function register<S extends z.ZodRawShape>(tool: string, description: string, shape: S,
    fn: (args: z.infer<z.ZodObject<S>>) => Promise<unknown>) {
    server.tool(tool, description, shape, (async (args: z.infer<z.ZodObject<S>>) =>
      handleToolCall(async () => formatData(await fn(args) ?? {}))) as never);
  };
}
