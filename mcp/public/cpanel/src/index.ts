#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CpanelClient } from "./cpanel-api.js";
import { compactDescription, compactParamsSchema } from "./tool-compress.js";
import { wrapServerForCatalog } from "./catalog-wrapper.js";

import { registerFileTools } from "./tools/files.js";
import { registerDiskTools } from "./tools/disk.js";
import { registerMysqlTools } from "./tools/mysql.js";
import { registerEmailTools } from "./tools/email.js";
import { registerEmailAuthTools } from "./tools/email-auth.js";
import { registerEmailFilterTools } from "./tools/email-filters.js";
import { registerDnsTools } from "./tools/dns.js";
import { registerDnssecTools } from "./tools/dnssec.js";
import { registerDomainTools } from "./tools/domains.js";
import { registerCronTools } from "./tools/cron.js";
import { registerPhpTools } from "./tools/php.js";
import { registerSslTools } from "./tools/ssl.js";
import { registerSecurityTools } from "./tools/security.js";
import { registerModSecurityTools } from "./tools/modsecurity.js";
import { registerMetricsTools } from "./tools/metrics.js";
import { registerBackupTools } from "./tools/backups.js";
import { registerFtpTools } from "./tools/ftp.js";
import { registerPostgresqlTools } from "./tools/postgresql.js";
import { registerWordPressTools } from "./tools/wordpress.js";
import { registerPassengerTools } from "./tools/passenger.js";
import { registerVersionControlTools } from "./tools/version-control.js";
import { registerTwoFactorAuthTools } from "./tools/twofa.js";
import { registerVirusScannerTools } from "./tools/virus-scanner.js";
import { registerTokenTools } from "./tools/tokens.js";
import { registerFeatureTools } from "./tools/features.js";

/**
 * Tool sets:
 *   "full" (default): all ~170 tools.
 *   "core": ~12 essential read/write tools — schemas stay small enough that a
 *           32k-context model (Gemma 4 E4B on L4) has real chat budget left
 *           after the system prompt. Adding tools is cheap; getting context
 *           back from a compaction storm is not.
 * Selected via CPANEL_MCP_TOOLSET env. Anything else falls back to "full".
 */
const CORE_TOOLS = new Set([
  // files (the website)
  "list_files", "read_file", "read_file_range", "grep_file", "grep_files",
  "edit_file", "upload_file", "mkdir",
  "download_file", "upload_file_from_workspace",
  // email
  "list_email_accounts", "create_email_account",
  // dns
  "get_dns_records", "add_dns_record",
  // account
  "get_account_info", "get_account_stats",
]);

function shouldRegister(toolset: string, name: string): boolean {
  if (toolset === "core") return CORE_TOOLS.has(name);
  return true;
}

async function main() {
  console.error("[Setup] Initializing cPanel MCP Server v2.0.0...");

  const cpanelClient = new CpanelClient();

  const toolset = (process.env.CPANEL_MCP_TOOLSET ?? "full").toLowerCase();
  const baseServer = new McpServer({
    name: "cpanel-mcp-server",
    version: "2.0.0",
  });

  // Wrapper order matters:
  //   bareServer ← catalog-mode wrap (meta-tools on bare; consumer calls captured)
  //              ← toolset filter (consumer registrations rejected if not in core)
  //              ← compactDescription/Schema (terse output to LLM)
  // The catalog meta-tools (cpanel_help / _describe / _call) MUST register on
  // the bare server, NOT through the toolset filter, otherwise they fail
  // shouldRegister(toolset, "cpanel_help") and never land — leading to a
  // running MCP that responds to initialize() but returns -32601 on tools/list
  // because no tools were ever registered with the SDK. Pass `baseServer`
  // (not the filtered proxy) into wrapServerForCatalog.
  const mode = (process.env.CPANEL_MCP_MODE ?? "verbose").toLowerCase();
  const catalogServer = wrapServerForCatalog(baseServer, {
    prefix: "cpanel",
    mode,
  });
  const catalogTool = catalogServer.tool.bind(catalogServer);

  const filteredTool: typeof baseServer.tool = ((...args: unknown[]) => {
    const name = args[0] as string;
    if (!shouldRegister(toolset, name)) {
      return undefined as unknown as ReturnType<typeof catalogTool>;
    }
    // Compress tool description and param schema descriptions in place.
    // Source code keeps its full prose for human readability; the schema
    // we send to the LLM stays terse. Saves ~40-60% per-tool tokens.
    if (typeof args[1] === "string") {
      args[1] = compactDescription(args[1]);
    }
    if (
      args[2] &&
      typeof args[2] === "object" &&
      !(args[2] instanceof Function)
    ) {
      compactParamsSchema(args[2] as Record<string, never>);
    }
    return catalogTool(...(args as Parameters<typeof catalogTool>));
  }) as typeof baseServer.tool;
  const server = new Proxy(catalogServer, {
    get(target, prop, receiver) {
      if (prop === "tool") return filteredTool;
      return Reflect.get(target, prop, receiver);
    },
  });

  console.error(`[Setup] Registering tools (toolset=${toolset}, mode=${mode})...`);

  // Core hosting
  registerFileTools(server, cpanelClient);
  registerDiskTools(server, cpanelClient);

  // Databases
  registerMysqlTools(server, cpanelClient);
  registerPostgresqlTools(server, cpanelClient);

  // Email
  registerEmailTools(server, cpanelClient);
  registerEmailAuthTools(server, cpanelClient);
  registerEmailFilterTools(server, cpanelClient);

  // DNS
  registerDnsTools(server, cpanelClient);
  registerDnssecTools(server, cpanelClient);

  // Domains
  registerDomainTools(server, cpanelClient);

  // Scheduling
  registerCronTools(server, cpanelClient);

  // PHP
  registerPhpTools(server, cpanelClient);

  // SSL/TLS
  registerSslTools(server, cpanelClient);

  // Security
  registerSecurityTools(server, cpanelClient);
  registerModSecurityTools(server, cpanelClient);
  registerTwoFactorAuthTools(server, cpanelClient);
  registerVirusScannerTools(server, cpanelClient);

  // Metrics & Logs
  registerMetricsTools(server, cpanelClient);

  // Backups
  registerBackupTools(server, cpanelClient);

  // FTP
  registerFtpTools(server, cpanelClient);

  // Applications & Deployment
  registerWordPressTools(server, cpanelClient);
  registerPassengerTools(server, cpanelClient);
  registerVersionControlTools(server, cpanelClient);

  // Account Management
  registerTokenTools(server, cpanelClient);
  registerFeatureTools(server, cpanelClient);

  console.error("[Setup] All tools registered. Starting transport...");

  const transport = new StdioServerTransport();
  await server.connect(transport);

  const shutdown = () => {
    console.error("[Shutdown] Cleaning up...");
    cpanelClient.destroy();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  console.error("[Setup] cPanel MCP Server running on stdio");
}

main().catch((err) => {
  console.error("[Fatal]", err);
  process.exit(1);
});
