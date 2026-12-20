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
import { canvasStatus, canvasTools, disconnectCanvas } from "./figma-canvas";

const providers = [
  {
    service: "fireflies", label: "Fireflies", description: "Review meetings, transcripts and summaries. Connect in the browser for the hosted meeting tools.",
    name: "apiKey", field: "API key", help: "Use your personal key from Fireflies Integrations > Fireflies API.",
  },
  {
    service: "figma", label: "Figma", description: "Work with design files, comments, developer resources and variables. Pair Canvas separately for live editing.",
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
      { id: "write", label: "Changes", description: "Each change requires a fresh approval.", tools: tools(true) },
    ],
    async setCredential(userId, payload) {
      const { secret, identity } = await verifyCredential(service, payload[name]);
      await requireReadAssignment(userId, service);
      await setServiceCredential(userId, service, { secret, data: { identity } }, true);
    },
    async readStatus(userId) {
      const oauth = await readServiceOauthStatus(userId, service);
      if (oauth.connected) return { connected: true, identity: oauth.identity, updatedAt: oauth.updatedAt?.getTime(), meta: { auth: "oauth" } };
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

registerManagedMcpService({
  service: "figma_canvas", label: "Figma Canvas", description: "Pair the open Figma document from My FlatCrates.",
  prefix: "figma-canvas-", capabilityScope: "figma_canvas.token", crateOnly: true,
  auth: { kind: "form", fields: [] },
  toolGroups: [false, true].map(write => ({ id: write ? "write" : "read", label: write ? "Edit" : "Inspect",
    description: "Only the paired Figma document", tools: canvasTools.filter(t => t.write === write).map(t => t.tool.name) })),
  readStatus: async (userId, crateId) => canvasStatus(userId, crateId),
  deleteCredential: async userId => { disconnectCanvas(userId); },
});
