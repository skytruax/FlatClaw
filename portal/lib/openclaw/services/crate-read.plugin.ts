import { and, eq } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { readServiceStatus, setServiceCredential } from "@/lib/credentials/service-vault";
import { readServiceOauthStatus } from "@/lib/credentials/oauth";
import { crateOAuth } from "@/lib/credentials/crate-oauth";
import { registerManagedMcpService } from "../managed-mcp";
import { crateTools, requireReadAssignment } from "./crate-adapters";
import { verifyCredential } from "./provider-api";
import { hosted } from "./hosted-tools";
import { figmaTools } from "./figma-tools";

const providers = [
  {
    service: "fireflies", label: "Fireflies", description: "Review meetings, transcripts and summaries. Connect in the browser for the hosted meeting tools.",
    name: "apiKey", field: "API key", help: "Use your personal key from Fireflies Integrations > Fireflies API.",
  },
  {
    service: "figma", label: "Figma", description: "Work with design files, comments, developer resources and variables.",
    name: "accessToken", field: "Personal access token",
    help: "In Figma Settings > Security, create a token with current_user:read, file_content:read and file_comments:read.",
  },
  {
    service: "slack", label: "Slack", description: "Search conversations, including private messages. Connect in the browser for the hosted Slack tools.",
    name: "userToken", field: "User OAuth token",
    help: "Use a Slack app user token, not a bot token. Request channels:read, channels:history, groups:read, groups:history and search:read only as needed.",
  },
] as const;

for (const { service, label, name, field, help, description } of providers) {
  const upstream = hosted(service);
  const tools = (write: boolean) => service === "figma" ? figmaTools.filter(t => t.write === write).map(t => t.tool.name)
    : upstream![write ? "write" : "read"];
  registerManagedMcpService({
    service, label, description, prefix: `${service}-`, capabilityScope: `${service}.token`, crateOnly: true,
    browserAuth: crateOAuth(service),
    auth: { kind: "form", fields: [{ name, label: field, type: "secret", required: true, help }] },
    toolGroups: [
      { id: "read", label, description, tools: [...crateTools[service].map(({ tool }) => tool.name), ...tools(false)] },
      { id: "write", label: "Changes", description: "Changes require write access. Team tool reviews apply.", tools: tools(true) },
    ],
    async setCredential(userId, payload) {
      const { secret, identity } = await verifyCredential(service, payload[name]);
      await requireReadAssignment(userId, service);
      await setServiceCredential(userId, service, { secret, data: { identity } }, true);
    },
    async readStatus(userId) {
      const oauth = await readServiceOauthStatus(userId, service);
      // The time of consent identifies this connection. A token refresh must not look like a new one.
      if (oauth.connected) return { connected: true, identity: oauth.identity, updatedAt: oauth.grantedAt?.getTime(), meta: { auth: "oauth" } };
      const status = await readServiceStatus(userId, service, true);
      const identity = typeof status.data?.identity === "string" ? status.data.identity : null;
      return {
        connected: status.connected && !!identity, identity, meta: { auth: "form" },
        updatedAt: status.updatedAt?.getTime(), lastUsedAt: status.lastUsedAt?.getTime(),
      };
    },
    async deleteCredential(userId) {
      db.transaction(tx => {
        const { serviceCredentials: form, serviceOauthTokens: oauth } = schema;
        tx.delete(form).where(and(eq(form.userId, userId), eq(form.service, service))).run();
        tx.delete(oauth).where(and(eq(oauth.userId, userId), eq(oauth.service, service))).run();
      });
    },
  });
}
