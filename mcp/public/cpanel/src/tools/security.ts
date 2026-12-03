import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CpanelClient } from "../cpanel-api.js";
import { handleToolCall, formatData, formatSuccess } from "../tool-helpers.js";
import { validateIp, validatePath } from "../validation.js";

export function registerSecurityTools(server: McpServer, client: CpanelClient) {
  // --- IP Blocker ---

  server.tool(
    "list_blocked_ips",
    "List all blocked IP addresses",
    {},
    async () =>
      handleToolCall(async () => {
        const data = await client.api2("DenyIp", "listdenyips");
        return formatData(data);
      })
  );

  server.tool(
    "block_ip",
    "Block an IP address or range",
    { ip: z.string().describe("IP address, range (e.g., 10.0.0.0/24), or CIDR notation") },
    async ({ ip }) =>
      handleToolCall(async () => {
        const validIp = validateIp(ip);
        const result = await client.uapi("BlockIP", "add_ip", { ip: validIp });
        return formatSuccess(`IP blocked: ${validIp}`, result.data);
      })
  );

  server.tool(
    "unblock_ip",
    "Unblock a previously blocked IP address",
    { ip: z.string().describe("IP address or range to unblock") },
    async ({ ip }) =>
      handleToolCall(async () => {
        const validIp = validateIp(ip);
        const result = await client.uapi("BlockIP", "remove_ip", { ip: validIp });
        return formatSuccess(`IP unblocked: ${validIp}`, result.data);
      })
  );

  // --- SSH Keys ---

  // SSH operations live in API2 only — UAPI SSH module doesn't exist.

  server.tool(
    "list_ssh_keys",
    "List all SSH keys on the account (API2 SSH::listkeys).",
    {},
    async () =>
      handleToolCall(async () => {
        const data = await client.api2("SSH", "listkeys");
        return formatData(data);
      })
  );

  server.tool(
    "import_ssh_key",
    "Import an SSH public or private key (API2 SSH::importkey).",
    {
      name: z.string().describe("Key name/identifier"),
      key: z.string().describe("Key content (full PEM/OpenSSH text)"),
      type: z.enum(["rsa", "dsa"]).default("rsa").describe("Key type"),
    },
    async ({ name, key, type }) =>
      handleToolCall(async () => {
        const data = await client.api2("SSH", "importkey", { name, key, type });
        return formatSuccess(`SSH key imported: ${name}`, data);
      })
  );

  server.tool(
    "delete_ssh_key",
    "Delete an SSH key (API2 SSH::delkey). The 'name' arg must match the key's filename on disk (e.g. id_rsa, id_rsa.pub).",
    {
      name: z.string().describe("Key filename to delete (on disk in ~/.ssh)"),
      type: z.enum(["public", "private"]).describe("Whether to delete the public or private half"),
    },
    async ({ name, type }) =>
      handleToolCall(async () => {
        const data = await client.api2("SSH", "delkey", {
          file: name,
          pub: type === "public" ? "1" : "0",
        });
        return formatSuccess(`SSH ${type} key deleted: ${name}`, data);
      })
  );

  server.tool(
    "authorize_ssh_key",
    "Authorize an SSH key for login (adds to ~/.ssh/authorized_keys via API2 SSH::authkey).",
    { name: z.string().describe("Key filename to authorize") },
    async ({ name }) =>
      handleToolCall(async () => {
        const data = await client.api2("SSH", "authkey", {
          file: name,
          action: "authorize",
        });
        return formatSuccess(`SSH key authorized: ${name}`, data);
      })
  );

  server.tool(
    "deauthorize_ssh_key",
    "Deauthorize an SSH key (removes from ~/.ssh/authorized_keys via API2 SSH::authkey action=deauthorize).",
    { name: z.string().describe("Key filename to deauthorize") },
    async ({ name }) =>
      handleToolCall(async () => {
        const data = await client.api2("SSH", "authkey", {
          file: name,
          action: "deauthorize",
        });
        return formatSuccess(`SSH key deauthorized: ${name}`, data);
      })
  );

  // --- Hotlink Protection ---

  server.tool(
    "get_hotlink_protection",
    "Get current hotlink protection settings (UAPI HotlinkProtection::get). Returns a structured note if the HotlinkProtection module isn't loaded on this host (it's a non-default cPanel module).",
    {},
    async () =>
      handleToolCall(async () => {
        try {
          const result = await client.uapi("HotlinkProtection", "get");
          return formatData(result.data);
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes("HotlinkProtection") || msg.includes("Failed to load module")) {
            return formatData({
              note: "HotlinkProtection module is not installed on this cPanel host. Configure hotlink protection manually via .htaccess instead, or ask the host admin to enable the HotlinkProtection cPanel module.",
              settings: null,
            });
          }
          throw err;
        }
      })
  );

  server.tool(
    "enable_hotlink_protection",
    "Enable hotlink protection",
    {
      urls: z.string().describe("Comma-separated list of allowed referrer URLs"),
      extensions: z.string().default("jpg,jpeg,gif,png,bmp,svg").describe("Comma-separated file extensions to protect"),
      redirect_url: z.string().optional().describe("URL to redirect blocked requests to"),
    },
    async ({ urls, extensions, redirect_url }) =>
      handleToolCall(async () => {
        const params: Record<string, string> = { urls, extensions };
        if (redirect_url) params.redirect_url = redirect_url;
        const result = await client.uapi("HotlinkProtection", "enable", params);
        return formatSuccess("Hotlink protection enabled", result.data);
      })
  );

  server.tool(
    "disable_hotlink_protection",
    "Disable hotlink protection",
    {},
    async () =>
      handleToolCall(async () => {
        const result = await client.uapi("HotlinkProtection", "disable");
        return formatSuccess("Hotlink protection disabled", result.data);
      })
  );

  // --- Directory Privacy ---

  server.tool(
    "list_directory_privacy",
    "List directories with password protection configured",
    { path: z.string().default("/").describe("Directory to check") },
    async ({ path }) =>
      handleToolCall(async () => {
        validatePath(path);
        const result = await client.uapi("DirectoryPrivacy", "list_directories", { dir: path });
        return formatData(result.data);
      })
  );

  server.tool(
    "add_directory_user",
    "Add a user to a password-protected directory",
    {
      dir: z.string().describe("Directory path to protect"),
      user: z.string().describe("Username"),
      password: z.string().describe("Password"),
    },
    async ({ dir, user, password }) =>
      handleToolCall(async () => {
        validatePath(dir);
        const result = await client.uapi("DirectoryPrivacy", "add_user", { dir, user, password });
        return formatSuccess(`User ${user} added to protected directory: ${dir}`, result.data);
      })
  );
}
