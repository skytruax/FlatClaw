import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CpanelClient } from "../cpanel-api.js";
import { handleToolCall, formatData, formatSuccess } from "../tool-helpers.js";
import { validateDomain } from "../validation.js";

export function registerPhpTools(server: McpServer, client: CpanelClient) {
  server.tool(
    "list_php_versions",
    "List all installed PHP versions available on the server. Requires the cPanel account to have the `multiphp` feature enabled. If the feature is missing on this account, returns a structured note explaining how to enable it (host admin enables via WHM → Feature Manager → cPanel feature list → multiphp). The server's currently-active PHP version is set host-wide; without multiphp, the user can't change it themselves.",
    {},
    async () =>
      handleToolCall(async () => {
        try {
          const result = await client.uapi(
            "LangPHP",
            "php_get_installed_versions"
          );
          return formatData(result.data);
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes("multiphp")) {
            return formatData({
              note: "This cPanel account doesn't have the `multiphp` feature enabled. The server admin can enable it via WHM → Feature Manager → cPanel feature list → multiphp. PHP version is otherwise host-wide and can't be queried per-account.",
              installed_versions: null,
            });
          }
          throw err;
        }
      })
  );

  server.tool(
    "get_php_version_for_domain",
    "Get the current PHP version assigned to a domain",
    { domain: z.string().describe("Domain name to check") },
    async ({ domain }) =>
      handleToolCall(async () => {
        const d = validateDomain(domain);
        const result = await client.uapi("LangPHP", "php_get_domain_handler", {
          type: "home",
          vhost: d,
        });
        return formatData(result.data);
      })
  );

  server.tool(
    "set_php_version_for_domain",
    "Set the PHP version for a domain",
    {
      domain: z.string().describe("Domain name"),
      version: z.string().describe("PHP version (e.g., 'ea-php81', 'ea-php82', 'ea-php83')"),
    },
    async ({ domain, version }) =>
      handleToolCall(async () => {
        const d = validateDomain(domain);
        const result = await client.uapi("LangPHP", "php_set_domain_handler", {
          type: "home",
          vhost: d,
          php_version: version,
        });
        return formatSuccess(`PHP version for ${d} set to ${version}`, result.data);
      })
  );

  server.tool(
    "get_php_ini_directives",
    "Get current PHP INI directives for the account (UAPI LangPHP::php_ini_get_user_content). Requires the `multiphp_ini_editor` cPanel feature; returns a structured note if missing.",
    {},
    async () =>
      handleToolCall(async () => {
        try {
          const result = await client.uapi("LangPHP", "php_ini_get_user_content");
          return formatData(result.data);
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes("multiphp_ini_editor")) {
            return formatData({
              note: "This cPanel account doesn't have the `multiphp_ini_editor` feature enabled. Server admin enables via WHM → Feature Manager. Without it, PHP INI is host-wide and not editable per-account.",
              directives: null,
            });
          }
          throw err;
        }
      })
  );

  server.tool(
    "set_php_ini_directives",
    "Set PHP INI directives (e.g., memory_limit, upload_max_filesize)",
    {
      content: z.string().describe("PHP INI content (e.g., 'memory_limit = 256M\\nupload_max_filesize = 64M')"),
    },
    async ({ content }) =>
      handleToolCall(async () => {
        const result = await client.uapi("LangPHP", "php_ini_set_user_content", { content });
        return formatSuccess("PHP INI directives updated", result.data);
      })
  );
}
