import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { readServiceCredential } from "@/lib/credentials/service-vault";
import { readServiceOauthStatus } from "@/lib/credentials/oauth";
import { getValidServiceAccessToken } from "@/lib/credentials/oauth-token-bridge";
import { canvasCall, canvasStatus, canvasTools } from "./figma-canvas";
import { figmaTools } from "./figma-tools";
import { cratesFor, serviceModeFor } from "@/lib/flatcode/crates";
import { isServiceEnabled } from "../managed-mcp";
import { figma, fireflies, slack, type ReadService } from "./provider-api";

function read<T extends z.ZodRawShape>(
  name: string, description: string, shape: T,
  run: (secret: string, args: z.output<z.ZodObject<T>>) => Promise<unknown>,
) {
  const schema = z.strictObject(shape);
  const tool: Tool = {
    name, description, annotations: { readOnlyHint: true },
    inputSchema: z.toJSONSchema(schema, { target: "draft-7", io: "input" }) as Tool["inputSchema"],
  };
  return { tool, call: (secret: string, args: unknown) => run(secret, schema.parse(args)) };
}

const transcriptId = z.string().regex(/^[\w-]{1,100}$/);
const fileKey = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const channel = z.string().regex(/^[CGD][A-Z0-9]{5,20}$/);
const page = { limit: z.int().min(1).max(15).default(15), cursor: z.string().max(512).default("") };
const message = z.object({
  text: z.string().optional(), ts: z.string(), user: z.string().optional(),
  thread_ts: z.string().optional(), reply_count: z.number().optional(),
  channel: z.object({ id: z.string(), name: z.string().optional() }).optional(),
});
const metadata = z.object({ next_cursor: z.string().optional() }).optional();
const history = z.object({ messages: z.array(message), response_metadata: metadata });

// No general REST, GraphQL, arbitrary URL or file operations. Only these
// fixed queries and paths are available, regardless of the token's scopes.
export const crateTools = {
  fireflies: [
    read("list_transcripts", "List accessible meetings and their transcript IDs.", {
      limit: z.int().min(1).max(50).default(10), skip: z.int().min(0).max(10000).default(0),
      keyword: z.string().trim().min(1).max(255).optional(),
    }, (key, args) => fireflies(key, `query($limit:Int, $skip:Int, $keyword:String) {
      transcripts(limit:$limit, skip:$skip, keyword:$keyword) { id title date duration transcript_url }
    }`, args)),
    read("get_transcript", "Read a meeting transcript with speakers and timestamps.", { transcriptId },
      (key, { transcriptId }) => fireflies(key, `query($id:String!) {
        transcript(id:$id) { id title sentences { speaker_name start_time end_time text } }
      }`, { id: transcriptId })),
    read("get_summary", "Read a meeting summary and action items.", { transcriptId },
      (key, { transcriptId }) => fireflies(key, `query($id:String!) {
        transcript(id:$id) { id title summary { overview action_items keywords } }
      }`, { id: transcriptId })),
  ],
  figma: [
    read("get_file", "Read the top levels of a Figma file by key.", {
      fileKey, depth: z.int().min(1).max(3).default(1),
    }, async (token, { fileKey, depth }) => {
      const { name, document, lastModified } = await figma(token, `files/${fileKey}`, { depth: String(depth) });
      return { name, document, lastModified };
    }),
    read("get_nodes", "Read selected Figma nodes by ID (e.g. 1:2).", {
      fileKey, ids: z.array(z.string().regex(/^I?\d+:\d+(;\d+:\d+)*$/).max(200)).min(1).max(10),
      depth: z.int().min(1).max(5).default(2),
    }, async (token, { fileKey, ids, depth }) => {
      const { nodes } = await figma(token, `files/${fileKey}/nodes`, { ids: ids.join(","), depth: String(depth) });
      return { nodes };
    }),
    read("list_comments", "Read comments on a Figma file.", { fileKey }, async (token, { fileKey }) => {
      const { comments } = await figma(token, `files/${fileKey}/comments`);
      return { comments: z.array(z.object({
        id: z.string(), message: z.string(), parent_id: z.string().nullish(), created_at: z.string(),
        user: z.object({ handle: z.string() }), resolved_at: z.string().nullish(),
      })).parse(comments) };
    }),
  ],
  slack: [
    read("list_channels", "List accessible Slack channels.", page, async (token, { limit, cursor }) => {
      const result = await slack(token, "conversations.list", {
        types: "public_channel,private_channel", exclude_archived: "true", limit: String(limit), cursor,
      });
      return z.object({ channels: z.array(z.object({
        id: z.string(), name: z.string(), is_private: z.boolean(),
      })), response_metadata: metadata }).parse(result);
    }),
    read("read_channel", "Read messages by Slack channel ID.", { channel, ...page },
      async (token, { channel, limit, cursor }) => history.parse(await slack(token, "conversations.history", {
        channel, limit: String(limit), cursor,
      }))),
    read("read_thread", "Read a Slack thread by channel and parent message timestamp.", {
      channel, ts: z.string().regex(/^\d{1,15}\.\d{1,9}$/), ...page,
    }, async (token, { channel, ts, limit, cursor }) => history.parse(await slack(token, "conversations.replies", {
      channel, ts, limit: String(limit), cursor,
    }))),
    read("search_messages", "Search messages visible to the Slack user, including private conversations.", {
      query: z.string().trim().min(1).max(500), page: z.int().min(1).max(100).default(1),
    }, async (token, { query, page }) => {
      const { messages } = await slack(token, "search.messages", { query, page: String(page), count: "15" });
      return z.object({ total: z.number(), matches: z.array(message) }).parse(messages);
    }),
  ],
} satisfies Record<ReadService, unknown[]>;

function isReadService(service: string): service is ReadService {
  return Object.hasOwn(crateTools, service);
}

// Credential setup is per person. Only setup may use any assigned crate.
export async function requireReadAssignment(userId: string, service: ReadService) {
  if (!await isServiceEnabled(service) || !cratesFor(userId).some((c) => c.services.some((s) => s.id === service))) {
    throw new Error("Service not assigned");
  }
}

export async function figmaCredential(userId: string) {
  if ((await readServiceOauthStatus(userId, "figma")).connected) {
    const { accessToken } = await getValidServiceAccessToken(userId, "figma");
    return { token: accessToken, oauth: true };
  }
  const token = (await readServiceCredential(userId, "figma"))?.secret;
  if (!token) throw new Error("Disconnected");
  return { token, oauth: false };
}

// Writes are advertised for authorized clients, but never run on this transport.
// Only the Portal's durable approval claim can dispatch them.
export async function crateTransport(userId: string, service: string, crateId: string, updatedAt?: number | null): Promise<Transport> {
  if (service !== "figma_canvas" && !isReadService(service)) throw new Error("Unsupported service");
  const assigned = async () => {
    if (!await isServiceEnabled(service)) return null;
    if (service === "figma_canvas") {
      const session = canvasStatus(userId, crateId);
      if (!session.connected || session.updatedAt !== updatedAt) return null;
    }
    return serviceModeFor(userId, crateId, service);
  };
  const legacy = service === "figma_canvas" ? [] : crateTools[service];
  const operations = service === "figma_canvas" ? canvasTools : service === "figma" ? figmaTools : [];
  const server = new Server({ name: service, version: "1" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const mode = await assigned();
    if (!mode) return { tools: [] };
    const oauth = service === "figma" && (await readServiceOauthStatus(userId, service)).connected;
    return { tools: [
      ...(!oauth ? legacy.map(t => t.tool) : []),
      ...operations.filter(t => !t.write || mode === "write").map(t => t.tool),
    ] };
  });
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    try {
      if (!await assigned()) throw new Error("Unavailable");
      const args = params.arguments ?? {};
      let result: unknown;
      if (service === "figma_canvas") {
        if (!updatedAt || !canvasTools.some(t => !t.write && t.tool.name === params.name)) throw new Error("Read required");
        result = await canvasCall(userId, crateId, params.name, args, updatedAt);
      } else {
        const adapter = legacy.find(t => t.tool.name === params.name);
        const rest = service === "figma" && figmaTools.find(t => !t.write && t.tool.name === params.name);
        if (rest) {
          const { token, oauth } = await figmaCredential(userId);
          if (!await assigned()) throw new Error("Disconnected");
          result = await rest.call(token, args, oauth);
        } else {
          if (!adapter) throw new Error("Unknown tool");
          const credential = await readServiceCredential(userId, service);
          if (!credential?.secret || !await assigned()) throw new Error("Disconnected");
          result = await adapter.call(credential.secret, args);
        }
      }
      if (!await assigned()) throw new Error("Disconnected");
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    } catch {
      // Do not let the SDK serialize a fetch, vault, or provider exception.
      return { isError: true, content: [{ type: "text", text: "Unable to complete this read." }] };
    }
  });
  const [client, upstream] = InMemoryTransport.createLinkedPair();
  await server.connect(upstream);
  return client;
}
