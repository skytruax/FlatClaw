import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { DEFAULT_INHERITED_ENV_VARS, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import catalog from "./catalog.json" with { type: "json" };
import pkg from "./package.json" with { type: "json" };
import { confirmCost, definition } from "./policy.mjs";
import { scheduleMetadata } from "./gitlab.mjs";

const addon = catalog.find(({ id }) => id === process.env.FLATCLAW_ADDON);
if (!addon) {
  console.error("Unknown FLATCLAW_ADDON");
  process.exit(1);
}
const write = process.env.FLATCLAW_ADDON_MODE === "write" && !!addon.writes?.length;
const names = write ? [...addon.tools, ...addon.writes] : addon.tools;
const token = addon.secretEnv ? process.env.ADDON_TOKEN : undefined;
if (addon.secretEnv && (!token || !/^[a-zA-Z0-9_.~+=:/-]{1,4096}$/.test(token))) {
  console.error("Missing or invalid ADDON_TOKEN");
  process.exit(1);
}

// The SDK normally inherits HOME, PATH, etc. Do not discover credentials,
// dotenv files, proxies or settings from the caller's environment or cwd.
const env = Object.fromEntries(DEFAULT_INHERITED_ENV_VARS.map(key => [key, ""]));
if (addon.secretEnv) env[addon.secretEnv] = token;
const args = ["--permission", `--allow-fs-read=${join(import.meta.dirname, "node_modules")}`];
if (addon.id === "gitlab") {
  env.GITLAB_PERMISSION_MODE = write ? "full" : "readonly";
  env.GITLAB_TOOLSETS = "all";
  env.GITLAB_MASKING_ENABLED = "true";
  // Check only the pinned, read-only installation for masking configuration.
  env.GITLAB_MASKING_WORKSPACE_DIR = join(import.meta.dirname, "node_modules");
  env.GITLAB_DISABLE_VERSION_CHECK = "true";
  env.GITLAB_API_URL = "https://gitlab.com/api/v4";
  // is-wsl checks for these two markers at import time on Linux.
  if (process.platform === "linux") args.push("--allow-fs-read=/proc/sys/fs/binfmt_misc/WSLInterop", "--allow-fs-read=/run/WSL");
}
if (addon.id === "brave_search") env.BRAVE_MCP_ENABLED_TOOLS = addon.tools.join(" ");
if (addon.id === "weather") env.ENABLED_TOOLS = "full";
args.push(join(import.meta.dirname, addon.entry));
if (addon.id === "supabase") {
  if (!write) args.push("--read-only");
  args.push("--features=account,database,debugging,development,functions,branching,storage,notebooks");
}

const upstream = new Client({ name: "flatclaw", version: pkg.version });
const server = new Server({ name: addon.id, version: pkg.version }, { capabilities: { tools: {} } });
const failure = text => ({ isError: true, content: [{ type: "text", text }] });

// Only expose the reviewed tool definitions and text results. List and
// dispatch use the same closed set for the current member's grant.
async function start() {
  await upstream.connect(new StdioClientTransport({
    command: process.execPath, args, env, cwd: import.meta.dirname, stderr: "ignore",
  }), { timeout: 30_000 });
  const inventory = new Map();
  let cursor;
  for (let page = 0; page < 16; page++) {
    const result = await upstream.listTools({ cursor }, { timeout: 15_000 });
    for (const item of result.tools) {
      if (inventory.has(item.name)) throw new InventoryError(`Ambiguous inventory for ${addon.id}`);
      inventory.set(item.name, item);
    }
    cursor = result.nextCursor;
    if (!cursor) break;
  }
  if (cursor || addon.writes?.some(name => addon.tools.includes(name))) throw new InventoryError(`Invalid inventory for ${addon.id}`);
  const allowed = new Map();
  const tools = names.map(name => {
    const tool = inventory.get(name);
    if (!tool || allowed.has(name)) {
      throw new InventoryError(`Upstream inventory mismatch for ${addon.id}: ${name}`);
    }
    const action = !addon.tools.includes(name);
    if (token && JSON.stringify(tool).includes(token)) throw new InventoryError(`Unsafe provider metadata for ${addon.id}`);
    const item = definition(addon.id, tool, action);
    allowed.set(name, item);
    return { ...item.tool, annotations: { readOnlyHint: !action, destructiveHint: action } };
  });
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
    const input = allowed.get(params.name);
    if (!input || params.task) return failure("Tool not allowed");
    let fields;
    try {
      fields = input.parse(params.arguments ?? {});
    } catch {
      return failure("Invalid tool arguments");
    }
    try {
      if (addon.id === "supabase" && write) fields = await confirmCost(upstream, params.name, fields);
      signal.throwIfAborted();
      const result = await upstream.callTool({ name: params.name, arguments: fields }, undefined, { signal, timeout: 45_000 });
      if (result.isError) return failure("Provider rejected the request");
      if (!addon.tools.includes(params.name)) return { content: [{ type: "text", text: "Action completed." }] };
      const content = result.content.filter(item => item.type === "text").map(({ text }) => {
        if (addon.id === "gitlab" && params.name === "list_pipeline_schedules") text = scheduleMetadata(text);
        return { type: "text", text: token ? text.replaceAll(token, "[redacted]") : text };
      });
      return content.length ? { content } : failure("No text available for this result.");
    } catch {
      // Provider errors can contain headers, full request bodies and API keys.
      return failure("Upstream request failed");
    }
  });
  await server.connect(new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 272 * 1024 }));
}

class InventoryError extends Error {}

// The child can still be initializing when the parent sends a stop signal.
const stop = () => upstream.close();
server.onclose = stop;
upstream.onclose = () => server.close();
process.stdin.once("end", stop);
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
try {
  await start();
} catch (error) {
  console.error(error instanceof InventoryError ? error.message : `Cannot initialize ${addon.id} or verify its reviewed tool inventory`);
  await upstream.close();
  process.exitCode = 1;
}
