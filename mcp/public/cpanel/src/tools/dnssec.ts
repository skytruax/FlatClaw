import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CpanelClient } from "../cpanel-api.js";
import { handleToolCall, formatData, formatSuccess } from "../tool-helpers.js";
import { validateDomain } from "../validation.js";

export function registerDnssecTools(server: McpServer, client: CpanelClient) {
  server.tool(
    "enable_dnssec",
    "Enable DNSSEC for a domain",
    { domain: z.string().describe("Domain name") },
    async ({ domain }) =>
      handleToolCall(async () => {
        const d = validateDomain(domain);
        const result = await client.uapi("DNSSEC", "enable_dnssec", { domain: d });
        return formatSuccess(`DNSSEC enabled for: ${d}`, result.data);
      })
  );

  server.tool(
    "disable_dnssec",
    "Disable DNSSEC for a domain",
    { domain: z.string().describe("Domain name") },
    async ({ domain }) =>
      handleToolCall(async () => {
        const d = validateDomain(domain);
        const result = await client.uapi("DNSSEC", "disable_dnssec", { domain: d });
        return formatSuccess(`DNSSEC disabled for: ${d}`, result.data);
      })
  );

  server.tool(
    "get_dnssec_ds_records",
    "Fetch DS records for a DNSSEC-enabled domain (needed for registrar configuration)",
    { domain: z.string().describe("Domain name") },
    async ({ domain }) =>
      handleToolCall(async () => {
        const d = validateDomain(domain);
        const result = await client.uapi("DNSSEC", "fetch_ds_records", { domain: d });
        return formatData(result.data);
      })
  );

  server.tool(
    "export_dnssec_key",
    "Export a DNSSEC DNSKEY record for a specific key on a domain. cPanel requires the key_id; use get_dnssec_ds_records first to discover existing key_ids for the domain. Returns a structured note if the domain has no DNSSEC keys yet (call enable_dnssec first).",
    {
      domain: z.string().describe("Domain name"),
      key_id: z
        .string()
        .describe(
          "DNSSEC key id to export (numeric string). Get from get_dnssec_ds_records or list_keys."
        ),
    },
    async ({ domain, key_id }) =>
      handleToolCall(async () => {
        const d = validateDomain(domain);
        try {
          const result = await client.uapi("DNSSEC", "export_zone_dnskey", {
            domain: d,
            key_id,
          });
          return formatData(result.data);
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes("does not have DNSSEC") || msg.includes("no key")) {
            return formatData({
              note: `Domain ${d} has no DNSSEC keys to export. Call enable_dnssec for this domain first.`,
              key: null,
            });
          }
          throw err;
        }
      })
  );

  server.tool(
    "set_dnssec_nsec3",
    "Enable NSEC3 for a DNSSEC domain (prevents zone enumeration)",
    { domain: z.string().describe("Domain name") },
    async ({ domain }) =>
      handleToolCall(async () => {
        const d = validateDomain(domain);
        const result = await client.uapi("DNSSEC", "set_nsec3", { domain: d });
        return formatSuccess(`NSEC3 enabled for: ${d}`, result.data);
      })
  );

  server.tool(
    "unset_dnssec_nsec3",
    "Disable NSEC3 for a DNSSEC domain (revert to NSEC)",
    { domain: z.string().describe("Domain name") },
    async ({ domain }) =>
      handleToolCall(async () => {
        const d = validateDomain(domain);
        const result = await client.uapi("DNSSEC", "unset_nsec3", { domain: d });
        return formatSuccess(`NSEC3 disabled for: ${d}`, result.data);
      })
  );
}
