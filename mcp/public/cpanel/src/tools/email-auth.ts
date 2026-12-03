import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CpanelClient } from "../cpanel-api.js";
import { handleToolCall, formatData, formatSuccess } from "../tool-helpers.js";
import { validateDomain } from "../validation.js";

export function registerEmailAuthTools(server: McpServer, client: CpanelClient) {
  server.tool(
    "enable_dkim",
    "Enable DKIM (DomainKeys Identified Mail) for a domain",
    { domain: z.string().describe("Domain name") },
    async ({ domain }) =>
      handleToolCall(async () => {
        const d = validateDomain(domain);
        const result = await client.uapi("EmailAuth", "enable_dkim", { domain: d });
        return formatSuccess(`DKIM enabled for: ${d}`, result.data);
      })
  );

  server.tool(
    "disable_dkim",
    "Disable DKIM for a domain",
    { domain: z.string().describe("Domain name") },
    async ({ domain }) =>
      handleToolCall(async () => {
        const d = validateDomain(domain);
        const result = await client.uapi("EmailAuth", "disable_dkim", { domain: d });
        return formatSuccess(`DKIM disabled for: ${d}`, result.data);
      })
  );

  server.tool(
    "ensure_dkim_keys",
    "Ensure DKIM keys exist for the given domain (generates a missing key). Call list_domains first if you need to enumerate domains and then call this per-domain.",
    {
      domain: z
        .string()
        .describe(
          "Domain name to ensure DKIM keys for (e.g. flatclaw.org). cPanel UAPI requires at least one explicit domain — there is no all-domains shortcut."
        ),
    },
    async ({ domain }) =>
      handleToolCall(async () => {
        const d = validateDomain(domain);
        const result = await client.uapi("EmailAuth", "ensure_dkim_keys_exist", {
          domain: d,
        });
        return formatData(result.data);
      })
  );

  server.tool(
    "validate_dkim",
    "Validate current DKIM configuration for a specific domain. cPanel's UAPI requires per-domain calls; iterate via list_domains if you need all.",
    { domain: z.string().describe("Domain to validate (e.g. flatclaw.org)") },
    async ({ domain }) =>
      handleToolCall(async () => {
        const d = validateDomain(domain);
        const result = await client.uapi("EmailAuth", "validate_current_dkims", { domain: d });
        return formatData(result.data);
      })
  );

  server.tool(
    "validate_spf",
    "Validate current SPF records for a specific domain. Iterate via list_domains for all.",
    { domain: z.string().describe("Domain to validate") },
    async ({ domain }) =>
      handleToolCall(async () => {
        const d = validateDomain(domain);
        const result = await client.uapi("EmailAuth", "validate_current_spfs", { domain: d });
        return formatData(result.data);
      })
  );

  server.tool(
    "install_spf_records",
    "Install/update SPF records for a specific domain.",
    { domain: z.string().describe("Domain to install/update SPF for") },
    async ({ domain }) =>
      handleToolCall(async () => {
        const d = validateDomain(domain);
        const result = await client.uapi("EmailAuth", "install_spf_records", { domain: d });
        return formatSuccess(`SPF records installed/updated for ${d}`, result.data);
      })
  );

  server.tool(
    "validate_ptr_records",
    "Validate current PTR (reverse DNS) records for a specific domain.",
    { domain: z.string().describe("Domain to validate PTR for") },
    async ({ domain }) =>
      handleToolCall(async () => {
        const d = validateDomain(domain);
        const result = await client.uapi("EmailAuth", "validate_current_ptrs", { domain: d });
        return formatData(result.data);
      })
  );
}
