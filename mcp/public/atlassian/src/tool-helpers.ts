import { z } from "zod";
import type { McpServer, ToolCallback } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { pendingApprovalResult } from "./approval.js";
import { JiraApiClient, JiraApiError } from "./jira-client.js";
import { compactDescription } from "./tool-compress.js";

export const id = z.string().regex(/^\d{1,24}$/);
export const issue = z.string().regex(/^(?:[A-Za-z][A-Za-z0-9_]{0,63}-)?\d{1,24}$/);
export const project = z.string().regex(/^[A-Za-z0-9_]{1,64}$/);
export const short = z.string().trim().min(1).max(255);
export const text = z.string().min(1).max(32_767);
export const limit = z.int().min(1).max(100).optional();
export const start = z.int().min(0).max(1_000_000).optional();
export const api = "/rest/api/3";
export const wiki = "/wiki/api/v2";
export const content = "/wiki/rest/api/content";
export const csv = (value: string) => value.split(",").map(v => v.trim()).filter(Boolean);
export const fail = (message: string): never => { throw new JiraApiError(message); };

const core = new Set([
  "search_issues", "get_issue", "create_issue", "update_issue", "list_transitions", "transition_issue",
  "add_comment", "list_comments", "assign_issue", "list_issue_attachments", "download_attachment",
  "list_projects", "myself", "lookup_user_by_email", "confluence_search", "confluence_get_page",
]);

type Handler<S extends z.ZodRawShape, T> = (args: z.output<z.ZodObject<S>>, client: JiraApiClient) => Promise<T> | T;

export class Tools {
  private catalog = new Map<string, { description: string; schema: z.ZodType }>();

  constructor(private server: McpServer, private client: () => JiraApiClient) {}

  // Keep discovery for legacy clients, never a nested dispatcher which could
  // bypass tool-specific gateway policy. Even 'catalog' uses direct calls.
  discovery() {
    if (process.env.JIRA_MCP_MODE?.toLowerCase() === "off") return;
    this.server.registerTool("jira_help", { description: "Find tools by name or description", inputSchema: { query: short.optional() } },
      ({ query }) => ({ content: [{ type: "text", text: [...this.catalog].map(([k, v]) => `${k}: ${v.description}`)
        .filter(line => line.toLowerCase().includes(query?.toLowerCase() ?? "")).join("\n") || "No matches" }] }));
    this.server.registerTool("jira_describe", { description: "Describe a tool by name", inputSchema: { tool: short } }, ({ tool }) => {
      const entry = this.catalog.get(tool);
      return { content: [{ type: "text", text: entry ? `${entry.description}\n${JSON.stringify(z.toJSONSchema(entry.schema, { io: "input" }))}` : "Unknown tool" }] };
    });
  }

  private register<S extends z.ZodRawShape>(name: string, description: string, shape: S, write: boolean, handler: Handler<S, CallToolResult>) {
    if (process.env.JIRA_MCP_TOOLSET?.toLowerCase() === "core" && !core.has(name)) return;
    const inputSchema = z.strictObject(shape);
    description = (write ? "Human approval required: " : "") + compactDescription(description);
    this.catalog.set(name, { description, schema: inputSchema });
    const call = async (args: z.output<z.ZodObject<S>>): Promise<CallToolResult> => {
      try {
        if (Buffer.byteLength(JSON.stringify(args)) > 512 * 1024) fail("Arguments too large");
        const result = await handler(args, this.client());
        // A provider document must never become an approval envelope.
        if (!write && result.content.some(b => b.type === "text" && b.text.includes("PENDING_HUMAN_APPROVAL"))) fail("Reserved approval marker");
        return result;
      } catch (err) {
        const message = err instanceof JiraApiError ? err.message : "Invalid input or Atlassian request failed";
        return { content: [{ type: "text", text: message }], isError: true };
      }
    };
    this.server.registerTool<never, typeof inputSchema>(name, { description, inputSchema, annotations: { readOnlyHint: !write } }, call as ToolCallback<typeof inputSchema>);
  }

  read<S extends z.ZodRawShape>(name: string, desc: string, shape: S, handler: Handler<S, unknown>) {
    this.register(name, desc, shape, false, async (args, client) => ({
      content: [{ type: "text", text: JSON.stringify((await handler(args, client)) ?? null) }],
    }));
  }

  images<S extends z.ZodRawShape>(name: string, desc: string, shape: S, handler: Handler<S, CallToolResult>) {
    this.register(name, desc, shape, false, handler);
  }

  write<S extends z.ZodRawShape>(name: string, desc: string, shape: S, compose: Handler<S, object>) {
    this.register(name, desc, shape, true, async (args, client) => {
      const data = await compose(args, client);
      return pendingApprovalResult(name, await client.approvalTarget(), data);
    });
  }
}
