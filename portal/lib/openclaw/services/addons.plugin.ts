import { z } from "zod";
import { deleteServiceCredential, readServiceStatus, setServiceCredential } from "@/lib/credentials/service-vault";
import { personalServices } from "@/lib/flatcode/addon-access";
import { cratesFor } from "@/lib/flatcode/crates";
import { isServiceEnabled, isServiceHidden, registerManagedMcpService } from "../managed-mcp";
import { bundledServers, type BundledServer } from "./addon-inventory";
import { providerAuth } from "./_generated-addon-auth.mjs";

async function verify({ probe, id }: BundledServer, token: string) {
  if (!probe) return; // No free verification endpoint. Label as unverified in the Portal.
  const { headers } = providerAuth(id, probe.headers, token);
  if (probe.body) headers.set("Content-Type", "application/json");
  const response = await fetch(probe.url, {
    method: probe.body ? "POST" : "GET", headers, body: JSON.stringify(probe.body),
    cache: "no-store", redirect: "error", credentials: "omit", signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("Provider rejected credential");
  }
  if (id === "xero") {
    // The pinned Xero client selects the first tenant, not a user-selected one.
    const connections = await response.json();
    if (!Array.isArray(connections) || connections.length !== 1 || !connections[0]?.tenantId ||
        connections[0].tenantType !== "ORGANISATION") throw new Error("Authorize just one Xero organization");
  } else if (id === "linear" || id === "monday" || id === "buildkite" || id === "hashnode" || id === "cloudflare") {
    const body = await response.json();
    const verified = id === "cloudflare" ? body.result?.status === "active" :
      id === "buildkite" ? body.data?.viewer?.user?.id :
        id === "hashnode" ? body.data?.me?.id : body.data;
    if (body.errors?.length || !verified) throw new Error("Invalid credential");
  } else await response.body?.cancel();
}

for (const bundle of bundledServers) {
  const { id: service, name: label, description, help, tools, writes, accountless } = bundle;
  registerManagedMcpService({
    service, label, description, bundle, crateOnly: true, prefix: `${service}-`, capabilityScope: `${service}.token`,
    toolGroups: [
      { id: "read", label, description, tools },
      ...(writes?.length ? [{ id: "write", label: "Changes", description: "Changes require write access. Team tool reviews apply.", tools: writes }] : []),
    ],
    auth: { kind: "form", fields: accountless ? [] : [{ name: "token", label: `${label} access token or API key`, type: "secret", help }] },
    async readStatus(userId) {
      if (accountless) return { connected: true, meta: { auth: "none", verified: null } };
      const status = await readServiceStatus(userId, service, true);
      return { connected: status.connected, updatedAt: status.updatedAt?.getTime(), lastUsedAt: status.lastUsedAt?.getTime(),
        meta: { auth: "form", verified: status.data?.verified === true } };
    },
    async setCredential(userId, payload) {
      if (accountless) throw new Error("No credential required");
      const secret = z.string().trim().regex(/^[\x21-\x7e]{8,8192}$/).parse(payload.token);
      if (bundle.entryEnv === "FLATCLAW_UPSTREAM_MCP_ENTRY" && !/^[a-zA-Z0-9_.~+=:/-]{8,4096}$/.test(secret)) {
        throw new Error("Invalid integration credential format");
      }
      await verify(bundle, secret);
      if (!await isServiceEnabled(service) || await isServiceHidden(service) ||
          (!personalServices(userId).has(service) && !cratesFor(userId).some(c => c.services.some(s => s.id === service)))) {
        throw new Error("Service not assigned");
      }
      await setServiceCredential(userId, service, { secret, data: { verified: !!bundle.probe } });
    },
    deleteCredential: userId => deleteServiceCredential(userId, service),
  });
}
