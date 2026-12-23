import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { DEFAULT_INHERITED_ENV_VARS, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import catalog from "./catalog.json" with { type: "json" };
import pkg from "./package.json" with { type: "json" };
import { confirmCost, definition, resultText } from "./policy.mjs";
import { scheduleMetadata } from "./gitlab.mjs";
import { vendorActions } from "../business/vendor-actions.mjs";
import { providerAuth } from "../business/auth.mjs";
import { request } from "../business/request.mjs";
import { argumentsProblem, errorProblem, problems, textProblem } from "../problems.mjs";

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
if (addon.id === "sendgrid") env.READ_ONLY = String(!write);
if (addon.id === "hetzner_cloud") {
  env.HETZNER_API_BASE = "https://api.hetzner.cloud/v1";
  env.HETZNER_READ_ONLY = String(!write);
}
args.push(join(import.meta.dirname, addon.entry));
if (addon.id === "supabase") {
  if (!write) args.push("--read-only");
  args.push("--features=account,database,debugging,development,functions,branching,storage,notebooks");
}

const upstream = new Client({ name: "flatclaw", version: pkg.version });
const server = new Server({ name: addon.id, version: pkg.version }, { capabilities: { tools: {} } });
const failure = text => ({ isError: true, content: [{ type: "text", text }] });
// A kit without an account has no connection for the member to check.
const provider = sentence => sentence === problems.credential && !addon.secretEnv ? problems.rejected : sentence;
// What one result may carry to a model. A long thread or list would otherwise fill its context.
const MAX_TEXT = 100_000;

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
  const vendor = write && vendorActions(addon.id, token);
  const direct = new Map();
  for (const op of vendor?.operations ?? []) {
    if (!op.write || !addon.writes.includes(op.name) || inventory.has(op.name)) throw new InventoryError(`Vendor inventory mismatch for ${addon.id}`);
    inventory.set(op.name, op);
    direct.set(op.name, op);
  }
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
    } catch (error) {
      // What the schema check found goes back to the model that sent the arguments.
      return failure(argumentsProblem(error?.detail));
    }
    try {
      if (addon.id === "supabase" && write) fields = await confirmCost(upstream, params.name, fields);
      signal.throwIfAborted();
      const op = direct.get(params.name);
      if (op) {
        const text = await request(vendor, op, fields, providerAuth(addon.id, vendor.headers, token), fetch, signal);
        return { content: [{ type: "text", text }] };
      }
      const result = await upstream.callTool({ name: params.name, arguments: fields }, undefined, { signal, timeout: 45_000 });
      // The kit's own account of the failure stays here. Its kind decides the sentence.
      // The pinned Xero kit reports failures as ordinary text, including
      // silently skipped tracking options. Don't acknowledge those as writes.
      const first = result.content[0]?.text;
      if (result.isError || (addon.id === "xero" && /^Error\b/i.test(first))) {
        return failure(provider(textProblem(result.content?.filter(item => item.type === "text").map(item => item.text).join("\n"))));
      }
      if (addon.id === "xero" && params.name === "update-tracking-options") {
        const count = fields.options.length;
        if (!first?.startsWith(`${count} out of ${count} `)) return failure(problems.rejected);
      }
      if (!addon.tools.includes(params.name)) return { content: [{ type: "text", text: "Action completed." }] };
      let room = MAX_TEXT;
      const content = result.content.filter(item => item.type === "text").map(({ text }) => {
        if (addon.id === "gitlab" && params.name === "list_pipeline_schedules") text = scheduleMetadata(text);
        text = resultText(addon.id, params.name, text);
        if (token) text = text.replaceAll(token, "[redacted]");
        if (text.length > room) text = `${text.slice(0, room)}\n[Result truncated]`;
        room = Math.max(0, room - text.length);
        return { type: "text", text };
      });
      return content.length ? { content } : failure(problems.empty);
    } catch (error) {
      // Provider errors can contain headers, full request bodies and API keys.
      // Only the status, code and type of the error choose the sentence.
      return failure(provider(errorProblem(error)));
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
