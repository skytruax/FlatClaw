import { createInterface } from "node:readline";

// Local MCP stand-in. No network and no real Jira account.
for await (const line of createInterface({ input: process.stdin })) {
  const { method, params, id } = JSON.parse(line);
  if (id == null) continue;
  let result;
  if (method === "initialize") result = {
    protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "projects", version: "1" },
  };
  if (method === "tools/list") result = { tools: ["list_projects", "create_issue", "download_attachment"].map(name => ({ name, inputSchema: { type: "object" } })) };
  if (method === "tools/call" && params.name === "list_projects") result = { content: [{ type: "text", text: "Example project" }] };
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
}
