import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { dirname, isAbsolute } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { FetchLike, Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { gatewayChildEnv } from "@/lib/gateways/env";
import { reportFailure } from "@/lib/http/failure";
import type { GatewayRecord } from "@/lib/gateways/registry";
import type { ManagedMcpEntry } from "@/lib/openclaw/managed-mcp";

type Account = Pick<GatewayRecord, "stateDir" | "uid" | "gid">;

export function asUser(account: Account | null) {
  if (account) {
    const { uid, gid } = account;
    if (uid !== null && gid !== null && Number.isInteger(uid) && uid > 0 && Number.isInteger(gid) && gid > 0) {
      return { uid, gid };
    }
    // Never fall back to root for a per-user gateway with a missing account.
    if (uid !== null || gid !== null || !process.geteuid?.()) throw new Error("Invalid gateway account");
  }
  // The shared control image runs as root and has no per-user accounts.
  return process.geteuid?.() ? {} : { uid: 65534, gid: 65534 };
}

function transportFor(entry: ManagedMcpEntry, account: Account | null): Transport {
  if ("url" in entry) {
    const url = new URL(entry.url);
    const local = url.protocol === "http:" && ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
    if ((!local && url.protocol !== "https:") || url.username || url.password || url.hash) {
      throw new Error("Invalid managed endpoint");
    }
    // Legacy SSE negotiates a POST path; it may not change the origin. The
    // Streamable HTTP endpoint is fixed. Neither transport may follow redirects.
    const pinned: FetchLike = (input, init) => {
      const to = new URL(input);
      if (to.origin !== url.origin || (entry.transport !== "sse" && to.href !== url.href)) {
        throw new Error("Unexpected managed endpoint");
      }
      return fetch(to, { ...init, redirect: "error", cache: "no-store", credentials: "omit" });
    };
    const options = { requestInit: { headers: entry.headers }, fetch: pinned };
    return entry.transport === "sse"
      ? new SSEClientTransport(url, options)
      : new StreamableHTTPClientTransport(url, options);
  }

  // The SDK's StdioClientTransport cannot set uid/gid and inherits some
  // environment variables. Spawn ourselves and use the SDK's stream codec.
  const [file] = entry.args;
  if (!isAbsolute(file)) throw new Error("Expected an absolute managed entrypoint");
  const env = gatewayChildEnv({ PATH: "/usr/local/bin:/usr/bin:/bin", LANG: "C.UTF-8", HOME: "/" }, account);
  const child = spawn(process.execPath, [file], {
    ...asUser(account), cwd: dirname(file), env: { ...env, ...entry.env }, stdio: ["pipe", "pipe", "ignore"],
    // A connector may start a provider process of its own. Both are in this
    // new process group, so that closing the connection stops them together.
    detached: true,
  });
  const transport = new StdioServerTransport(child.stdout, child.stdin);
  let closed = false;
  transport.onclose = () => {
    closed = true;
    // Stop the group even when the connector itself has exited. A provider
    // process that stays behind keeps the member's credential in its memory.
    if (child.pid === undefined) return;
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") reportFailure("Connector processes could not be stopped", error);
    }
  };
  const close = () => { if (!closed) void transport.close(); };
  child.once("close", close);
  child.on("error", close);
  child.stdin.on("error", close);
  transport.onerror = close;
  return transport;
}

type Slot = { client: Client; revision: string; idle?: NodeJS.Timeout };
const poolKey = Symbol.for("flatclaw.flatcode.managed-mcp");
const globalPool = globalThis as typeof globalThis & { [poolKey]?: Map<string, Slot> };
const pool = globalPool[poolKey] ??= new Map<string, Slot>();
const MAX_CLIENTS = 32;
const MAX_WAITING = 128 - MAX_CLIENTS; // One full assignment, including private connectors.
const IDLE_MS = 10 * 60_000;
const discoveryQueue = new Set<() => void>();

// A cold client may list the entire catalog concurrently. Wait for an idle
// slot only during discovery, never queue (or replay) a tool invocation.
function waitForSlot(signal: AbortSignal, remaining: number) {
  if (remaining <= 0 || signal.aborted || discoveryQueue.size >= MAX_WAITING) throw new ConnectionBusy();
  return new Promise<void>((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      discoveryQueue.delete(finish);
      resolve();
    };
    const cancel = () => { reject(new ConnectionBusy()); finish(); };
    const timer = setTimeout(cancel, remaining);
    signal.addEventListener("abort", cancel, { once: true });
    discoveryQueue.add(finish);
  });
}

export class ConnectionBusy extends Error {}

export function disconnect(userId: string, service: string) {
  const slot = pool.get(JSON.stringify([userId, service]));
  if (slot) void slot.client.close();
}

/** One in-flight operation per connector. Google and Jira's approval capture
 * state belongs to the process, so overlapping calls could bypass sign-off. */
export async function withConnection<T>(
  target: {
    userId: string; service: string; account: Account | null; entry: ManagedMcpEntry | null;
    crateId?: string | null; mode: "read" | "write" | null; updatedAt?: number | null;
  },
  run: (client: Client) => Promise<T>,
  discovery?: AbortSignal,
): Promise<T> {
  const key = JSON.stringify([target.userId, target.service]);
  const revision = createHash("sha256").update(JSON.stringify(target)).digest("hex");
  if (discovery) {
    const deadline = Date.now() + 5000;
    while (!pool.has(key) && pool.size >= MAX_CLIENTS && !Array.from(pool.values()).some(s => s.idle)) {
      await waitForSlot(discovery, deadline - Date.now());
    }
    discovery.throwIfAborted();
  }
  let previous = pool.get(key);
  if (previous && !previous.idle) throw new ConnectionBusy();
  if (previous && previous.revision !== revision) {
    void previous.client.close();
    previous = undefined;
  }
  if (!previous && pool.size >= MAX_CLIENTS) {
    const idle = Array.from(pool.entries()).find(([, slot]) => slot.idle);
    if (!idle) throw new ConnectionBusy();
    pool.delete(idle[0]);
    clearTimeout(idle[1].idle);
    void idle[1].client.close();
  }
  const slot: Slot = previous ?? { client: new Client({ name: "flatclaw", version: "1" }), revision };
  const { client } = slot;
  clearTimeout(slot.idle);
  slot.idle = undefined;
  try {
    if (!previous) {
      pool.set(key, slot);
      client.onclose = () => {
        clearTimeout(slot.idle);
        if (pool.get(key) === slot) {
          pool.delete(key);
          discoveryQueue.values().next().value?.();
        }
      };
      // SSE startup and the initialized notification are outside the SDK's
      // request timeout. Bound the whole handshake, including those steps.
      let timeout: NodeJS.Timeout | undefined;
      try {
        let transport: Transport;
        if (target.entry) transport = transportFor(target.entry, target.account);
        else {
          if (!target.crateId && target.mode !== "read") throw new Error("Workspace selection required");
          const { crateTransport } = await import("@/lib/openclaw/services/crate-adapters");
          transport = await crateTransport(target.userId, target.service, target.crateId ?? "personal");
        }
        await Promise.race([
          client.connect(transport),
          new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error("MCP startup timeout")), 15_000); }),
        ]);
      } finally {
        clearTimeout(timeout);
      }
    }
    return await run(client);
  } catch (error) {
    if (pool.get(key) === slot) pool.delete(key);
    await client.close();
    throw error;
  } finally {
    if (pool.get(key) === slot) slot.idle = setTimeout(() => void client.close(), IDLE_MS).unref();
    discoveryQueue.values().next().value?.();
  }
}
