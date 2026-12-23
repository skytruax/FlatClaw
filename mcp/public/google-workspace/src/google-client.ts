/**
 * Per-invocation credential bridge and approval-gated Google REST operations.
 *
 * Each call goes straight to the relevant Google REST API
 * (gmail.googleapis.com, www.googleapis.com/drive/v3, etc) using a
 * fresh access token from the FlatClaw portal's cap-token bridge at
 * `${PORTAL_BASE_URL}/api/internal/oauth/google/token`.
 *
 * Share one token promise within a tool invocation only. The next call
 * must recheck the bridge even if a previous token is unexpired.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { ComposedMutation, pendingApprovalResult, type ComposedRest } from "./approval.js";

const allowedApi = /^https:\/\/(?:(?:docs|forms|slides|people|chat)\.googleapis\.com\/v1\/|gmail\.googleapis\.com\/gmail\/v1\/users\/me\/|tasks\.googleapis\.com\/tasks\/v1\/|sheets\.googleapis\.com\/v4\/spreadsheets|www\.googleapis\.com\/(?:calendar|(?:upload\/)?drive)\/v3\/)/;

export async function boundedBytes(response: Response, max = 8 * 1024 * 1024) {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) return Buffer.concat(chunks);
    bytes += value.length;
    if (bytes > max) {
      await reader.cancel();
      throw new GoogleApiError("Response too large; use a smaller page, range or file");
    }
    chunks.push(value);
  }
}

interface BridgeResponse {
  ok?: boolean;
  access_token?: string;
  expires_at?: string | null;
  identity?: string | null;
  scope?: string | null;
  error?: string;
}

interface CachedToken {
  accessToken: string;
  identity: string | null;
  scope: string | null;
}

export class GoogleApiError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly response?: unknown,
  ) {
    super(message);
    this.name = "GoogleApiError";
  }
}

export interface FetchOpts {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  /**
   * Query params. Array values become repeated params (e.g. Google's
   * `metadataHeaders` wants `?metadataHeaders=Subject&metadataHeaders=From`,
   * not a comma-separated string).
   */
  query?: Record<
    string,
    string | number | boolean | string[] | undefined
  >;
  /** JSON body — auto-stringified, content-type set to application/json. */
  json?: unknown;
  upload?: ComposedRest["upload"];
  /** Raw body (Buffer or string) — caller sets content-type via `headers`. */
  body?: BodyInit;
  /** Additional / overriding headers. */
  headers?: Record<string, string>;
  /** Set if the response body is binary (returns Buffer instead of JSON-parsing). */
  binary?: boolean;
}

interface Invocation {
  tool: string;
  token?: Promise<CachedToken>;
  composed?: ComposedRest;
}

export class GoogleApiClient {
  private invocation = new AsyncLocalStorage<Invocation>();

  constructor(
    private readonly portalBase: string,
    private readonly capabilityToken: string,
  ) {}

  invoke(tool: string, args: unknown, run: () => Promise<unknown>) {
    const ctx: Invocation = { tool };
    return this.invocation.run(ctx, async () => {
      const result = await run();
      if (ctx.composed) return pendingApprovalResult({ tool, args, composed: ctx.composed });
      // A document, message or sheet that someone shared with the member is
      // provider text. If it carries the approval marker it could be read as a
      // request that this connector composed, so it is not passed on.
      const blocks = (result as { content?: unknown } | null)?.content;
      if (Array.isArray(blocks) && blocks.some(block => block?.type === "text" && typeof block.text === "string" &&
          block.text.includes("PENDING_HUMAN_APPROVAL"))) {
        return { isError: true, content: [{ type: "text", text: "This content cannot be shown because it contains a reserved approval marker." }] };
      }
      return result;
    });
  }

  async identity() {
    return (await this.getToken()).identity;
  }

  async workspaceGrant() {
    const { accessToken, identity, scope } = await this.getToken();
    if (!identity || !scope) throw new GoogleApiError("Reconnect Google Workspace in the Portal.");
    return { accessToken, identity, scope };
  }

  private getToken() {
    const ctx = this.invocation.getStore();
    return ctx ? ctx.token ??= this.fetchToken() : this.fetchToken();
  }

  private async fetchToken(): Promise<CachedToken> {
    const url =
      this.portalBase.replace(/\/+$/, "") + "/api/internal/oauth/google/token";
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${this.capabilityToken}` },
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => ({}))) as BridgeResponse;
    if (!res.ok || !body.ok || !body.access_token) {
      throw new GoogleApiError(
        "Google authorization unavailable; reconnect in Portal", res.status,
      );
    }
    return {
      accessToken: body.access_token,
      identity: body.identity ?? null,
      scope: body.scope ?? null,
    };
  }

  /** Make an authenticated request to a Google API. URL must be absolute. */
  async request<T = unknown>(url: string, opts: FetchOpts = {}): Promise<T> {
    const u = new URL(url);
    if (!allowedApi.test(u.href) || u.href !== url || u.search || u.hash || /%(?:2f|5c|25|00|0a|0d)/i.test(u.pathname)) {
      throw new GoogleApiError("Invalid Google resource path");
    }
    if (opts.query) {
      for (const [k, v] of Object.entries(opts.query)) {
        if (v === undefined) continue;
        if (Array.isArray(v)) {
          for (const item of v) u.searchParams.append(k, item);
        } else {
          u.searchParams.set(k, String(v));
        }
      }
    }
    const method = opts.method ?? "GET";
    const tok = await this.getToken();
    const ctx = this.invocation.getStore();
    const query = method === "POST" && url === "https://www.googleapis.com/calendar/v3/freeBusy";
    const legacyUpload = ctx?.tool === "drive_upload" && process.env.GOOGLE_MCP_MANAGED === "false";
    if (method !== "GET" && !query && !legacyUpload) {
      if (!ctx || ctx.composed || opts.body) throw new GoogleApiError("Cannot compose this operation");
      ctx.composed = { method, url: u.toString(), json: opts.json, upload: opts.upload, account: tok.identity ?? undefined };
      throw new ComposedMutation(ctx.composed);
    }
    const headers = new Headers(opts.headers ?? {});
    headers.set("Authorization", `Bearer ${tok.accessToken}`);
    let body: BodyInit | undefined;
    if (opts.json !== undefined) {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify(opts.json);
    } else if (opts.body !== undefined) {
      body = opts.body;
    }
    const res = await fetch(u.toString(), {
      method,
      headers,
      body,
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(25_000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new GoogleApiError("Google rejected the request; check resource, permissions and consent", res.status);
    }
    const bytes = await boundedBytes(res);
    if (opts.binary) return bytes as unknown as T;
    const text = bytes.toString("utf8");
    if (!text) return undefined as unknown as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      return text as unknown as T;
    }
  }
}
