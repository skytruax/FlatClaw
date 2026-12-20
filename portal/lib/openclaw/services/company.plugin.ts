import { z } from "zod";
import { registerManagedMcpService, type ManagedMcpService } from "../managed-mcp";
import { deleteServiceCredential, readServiceCredential, readServiceStatus, setServiceCredential } from "@/lib/credentials/service-vault";

// Operators publish a fixed set of HTTPS destinations. The only value a
// credential form accepts is that person's token, never a URL or command.
const definition = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9]{0,11}$/),
  name: z.string().trim().min(1).max(80),
  tools: z.array(z.string().regex(/^[a-zA-Z0-9_-]{1,32}$/)).min(1).max(128),
});

export function companyService(input: z.infer<typeof definition>): ManagedMcpService {
  const { id, name, tools } = definition.parse(input);
  const service = `company-${id}`;
  const urlEnvVar = `FLATCLAW_MCP_${id.toUpperCase()}_URL`;
  const url = new URL(process.env[urlEnvVar] ?? "");
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error(`Set ${urlEnvVar} to an HTTPS MCP address without credentials or query parameters.`);
  }
  return {
    service, label: name, prefix: `x${id}-`, capabilityScope: `${service}.token`,
    description: "Company MCP connection. An administrator supplies this user's access token.",
    remote: { urlEnvVar, transport: "streamable-http" },
    toolGroups: [{ id: "company", label: name, description: "Company tools", tools }],
    auth: { kind: "form", fields: [{ name: "token", label: "Access token", type: "secret" }] },
    async setCredential(userId, payload) {
      const token = String(payload.token ?? "").trim();
      if (!/^[\x21-\x7e]{1,8192}$/.test(token)) throw new Error("Invalid MCP access token.");
      await setServiceCredential(userId, service, { data: { endpoint: url.href }, secret: token });
    },
    async remoteToken(userId) {
      const record = await readServiceCredential(userId, service);
      if (!record?.secret || record.data?.endpoint !== url.href || new URL(process.env[urlEnvVar] ?? "").href !== url.href) {
        throw new Error("Reconnect this service to its current endpoint.");
      }
      return record.secret;
    },
    async readStatus(userId) {
      const row = await readServiceStatus(userId, service);
      return { connected: row.connected && row.data?.endpoint === url.href,
        updatedAt: row.updatedAt?.getTime(), lastUsedAt: row.lastUsedAt?.getTime() };
    },
    deleteCredential: (userId) => deleteServiceCredential(userId, service),
  };
}

if (process.env.FLATCLAW_COMPANY_MCP) {
  const definitions = z.array(definition).max(32).refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length)
    .parse(JSON.parse(process.env.FLATCLAW_COMPANY_MCP));
  for (const item of definitions) registerManagedMcpService(companyService(item));
}
