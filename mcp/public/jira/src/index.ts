#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { JiraApiClient } from "./jira-client.js";
import { Tools } from "./tool-helpers.js";
import { registerIssueTools } from "./tools/issues.js";
import { registerProjectTools } from "./tools/projects.js";
import { registerUserTools } from "./tools/users.js";
import { registerAttachmentTools } from "./tools/attachments.js";
import { registerConfluenceTools } from "./tools/confluence.js";
import { registerWrites } from "./tools/writes.js";

const { PORTAL_BASE_URL, CAPABILITY_TOKEN } = process.env;
if (!PORTAL_BASE_URL || !CAPABILITY_TOKEN) {
  console.error("[jira-mcp] PORTAL_BASE_URL and CAPABILITY_TOKEN are required");
  process.exit(1);
}
const server = new McpServer({ name: "jira-mcp-server", version: "0.1.0" });
const tools = new Tools(server, () => new JiraApiClient(PORTAL_BASE_URL, CAPABILITY_TOKEN));
registerIssueTools(tools);
registerProjectTools(tools);
registerUserTools(tools);
registerAttachmentTools(tools);
registerConfluenceTools(tools);
registerWrites(tools);
tools.discovery();
await server.connect(new StdioServerTransport());
