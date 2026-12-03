import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CpanelClient } from "../cpanel-api.js";
import { handleToolCall, formatData } from "../tool-helpers.js";

export function registerWordPressTools(server: McpServer, client: CpanelClient) {
  server.tool(
    "list_wordpress_installations",
    "List all WordPress installations managed by cPanel via WP Toolkit (UAPI WordPressInstanceManager::get_instances). Returns a structured note if the host doesn't have WordPressInstanceManager installed — that module is an optional cPanel addon, not a base feature.",
    {},
    async () =>
      handleToolCall(async () => {
        try {
          const result = await client.uapi(
            "WordPressInstanceManager",
            "get_instances"
          );
          return formatData(result.data);
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes("WordPressInstanceManager") || msg.includes("Failed to load module")) {
            return formatData({
              note: "WP Toolkit / WordPressInstanceManager is not installed on this cPanel host. Ask the host admin to install it via WHM, or scan public_html for wp-config.php files manually with the files tools.",
              installations: null,
            });
          }
          throw err;
        }
      })
  );
}
