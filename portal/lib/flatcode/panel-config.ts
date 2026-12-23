import { createHash } from "node:crypto";
import { minimumPanel, type GatewayUser } from "./access";
import type { Model } from "./catalog";
import type { EssentialTool } from "./essentials-settings";
import { modelSource } from "./model-groups";
import { levelsFor, reasoningFor } from "./reasoning";

export function panelConfig(user: GatewayUser, models: (Model & { synthetic?: boolean })[], connections: { id: string; revision?: number; reviews?: string[] }[],
  approvalsUrl: string, essentials: EssentialTool[] = []) {
  const model = `flatclaw/${user.access.defaultModelId}`;
  // This id is reserved. An installed service must never supply a built-in or its approval hints.
  const managed: { id: string; revision?: number | EssentialTool[]; reviews?: string[] }[] = connections.filter(({ id }) =>
    id !== "essentials" && user.access.services.includes(id));
  if (user.agentId && user.access.enabled && essentials.length) managed.unshift({ id: "essentials", revision: essentials });
  const visible = models.filter(m => user.access.modelIds.includes(m.id));
  return {
    server: { name: "FlatClaw", minimumPanel, approvalsUrl },
    user: { name: user.name, id: createHash("sha256").update(JSON.stringify([new URL(approvalsUrl, "https://localhost").origin, user.userId])).digest("hex") },
    workspaceId: user.crateId ?? "personal", notice: null,
    workspaceRevision: user.crateRevision,
    toolRevision: managed.length ? createHash("sha256").update(JSON.stringify(managed.map(s => [s.id, s.revision, s.reviews]))).digest("hex") : undefined,
    modelSources: Object.fromEntries(visible.map(m => [m.id, modelSource(m)])),
    reasoning: Object.fromEntries(visible.flatMap(m => {
      const options = reasoningFor(levelsFor(m.upstream, !!m.synthetic), user.access.reasoning?.[m.id]);
      return options ? [[m.id, options]] : [];
    })),
    managed: { providers: true, mcp: true, rules: true },
    instructions: user.access.instructions,
    config: {
      enabled_providers: ["flatclaw"], model, small_model: model, share: "disabled", autoupdate: false,
      provider: { flatclaw: {
        name: "FlatClaw Gateway", npm: "@ai-sdk/openai-compatible",
        options: { baseURL: "${FLATCODE}/openai", apiKey: "held-by-the-panel" },
        models: Object.fromEntries(visible.map((m) => [m.id, {
          name: m.name, reasoning: true, tool_call: true,
          limit: { context: m.context, input: Math.min(m.context - m.output, 262144), output: m.output },
          ...(m.images && { attachment: true, modalities: { input: ["text", "image"], output: ["text"] } }),
        }])),
      } },
      mcp: Object.fromEntries(managed.map(({ id }) => [id, {
        type: "remote", url: "${FLATCODE}/mcp/" + id, enabled: true, oauth: false,
      }])),
      permission: {
        edit: "ask", external_directory: "ask",
        read: { "*": "allow", "*.env": "ask", "*.env.*": "ask" },
        bash: { "*": "ask", "git status": "allow", "git diff": "allow", "sudo *": "deny" },
      },
    },
  };
}

export function sessionResponse(req: Request, config: ReturnType<typeof panelConfig>) {
  const body = JSON.stringify(config);
  const etag = `"${createHash("sha256").update(body).digest("hex")}"`;
  const headers = { etag, "Cache-Control": "private, no-store", "Content-Type": "application/json",
    Vary: "Authorization, X-FlatClaw-Workspace, X-FlatClaw-Essentials" };
  return req.headers.get("if-none-match") === etag
    ? new Response(null, { status: 304, headers }) : new Response(body, { headers });
}
