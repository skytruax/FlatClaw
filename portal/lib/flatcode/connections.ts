import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema, CallToolResultSchema, ListToolsRequestSchema, ListToolsResultSchema,
  type CallToolResult, type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { db, schema } from "@/lib/db/client";
import { readOauthAppStatus } from "@/lib/credentials/oauth-app";
import { readServiceCredential } from "@/lib/credentials/service-vault";
import { getValidServiceAccessToken } from "@/lib/credentials/oauth-token-bridge";
import { hosted } from "@/lib/openclaw/services/hosted-tools";
import { SECRET_LIKE_ENV } from "@/lib/gateways/env";
import { assertAgentId, gatewayMode } from "@/lib/gateways/paths";
import { gatewayClientFor, gatewayRecord } from "@/lib/gateways/registry";
import { reportFailure } from "@/lib/http/failure";
import { publicOrigin } from "@/lib/http/public-origin";
import { ensureCapabilityToken } from "@/lib/oauth/capability-tokens";
import { findAgentEntry } from "@/lib/openclaw/agent-roster";
import { gatewayToolName } from "@/lib/openclaw/agent-tool-policy";
import { PENDING_STATUS } from "@/lib/openclaw/approvals";
import { readGatewayConfig } from "@/lib/openclaw/gateway-config";
import { googleAdditionalReads } from "@/lib/openclaw/services/google/additional-reads";
import { atlassianAdditionalReads } from "@/lib/openclaw/services/jira/additional-reads";
import "@/lib/openclaw/services";
import {
  getHiddenServices, getManagedMcpService, isServiceEnabled, listManagedMcpServices, managedMcpEntry, managedMcpServerName,
  type ManagedMcpService, type ManagedMcpEntry,
} from "@/lib/openclaw/managed-mcp";
import { accessFor, gatewayOwner, refused, scopedUser, type GatewayUser } from "./access";
import { cratesFor, groupedServices, serviceModeFor } from "./crates";
import { personalServices } from "./addon-access";
import { savePdfDraft } from "./workspaces";
import { ApprovalQueueFull, queueApproval } from "./approvals";
import { readJson } from "./completion";
import { ConnectionBusy, disconnect, withConnection } from "./connections-client";
import { relayProblem } from "./tool-problems";

async function credential(svc: ManagedMcpService, userId: string, crateId?: string | null) {
  if (!(await isServiceEnabled(svc.service))) return null;
  const status = await svc.readStatus(userId, crateId ?? undefined);
  return status.connected === true ? status : null;
}

export interface ServiceSetup {
  id: string;
  name: string;
  steps: ("show" | "oauth" | "enable" | "connect" | "unavailable")[];
}

export async function serviceChoices(userId: string, includeSetup = false, crateId?: string) {
  const services = [];
  const setup: ServiceSetup[] = [];
  const hidden = includeSetup ? await getHiddenServices() : null;
  const grouped = groupedServices();
  // The legacy admin Gateway picker must not persist a self-service choice
  // back into the old unrestricted personal access list.
  const assigned = crateId ? new Set(cratesFor(userId).find(c => c.id === crateId)?.services.map(s => s.id)) :
    includeSetup ? new Set<string>() : personalServices(userId);
  for (const svc of listManagedMcpServices()) {
    if (!assigned.has(svc.service) && (crateId || svc.crateOnly || grouped.has(svc.service))) continue;
    const option = { id: svc.service, name: svc.label };
    try {
      const enabled = await isServiceEnabled(svc.service);
      const status = enabled && await svc.readStatus(userId, crateId);
      if (status && status.connected === true) {
        services.push({ ...option, ...(status.updatedAt != null && { revision: status.updatedAt }) });
      } else if (hidden) {
        // Visibility only affects setup. Hiding a working service does not revoke it.
        const steps: ServiceSetup["steps"] = [];
        if (hidden.has(svc.service)) steps.push("show");
        if (svc.auth.kind === "oauth" && !(await readOauthAppStatus(svc.service)).configured) steps.push("oauth");
        steps.push(enabled ? "connect" : "enable");
        setup.push({ ...option, steps });
      }
    } catch {
      // Never return a vault error or advertise an unreadable connection.
      if (includeSetup) setup.push({ ...option, steps: ["unavailable"] });
      else console.warn(`[gateway] Unable to check connection status for ${svc.service}`);
    }
  }
  return { services, setup };
}

export async function connectedServices(userId: string, crateId?: string) {
  return (await serviceChoices(userId, false, crateId)).services;
}

const patterns = z.array(z.string().trim().min(1).toLowerCase()).default([]);
const policy = z.object({ deny: patterns, allow: patterns, alsoAllow: patterns }).prefault({});

// OpenClaw matches case-insensitive '*' globs on its shortened tool id.
function matches(pattern: string, id: string): boolean {
  if (!pattern.includes("*")) return pattern === id || pattern === "group:mcp";
  const parts = pattern.split("*");
  if (!id.startsWith(parts[0]) || !id.endsWith(parts.at(-1)!)) return false;
  let offset = parts[0].length;
  for (const part of parts.slice(1, -1)) {
    const at = id.indexOf(part, offset);
    if (at === -1) return false;
    offset = at + part.length;
  }
  return offset <= id.length - parts.at(-1)!.length;
}

// Exact handlers in mcp/public/{google-workspace,atlassian}/src/tools, not name patterns or
// MCP hints. Free/busy, JQL search and count are POST queries. Gmail returns
// attachment bytes inline; Drive and Jira downloads can write host files.
const reads = new Map([
  ["google", new Set([
    ...googleAdditionalReads,
    "gmail_search", "gmail_get", "gmail_get_thread", "gmail_list_labels", "gmail_list_drafts", "gmail_get_attachment",
    "calendar_list_calendars", "calendar_events", "calendar_get_event", "calendar_freebusy", "drive_ls", "drive_search", "drive_get",
    "docs_get", "docs_get_raw", "sheets_read", "sheets_get_metadata", "contacts_list", "contacts_search", "contacts_get", "contacts_me", "contacts_list_directory",
  ])],
  ["jira", new Set([
    ...atlassianAdditionalReads,
    "get_issue", "search_issues", "list_transitions", "approximate_issue_count", "get_issue_type_fields", "list_issue_links", "list_link_types",
    "list_comments", "get_project", "list_projects", "list_project_components", "list_project_issue_types", "list_project_statuses",
    "list_project_versions", "myself", "search_users", "list_assignable_users", "lookup_user_by_email", "list_issue_attachments", "get_attachment_metadata",
  ])],
]);

// A catalog wrapper can dispatch a different (possibly denied) tool.
function directTool(svc: ManagedMcpService, name: string) {
  return /^[a-zA-Z0-9_.-]{1,128}$/.test(name) && !/_(call|describe|help)$/i.test(name) && !svc.flatcodeDeniedTools?.includes(name);
}

function crateWrite(svc: ManagedMcpService, name: string) {
  if (svc.bundle) return svc.bundle.writes?.includes(name) === true;
  return svc.crateOnly && svc.toolGroups?.some(g => g.id === "write" && g.tools.includes(name));
}

export function cratePermits(svc: ManagedMcpService, mode: "read" | "write", tool: string) {
  if (mode !== "read" && mode !== "write") return false;
  const [group, duplicate] = svc.toolGroups?.filter(g => g.tools.includes(tool)) ?? [];
  if (!group || !directTool(svc, tool)) return false;
  if (svc.bundle) {
    // A mislabeled group must never turn a pinned write into a direct call.
    if (!svc.crateOnly || svc.bundle.id !== svc.service || duplicate) return false;
    const read = svc.bundle.tools.includes(tool), write = crateWrite(svc, tool);
    if (read === write || group.id !== (write ? "write" : "read")) return false;
  }
  if (svc.crateOnly) return group.id === "read" || (mode === "write" && group.id === "write");
  return mode === "write" || reads.get(svc.service)?.has(tool) === true;
}

// Never inherit a provider's annotations or _meta. Automatic consent needs a
// known, read-only operation in the Portal catalog even with a write grant.
export function automaticLookup(svc: ManagedMcpService, name: string) {
  if (!["fireflies", "slack", "figma", "google", "jira"].includes(svc.service)) return false;
  if (svc.service === "slack" && ["slack_search_public_and_private", "search_messages"].includes(name)) return false;
  return cratePermits(svc, "read", name) && !svc.toolGroups?.some(g => g.id === "write" && g.tools.includes(name));
}

async function resolveConnection(userId: string, agentId: string, svc: ManagedMcpService, crateId?: string | null) {
  const workspace = crateId ?? "personal";
  const mode = serviceModeFor(userId, workspace, svc.service);
  if (!mode && (crateId || svc.crateOnly || groupedServices().has(svc.service))) return null;
  // A config read or multi-page discovery can straddle a policy change. Do
  // not mix tools from two different grants in one response or pooled client.
  async function active() {
    if (!await isServiceEnabled(svc.service)) return false;
    if (svc.bundle && !svc.bundle.accountless) {
      const current = await svc.readStatus(userId, crateId ?? undefined);
      if (!current.connected || current.updatedAt !== status?.updatedAt) return false;
    }
    return serviceModeFor(userId, workspace, svc.service) === mode && (!!mode || !groupedServices().has(svc.service));
  }
  let status = await credential(svc, userId, crateId);
  if (!status) return null;
  const remote = hosted(svc.service);
  let browserEntry: ManagedMcpEntry | null = null;
  if (svc.crateOnly && mode && status.meta?.auth === "oauth") {
    const grant = await getValidServiceAccessToken(userId, svc.service);
    status = await credential(svc, userId, crateId);
    if (!status || status.meta?.auth !== "oauth" || status.identity !== grant.identity) return null;
    if (remote) browserEntry = { url: remote.url, transport: "streamable-http", headers: { Authorization: `Bearer ${grant.accessToken}` } };
  }
  assertAgentId(agentId);
  const perUser = gatewayMode() === "per-user";
  const record = perUser ? await gatewayRecord(agentId) : null;
  if (perUser && record?.userId !== userId) return null;
  const account = record && { uid: record.uid, gid: record.gid, stateDir: record.stateDir };
  // Read the full current deny set, including the managed globs the admin UI
  // omits. No catalog, transcript or chat is needed to resolve policy.
  const { blob } = await readGatewayConfig(await gatewayClientFor(agentId));
  const server = managedMcpServerName(svc, agentId);
  const registered = blob.mcp?.servers?.[server];
  const agent = findAgentEntry(blob, agentId);
  if (!agent || typeof agent !== "object" || Array.isArray(agent) || blob.mcp?.enabled === false || registered?.enabled === false) return null;
  if (!svc.crateOnly && (!registered || typeof registered !== "object" || Array.isArray(registered))) return null;
  const policies = [policy.parse(blob.tools), policy.parse(agent.tools)];
  const groups = svc.toolGroups ?? [];
  const deniedGroups = svc.roleDeniedGroups ? await svc.roleDeniedGroups(userId) : [];
  if (!Array.isArray(deniedGroups) || deniedGroups.some((id) => !groups.some((g) => g.id === id))) return null;
  const denied = new Set<string>();
  for (const group of groups) {
    if (deniedGroups.includes(group.id)) for (const tool of group.tools) denied.add(tool);
  }
  function allowed(name: string) {
    if (remote && browserEntry && !remote.read.includes(name) && !remote.write.includes(name)) return false;
    if (remote && !browserEntry && (remote.read.includes(name) || remote.write.includes(name))) return false;
    if (denied.has(name)) return false;
    if (mode ? !cratePermits(svc, mode, name) : !directTool(svc, name)) return false;
    if ((svc.remoteToken || svc.roleDeniedGroups) && !groups.some((group) => group.tools.includes(name))) return false;
    const id = gatewayToolName(server, name).toLowerCase();
    const match = (pattern: string) => matches(pattern, id);
    return policies.every((p) => !p.deny.some(match) &&
      (!p.allow.length || p.allow.some(match) || p.alsoAllow.some(match)));
  }

  if (svc.bundle) {
    const path = process.env[svc.bundle.entryEnv];
    if (!path || !mode || !svc.crateOnly || svc.bundle.id !== svc.service || (svc.bundle.private && !crateId)) return null;
    const env: Record<string, string> = {
      FLATCLAW_ADDON: svc.service,
      FLATCLAW_ADDON_MODE: svc.bundle.writes?.length && crateId && mode === "write" ? "write" : "read",
    };
    if (svc.bundle.private && svc.bundle.pdfTool && process.env.FLATCLAW_DRAFT_PYTHON) {
      env.FLATCLAW_DRAFT_PYTHON = process.env.FLATCLAW_DRAFT_PYTHON;
    }
    if (!svc.bundle.accountless) {
      const credential = await readServiceCredential(userId, svc.service);
      if (!credential?.secret) return null;
      env.ADDON_TOKEN = credential.secret;
    }
    browserEntry = { command: "node", args: [path], env };
  }
  if (!await active()) return null;
  const entry = svc.crateOnly ? browserEntry : await managedMcpEntry(svc, userId, agentId, async (user, scope) => {
    const caps = schema.agentCapabilities;
    const row = db.select({ token: caps.capabilityToken }).from(caps).where(and(
      eq(caps.userId, user), eq(caps.scope, scope), isNull(caps.revokedAt),
    )).get();
    if (!row?.token) throw new Error("No active capability");
    if (mode) {
      if (scope !== `${svc.service}.token` || serviceModeFor(user, workspace, svc.service) !== mode) throw new Error("Workspace access changed");
      return ensureCapabilityToken(user, `flatcrate:${workspace}:${scope}`);
    }
    return row.token;
  });
  if (mode && entry && "env" in entry && reads.has(svc.service)) {
    // Catalog mode hides the individual handlers behind *_call. Expose raw
    // handlers to this bridge only, retaining the toolset and approval gates.
    const key = `${svc.service.toUpperCase()}_MCP_MODE`;
    if (entry.env[key]?.toLowerCase() === "catalog") entry.env[key] = "verbose";
  }
  if (entry && "url" in entry && svc.remote?.tokenEnvVar && !entry.headers?.Authorization) return null;
  const secrets = !entry ? [] : "env" in entry
    ? Object.entries(entry.env).filter(([key]) => SECRET_LIKE_ENV.test(key)).map(([, value]) => value)
    : [entry.headers?.Authorization?.slice("Bearer ".length)];
  function guard(value: unknown) {
    const json = JSON.stringify(value);
    if (secrets.some((secret) => secret && json.includes(JSON.stringify(secret).slice(1, -1)))) {
      throw new Error("Unsafe connector response");
    }
  }
  const target = { userId, service: svc.service, crateId, mode, entry, account, updatedAt: status.updatedAt };
  const binding = createHash("sha256").update(JSON.stringify([userId, agentId, crateId, svc.service, mode,
    status.meta?.auth, status.updatedAt, status.identity])).digest("hex");
  return { active, allowed, guard, target, binding };
}

export async function checkTool(userId: string, service: string, tool: string, crateId?: string | null): Promise<boolean> {
  try {
    const svc = getManagedMcpService(service);
    const access = accessFor(userId);
    if (!svc || !access.enabled || (crateId ? serviceModeFor(userId, crateId, service) !== "write" : !access.services.includes(service))) return false;
    const { users } = schema;
    const user = db.select({ agentId: users.agentId }).from(users).where(eq(users.id, userId)).get();
    if (!user?.agentId) return false;
    const connection = await resolveConnection(userId, user.agentId, svc, crateId);
    return !!connection && (!crateId || connection.target.mode === "write") && connection.allowed(tool) && await connection.active();
  } catch {
    return false; // Never authorize a queued effect from stale or unreadable policy.
  }
}

type Connection = NonNullable<Awaited<ReturnType<typeof resolveConnection>>>;

/** Only called after the encrypted queue has atomically claimed this approval. */
export async function dispatchCrateApproval(row: { userId: string; keyId: string; agentId: string; crateId: string | null;
  service: string; tool: string; expiresAt: Date }, request: unknown) {
  const { userId, keyId, agentId, crateId, service, tool } = row;
  const svc = getManagedMcpService(service);
  if (!crateId || !svc?.crateOnly || !crateWrite(svc, tool)) return false;
  const owner = gatewayOwner(keyId);
  const scoped = owner && scopedUser(owner, crateId);
  if (!scoped || scoped.userId !== userId || scoped.agentId !== agentId) return false;
  const connection = await resolveConnection(userId, agentId, svc, crateId);
  if (!connection || connection.target.mode !== "write" || !connection.allowed(tool)) return false;
  const { executeCrateWrite } = await import("@/lib/openclaw/services/crate-actions");
  return withConnection(connection.target, async client => {
    const tools = await inventory(client, connection, svc, AbortSignal.timeout(15_000));
    const item = tools.find(t => t.name === tool);
    if (!item) return false;
    const latest = await resolveConnection(userId, agentId, svc, crateId);
    if (!latest?.allowed(tool) || !isDeepStrictEqual(connection.target, latest.target) || !await latest.active()) return false;
    return executeCrateWrite(userId, crateId, service, item, request, latest.binding, client, () => {
      const current = gatewayOwner(keyId);
      return !!current && row.expiresAt.getTime() > Date.now() && isDeepStrictEqual(scopedUser(current, crateId), scoped);
    });
  });
}

async function inventory(client: Client, connection: Connection, svc: ManagedMcpService, signal: AbortSignal) {
  const tools: Tool[] = [];
  let cursor: string | undefined;
  const deadline = Date.now() + 15_000;
  for (let page = 0; page < 16; page++) {
    // Read all pages, never a caller-provided cursor or a cached allow list.
    const result = await client.request({ method: "tools/list", params: { cursor } }, ListToolsResultSchema,
      { signal, timeout: Math.max(1, deadline - Date.now()) });
    for (const { name, description, inputSchema, execution } of result.tools) {
      if (!connection.allowed(name) || execution?.taskSupport === "required") continue;
      if (svc.flatcodeDeniedArguments?.some((key) => inputSchema.required?.includes(key))) continue;
      for (const key of svc.flatcodeDeniedArguments ?? []) {
        if (inputSchema.properties) delete inputSchema.properties[key];
      }
      tools.push({ name, description, inputSchema,
        ...(automaticLookup(svc, name) && { _meta: { "flatclaw/automatic": true } }),
      });
    }
    cursor = result.nextCursor;
    if (!cursor) {
      if (!await connection.active()) return [];
      connection.guard(tools);
      return tools;
    }
  }
  throw new Error("Too many tool pages");
}

function textResult(text: string, isError = false): CallToolResult {
  return { content: [{ type: "text", text }], isError };
}

// With `strict`, text that names the approval status must be a valid approval.
// A connection that can never hold an approval (a read grant, or a service whose
// changes the Portal proposes itself) may simply have read a document that
// mentions the word, so there such text is ordinary content.
function pending(result: CallToolResult, strict: boolean): unknown {
  if (result.structuredContent?.status === PENDING_STATUS) return result.structuredContent;
  for (const block of result.content) {
    if (block.type !== "text" || !block.text.includes(PENDING_STATUS)) continue;
    let envelope;
    try {
      envelope = JSON.parse(block.text);
    } catch (error) {
      if (strict) throw error;
      continue;
    }
    if (envelope?.status === PENDING_STATUS) return envelope;
    if (strict) throw new Error("Invalid approval response");
  }
  return null;
}

const denied = () => refused(403, "tool_not_allowed", "This connection is not available. Ask your administrator.");
const failed = () => refused(502, "upstream_error", "The connection could not complete this request.");

/** A new stateless Streamable HTTP server for every POST. Only its upstream
 * client is pooled. Never forward the device headers, session id or RPC body. */
export async function handleMcp(req: Request, user: GatewayUser, service: string, browser?: { revision?: number }): Promise<Response> {
  const svc = getManagedMcpService(service);
  const { agentId } = user;
  if (!svc || !agentId || !Array.isArray(user.access.services) || !user.access.services.includes(service)) return denied();
  if (req.headers.has("origin") && req.headers.get("origin") !== publicOrigin(req)) return denied();
  if (req.method !== "POST") {
    const response = refused(405, "method_not_allowed", "Use POST for this connection.");
    response.headers.set("Allow", "POST");
    return response;
  }
  let body: unknown;
  try {
    body = await readJson(req);
    if (Array.isArray(body)) throw new Error("Batches are not supported");
    if (browser && (!body || typeof body !== "object" || !("method" in body) ||
        (body.method !== "tools/list" && body.method !== "tools/call"))) {
      return refused(400, "invalid_request", "Use tools/list or tools/call.");
    }
  } catch (error) {
    if (error instanceof RangeError) return refused(413, "request_too_large", "The tool request is too large.");
    return refused(400, "invalid_request", "Send one valid MCP message.");
  }

  const server = new Server({ name: "flatclaw", version: "1" }, { capabilities: { tools: {} } });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  try {
    const connection = await resolveConnection(user.userId, agentId, svc, user.crateId);
    if (!connection) {
      disconnect(user.userId, service);
      return denied();
    }
    if (browser && (connection.target.updatedAt ?? undefined) !== browser.revision) {
      return refused(409, "access_changed", "This connection changed. Refresh your workspace.");
    }
    let failure: Response | undefined;
    const run = async <T>(fn: (client: Client) => Promise<T>, discovery?: AbortSignal) => {
      try {
        return await withConnection(connection.target, fn, discovery);
      } catch (error) {
        // The SDK otherwise embeds exception messages in JSON-RPC errors.
        if (error instanceof ConnectionBusy) {
          failure = refused(429, "busy", "This connection is busy. Try again shortly.");
          failure.headers.set("Retry-After", "1");
        } else {
          failure = failed();
          // The caller gets one sentence. The log gets the type of the failure, never its message.
          if (!req.signal.aborted) reportFailure(`Connector for ${svc.service} could not complete a request`, error);
        }
        throw new Error("Connection failed");
      }
    };
    server.setRequestHandler(ListToolsRequestSchema, () => run(async (client) => ({
      tools: await inventory(client, connection, svc, req.signal),
    }), req.signal));
    server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      const blocked = () => textResult("Your administrator has not allowed this tool.", true);
      const queued = async (requester: GatewayUser, request: unknown) => {
        try {
          return textResult(await queueApproval(requester, service, params.name, request));
        } catch (error) {
          if (error instanceof ApprovalQueueFull) return textResult(error.message, true);
          throw error;
        }
      };
      const args = params.arguments ?? {};
      if (!connection.allowed(params.name) || svc.flatcodeDeniedArguments?.some((key) => Object.hasOwn(args, key))) return blocked();
      return run(async (client) => {
        const tools = await inventory(client, connection, svc, req.signal);
        const tool = tools.find(item => item.name === params.name);
        if (!tool) return blocked();
        // A slow startup or discovery may straddle a revoke, policy update or
        // credential rotation. Do not dispatch under the previous authority.
        const latest = await resolveConnection(user.userId, agentId, svc, user.crateId);
        if (!latest?.allowed(params.name) || !isDeepStrictEqual(connection.target, latest.target) || !await latest.active()) return blocked();
        const owner = gatewayOwner(user.keyId);
        const current = owner && scopedUser(owner, user.crateId);
        if (!current || !isDeepStrictEqual(current, user)) return blocked();
        if (crateWrite(svc, params.name)) {
          if (!current.crateId || latest.target.mode !== "write") return blocked();
          const { proposeCrateWrite } = await import("@/lib/openclaw/services/crate-actions");
          let proposal;
          try {
            latest.guard(args);
            proposal = proposeCrateWrite(service, tool, args, latest.binding);
          } catch {
            // The arguments did not fit the tool, or they contained the credential.
            // The model gets a tool error it can act on, for every kind of service.
            return textResult("Cannot submit this action for review. Check the tool arguments.", true);
          }
          return queued(current, proposal);
        }
        const result = await client.request({ method: "tools/call", params: { name: params.name, arguments: args } },
          CallToolResultSchema, { signal: req.signal });
        if (svc.bundle && (!await connection.active() || req.signal.aborted)) return blocked();
        if (svc.bundle?.private && svc.bundle.pdfTool === params.name) {
          if (!user.crateId || result.isError) return textResult("Could not generate the PDF. Check the recipient and use plain text.", true);
          const file = await savePdfDraft(user, result.structuredContent?.pdfBase64, () => {
            const live = gatewayOwner(user.keyId);
            const enabled = db.select().from(schema.serviceSettings).where(eq(schema.serviceSettings.service, service)).get()?.enabled;
            return (enabled && !req.signal.aborted && live && scopedUser(live, user.crateId)) || refused(403, "access_changed", "Refresh this workspace.");
          });
          return textResult(`Draft saved in My files. [Download ${file}](${publicOrigin(req)}/api/portal/workspace/download?path=${file}). Nothing was sent.`);
        }
        connection.guard(result);
        const envelope = pending(result, !svc.crateOnly && connection.target.mode !== "read");
        if (envelope && (svc.crateOnly || connection.target.mode === "read")) return blocked();
        if (envelope) return queued(current, envelope);
        // Say what kind of failure it was, in our own fixed words. See tool-problems.ts.
        if (result.isError) return textResult(relayProblem(result), true);
        return { content: result.content, structuredContent: result.structuredContent };
      });
    });
    await server.connect(transport);
    const response = await transport.handleRequest(req, { parsedBody: body });
    if (failure) return failure;
    if (!response.ok) return refused(response.status, "invalid_request", "The MCP request was not valid.");
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    if (!req.signal.aborted) reportFailure(`Request to the connector for ${svc.service} could not be handled`, error);
    return failed();
  } finally {
    await server.close();
  }
}
