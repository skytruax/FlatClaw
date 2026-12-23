import type { panelConfig } from "@/lib/flatcode/panel-config";
import { sourceLabels } from "@/lib/flatcode/model-groups";
import { refreshApprovals } from "./browser-approvals";
import type { Exchange } from "./browser-turn";

export type Root = { id: string; name: string; kind: "personal" | "flatcrate" | "shared"; files: "read" | "write" };
export type Model = { id: string; name: string; tools: boolean; images: boolean; source: string };
export type Gateway = Awaited<ReturnType<typeof connect>>;
export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

const API = "/api/portal/me/gateway/";
const REVISION = "x-flatclaw-revision";
const validId = /^[a-zA-Z0-9_-]{1,80}$/;
const maxBytes = 8 * 1024 * 1024;
export const maxAttachmentBytes = 4 * 1024 * 1024;

// Refusals that concern one request and leave the tab's access as it was.
const ONE_REQUEST = new Set(["tool_not_allowed", "model_not_allowed", "file_exists", "reasoning_unavailable"]);

export async function connect(account: string, agent: string, project: string, lifetime: AbortSignal, invalidate: () => void) {
  function stale(): never {
    if (!lifetime.aborted) invalidate();
    throw new Error("Your account or workspace access changed. Reload to reconnect.");
  }

  async function request(route: string, workspace?: string, revision?: string, body?: File | string, signal?: AbortSignal) {
    const headers = new Headers({ "x-flatclaw-account": account, "x-flatclaw-agent": agent });
    if (workspace) headers.set("x-flatclaw-workspace", workspace);
    if (revision) headers.set(REVISION, revision);
    if (body !== undefined) headers.set("Content-Type", typeof body === "string" ? "application/json" : "application/octet-stream");
    if (route.startsWith("mcp/")) headers.set("Accept", "application/json, text/event-stream");
    const abort = signal ? AbortSignal.any([lifetime, signal]) : lifetime;
    abort.throwIfAborted();
    const response = await fetch(API + route, {
      method: body === undefined ? "GET" : "POST", headers, body, signal: abort,
      mode: "same-origin", credentials: "same-origin", redirect: "error", cache: "no-store",
    });
    abort.throwIfAborted();
    if (!response.ok) {
      const error = response.headers.get("content-type")?.includes("application/json") ? (await response.json()).error : null;
      // The tab cannot continue once the session, the account or its access is
      // gone. A refusal for one service, one model or one file is an ordinary
      // error: the member reads its message and the chats stay.
      const { status } = response;
      if (status === 401 || (status === 403 && !ONE_REQUEST.has(error?.code)) ||
          (status === 409 && !ONE_REQUEST.has(error?.code))) stale();
      throw new Error(typeof error?.message === "string" ? error.message : `Gateway request failed (HTTP ${response.status}).`);
    }
    if (revision && response.headers.has(REVISION) && response.headers.get(REVISION) !== revision) stale();
    return response;
  }

  const data: { workspaces: Partial<Root>[] } = await (await request("workspaces")).json();
  const roots: Root[] = data.workspaces.map(({ id, name, kind, files }) => {
    if (!id || !validId.test(id) || !name) throw new Error("Invalid workspace list.");
    const type = id === "personal" ? "personal" : kind === "flatcrate" ? kind : "shared";
    // The original personal and legacy shared rows omit both kind and files.
    return { id, name, kind: type, files: files === "write" || (!files && type !== "flatcrate") ? "write" : "read" };
  });
  const projects = roots.filter(root => root.kind !== "shared");
  const active = projects.find(root => root.id === project);
  if (!active || !projects.some(root => root.id === "personal") || new Set(roots.map(r => r.id)).size !== roots.length) return stale();

  async function session(id: string, expected?: string, signal?: AbortSignal) {
    const response = await request("session", id, expected, undefined, signal);
    const panel: ReturnType<typeof panelConfig> & {
      connectionAccess?: Record<string, "read" | "write">; builtInTools?: string[];
    } = await response.json();
    const revision = response.headers.get(REVISION);
    if (!revision || panel.workspaceId !== id || (expected && expected !== revision)) return stale();
    return { panel, revision };
  }

  const { panel, revision } = await session(project);
  const { model, provider, mcp } = panel.config;
  const models: Model[] = Object.entries(provider.flatclaw.models).map(([id, options]) => ({
    id, name: options.name, tools: options.tool_call === true, images: options.attachment === true,
    source: Object.entries(sourceLabels).find(([key]) => key === panel.modelSources[id])?.[1] ?? "FlatClaw Gateway",
  }));
  const selected = models.find(m => `flatclaw/${m.id}` === model);
  if (!selected) throw new Error("The assigned model is unavailable.");
  const services = Object.keys(mcp).filter(id => validId.test(id) && mcp[id].enabled);
  // For display only. Tool access is established by the current tools/list.
  const builtins = services.includes("essentials") && Array.isArray(panel.builtInTools) ? panel.builtInTools : [];
  const webTools = ["web_search", "web_fetch"].filter(name => builtins.includes(name));
  const names = new Map([["google", "Google Workspace"], ["jira", "Jira and Confluence"], ["fireflies", "Fireflies"],
    ["slack", "Slack"], ["figma", "Figma"]]);
  const connections = services.filter(id => id !== "essentials").map(id => ({
    id, name: names.get(id) ?? id.replace(/[-_]/g, " "), mode: panel.connectionAccess?.[id],
  }));
  const visible = roots.filter(r => r.id === "personal" || r.id === project || (project === "personal" && r.kind === "shared"));
  const personal = project === "personal" ? revision : (await session("personal")).revision;
  lifetime.throwIfAborted();

  function files(id: string, path: string, action: "list" | "download" | "upload", file?: File, signal?: AbortSignal) {
    const root = visible.find(r => r.id === id);
    if (!root || (action === "upload" && (root.files !== "write" || !file || file.size > 50 * 1024 * 1024))) {
      throw new Error("This file request is not allowed.");
    }
    const query = new URLSearchParams({ path });
    if (action === "download") query.set("download", "1");
    const crate = root.kind === "flatcrate";
    return request(`workspaces/${id}?${query}`, crate ? project : "personal", crate ? revision : personal,
      action === "upload" ? file : undefined, signal);
  }

  async function rpc(service: string, method: "tools/list" | "tools/call", params: object, signal: AbortSignal) {
    if (!services.includes(service)) throw new Error("This service is not available.");
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
    const response = await request(`mcp/${service}`, project, revision, body, signal);
    const message = await response.json();
    if (message?.id !== 1 || message.jsonrpc !== "2.0" || message.error || !message.result) {
      throw new Error(`Could not complete the ${service} request.`);
    }
    return message.result;
  }

  return {
    scopeKey: JSON.stringify([account, agent, project]), active, projects, roots: visible, models,
    defaultModel: selected, services, connections, webTools, revision, instructions: panel.instructions, files, rpc,
    revalidate: (signal?: AbortSignal) => session(project, revision, signal),
    refreshApprovals: (thread: Exchange[], signal: AbortSignal) =>
      refreshApprovals(thread, account, agent, AbortSignal.any([lifetime, signal]), stale),
    complete: (body: object, signal: AbortSignal) => {
      const json = JSON.stringify(body);
      if (new TextEncoder().encode(json).length > maxBytes) throw new Error("Start a new chat or send fewer attachments. Requests are limited to 8 MiB.");
      return request("openai/chat/completions", project, revision, json, signal);
    },
  };
}

// Browser counterpart of lib/flatcode/completion.ts. Never dispatch calls
// from a partial stream, a second choice, or a truncated tool response.
export async function completion(response: Response, progress: (text: string) => void) {
  if (!response.body || !response.headers.get("content-type")?.startsWith("text/event-stream")) {
    throw new Error("Expected a Gateway response stream.");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const calls: ToolCall[] = [];
  let pending = "", text = "", reasoning = "", finish = "", bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      const blocks = (pending + (done ? "\n\n" : "")).split(/\r?\n\r?\n/);
      pending = blocks.pop()!;
      if (pending.length > maxBytes) throw new Error("The model response is too large.");
      for (const block of blocks) {
        const data = block.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5)).join("\n").trim();
        if (!data) continue;
        if (data === "[DONE]") {
          if (finish === "length") throw new Error("The model reached its output limit. Request a shorter response.");
          if (calls.length ? finish !== "tool_calls" : finish !== "stop" || !text.trim()) throw new Error("Incomplete model response.");
          return { text, calls, reasoning };
        }
        const event = JSON.parse(data);
        if (event.error) throw new Error("The model could not complete this response.");
        const choice = event.choices?.find((c: { index: number }) => c.index === 0);
        if (!choice) continue; // usage
        if (finish) throw new Error("Unexpected content after the model finished.");
        const delta = choice.delta;
        if (delta?.function_call) throw new Error("Unsupported tool request.");
        const content = delta?.content || delta?.refusal || "";
        const thought = delta?.reasoning_content ?? delta?.reasoning ?? "";
        bytes += content.length + thought.length;
        text += content;
        reasoning += thought;
        for (const part of delta?.tool_calls ?? []) {
          const index = part.index ?? 0;
          if (!Number.isInteger(index) || index < 0 || index > calls.length || index >= 6) throw new Error("Invalid tool call sequence.");
          const call = calls[index] ??= { id: "", type: "function", function: { name: "", arguments: "" } };
          call.id += part.id ?? "";
          call.function.name += part.function?.name ?? "";
          call.function.arguments += part.function?.arguments ?? "";
          if (call.id.length > 256 || call.function.name.length > 64 || call.function.arguments.length > 128_000) {
            throw new Error("The proposed tool request is too large.");
          }
        }
        if (bytes > maxBytes) throw new Error("The model response is too large.");
        if (content) progress(text);
        if (choice.finish_reason) finish = choice.finish_reason;
      }
      if (done) throw new Error("Gateway response interrupted.");
    }
  } finally {
    await reader.cancel();
  }
}
