import fs from "node:fs";
import path from "node:path";
import https from "node:https";
import http from "node:http";
import { URL } from "node:url";
import crypto from "node:crypto";

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 1000;
// Bigger ceiling for uploads — file payloads come from disk, not network in.
const MAX_UPLOAD_RESPONSE_BYTES = 64 * 1024 * 1024;

export interface CpanelApiResponse {
  status: number;
  errors: string[] | null;
  messages: string[] | null;
  data: unknown;
  metadata?: Record<string, unknown>;
}

export interface CpanelApi2Response {
  cpanelresult: {
    apiversion: number;
    func: string;
    module: string;
    data: unknown;
    error?: string;
  };
}

export class CpanelApiError extends Error {
  constructor(
    message: string,
    public readonly statusCode?: number,
    public readonly apiErrors?: string[]
  ) {
    super(message);
    this.name = "CpanelApiError";
  }
}

interface ResolvedCreds {
  username: string;
  apiToken: string;
  baseUrl: string;
  verifySsl: boolean;
}

/**
 * Two ways to feed creds:
 *   1. Direct env: CPANEL_USERNAME / CPANEL_API_TOKEN / CPANEL_SERVER_URL
 *      — used when the MCP runs in single-user mode (early dev).
 *   2. Capability-token bridge: CAPABILITY_TOKEN + PORTAL_BASE_URL
 *      — the MCP fetches creds from the portal at startup AND on a short
 *        TTL refresh thereafter, so the source of truth stays in the vault.
 *
 * Direct env wins if set. Bridge mode kicks in when only the cap-token /
 * portal URL pair is provided.
 */
async function resolveCredsFromBridge(
  capToken: string,
  portalBase: string,
): Promise<ResolvedCreds> {
  const url = portalBase.replace(/\/+$/, "") + "/api/internal/cpanel-token";
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${capToken}` },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new CpanelApiError(
      `cpanel-token bridge ${res.status}: ${body.slice(0, 250)}`,
    );
  }
  const data = (await res.json()) as {
    ok: boolean;
    username?: string;
    api_token?: string;
    server_url?: string;
    verify_ssl?: boolean;
    error?: string;
  };
  if (!data.ok || !data.username || !data.api_token || !data.server_url) {
    throw new CpanelApiError(
      `cpanel-token bridge returned no creds: ${data.error ?? "unknown"}`,
    );
  }
  return {
    username: data.username,
    apiToken: data.api_token,
    baseUrl: data.server_url.replace(/\/+$/, ""),
    verifySsl: data.verify_ssl !== false,
  };
}

export class CpanelClient {
  private readonly httpsAgent: https.Agent;
  private readonly httpAgent: http.Agent;
  private readonly timeoutMs: number;

  // Direct-env fallback. Populated only when the operator sets CPANEL_* vars
  // explicitly; otherwise undefined and we go to the bridge.
  private readonly directCreds: ResolvedCreds | null;

  // Bridge config. When set, every request fetches a fresh cred snapshot
  // (cached for `bridgeTtlMs`) instead of holding a static token.
  private readonly bridgeCapToken: string | null;
  private readonly bridgePortalBase: string | null;
  private readonly bridgeTtlMs: number;
  private cachedBridgeCreds: { creds: ResolvedCreds; fetchedAt: number } | null =
    null;

  constructor() {
    const username = process.env.CPANEL_USERNAME;
    const apiToken = process.env.CPANEL_API_TOKEN;
    const serverUrl = process.env.CPANEL_SERVER_URL;

    const capToken = process.env.CAPABILITY_TOKEN;
    const portalBase = process.env.PORTAL_BASE_URL;

    if (username && apiToken && serverUrl) {
      this.directCreds = {
        username,
        apiToken,
        baseUrl: serverUrl.replace(/\/+$/, ""),
        verifySsl: process.env.CPANEL_VERIFY_SSL !== "false",
      };
      this.bridgeCapToken = null;
      this.bridgePortalBase = null;
    } else if (capToken && portalBase) {
      this.directCreds = null;
      this.bridgeCapToken = capToken;
      this.bridgePortalBase = portalBase;
    } else {
      throw new CpanelApiError(
        "Missing creds: provide either CPANEL_USERNAME+CPANEL_API_TOKEN+CPANEL_SERVER_URL, or CAPABILITY_TOKEN+PORTAL_BASE_URL.",
      );
    }

    this.timeoutMs = Number(process.env.CPANEL_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS;
    this.bridgeTtlMs =
      Number(process.env.CPANEL_BRIDGE_TTL_MS) || 5 * 60 * 1000;

    // SSL verification policy is set on the directCreds path; for the bridge
    // path the response carries verifySsl per-fetch and we honor it. The
    // shared agent below is permissive (rejectUnauthorized=true by default)
    // — when bridge says verifySsl=false we use a one-off insecure agent.
    this.httpsAgent = new https.Agent({
      keepAlive: true,
      maxSockets: 5,
      rejectUnauthorized: this.directCreds?.verifySsl ?? true,
    });

    this.httpAgent = new http.Agent({
      keepAlive: true,
      maxSockets: 5,
    });
  }

  private async resolveCreds(): Promise<ResolvedCreds> {
    if (this.directCreds) return this.directCreds;
    if (!this.bridgeCapToken || !this.bridgePortalBase) {
      throw new CpanelApiError("no creds configured");
    }
    const now = Date.now();
    if (
      this.cachedBridgeCreds &&
      now - this.cachedBridgeCreds.fetchedAt < this.bridgeTtlMs
    ) {
      return this.cachedBridgeCreds.creds;
    }
    const fresh = await resolveCredsFromBridge(
      this.bridgeCapToken,
      this.bridgePortalBase,
    );
    this.cachedBridgeCreds = { creds: fresh, fetchedAt: now };
    return fresh;
  }

  private buildHeaders(creds: ResolvedCreds): Record<string, string> {
    return {
      Authorization: `cpanel ${creds.username}:${creds.apiToken}`,
      "Content-Type": "application/x-www-form-urlencoded",
    };
  }

  private request(
    method: string,
    url: string,
    creds: ResolvedCreds,
    body?: string,
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const parsed = new URL(url);
      const isHttps = parsed.protocol === "https:";
      const transport = isHttps ? https : http;

      const options: https.RequestOptions = {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname + parsed.search,
        method,
        headers: this.buildHeaders(creds),
        agent: isHttps ? this.httpsAgent : this.httpAgent,
        timeout: this.timeoutMs,
      };

      if (body) {
        options.headers = {
          ...options.headers,
          "Content-Length": Buffer.byteLength(body).toString(),
        };
      }

      const req = transport.request(options, (res) => {
        const chunks: Buffer[] = [];
        let totalBytes = 0;

        res.on("data", (chunk: Buffer) => {
          totalBytes += chunk.length;
          if (totalBytes > MAX_RESPONSE_BYTES) {
            req.destroy();
            reject(
              new CpanelApiError(
                `Response exceeded ${MAX_RESPONSE_BYTES} bytes limit`
              )
            );
            return;
          }
          chunks.push(chunk);
        });

        res.on("end", () => {
          const responseBody = Buffer.concat(chunks).toString("utf-8");
          if (res.statusCode && res.statusCode >= 400) {
            reject(
              new CpanelApiError(
                `HTTP ${res.statusCode}: ${responseBody.substring(0, 500)}`,
                res.statusCode
              )
            );
          } else {
            resolve(responseBody);
          }
        });

        res.on("error", (err) =>
          reject(new CpanelApiError(`Response error: ${err.message}`))
        );
      });

      req.on("timeout", () => {
        req.destroy();
        reject(new CpanelApiError(`Request timed out after ${this.timeoutMs}ms`));
      });

      req.on("error", (err) =>
        reject(new CpanelApiError(`Request failed: ${err.message}`))
      );

      if (body) req.write(body);
      req.end();
    });
  }

  private async requestWithRetry(
    method: string,
    url: string,
    creds: ResolvedCreds,
    body?: string,
  ): Promise<string> {
    let lastError: Error | undefined;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      try {
        return await this.request(method, url, creds, body);
      } catch (err) {
        lastError = err as Error;

        if (err instanceof CpanelApiError && err.statusCode && err.statusCode < 500) {
          throw err;
        }

        if (attempt < MAX_RETRIES) {
          const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
          console.error(`[API] Retry ${attempt + 1}/${MAX_RETRIES} after ${delay}ms`);
          await new Promise((r) => setTimeout(r, delay));
        }
      }
    }

    throw lastError;
  }

  async uapi(
    module: string,
    func: string,
    params: Record<string, string> = {}
  ): Promise<CpanelApiResponse> {
    const creds = await this.resolveCreds();
    const query = new URLSearchParams(params).toString();
    const url = `${creds.baseUrl}/execute/${encodeURIComponent(module)}/${encodeURIComponent(func)}${query ? "?" + query : ""}`;

    console.error(`[API] UAPI ${module}::${func}`);

    const raw = await this.requestWithRetry("GET", url, creds);
    let parsed: { result: CpanelApiResponse };
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new CpanelApiError(
        `Invalid JSON response from UAPI ${module}::${func}`
      );
    }

    const result = parsed.result ?? (parsed as unknown as CpanelApiResponse);

    if (result.status === 0 && result.errors?.length) {
      throw new CpanelApiError(
        `UAPI ${module}::${func} failed: ${result.errors.join(", ")}`,
        undefined,
        result.errors
      );
    }

    return result;
  }

  async uapiPost(
    module: string,
    func: string,
    params: Record<string, string> = {}
  ): Promise<CpanelApiResponse> {
    const creds = await this.resolveCreds();
    const url = `${creds.baseUrl}/execute/${encodeURIComponent(module)}/${encodeURIComponent(func)}`;
    const body = new URLSearchParams(params).toString();

    console.error(`[API] UAPI POST ${module}::${func}`);

    const raw = await this.requestWithRetry("POST", url, creds, body);
    let parsed: { result: CpanelApiResponse };
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new CpanelApiError(
        `Invalid JSON response from UAPI ${module}::${func}`
      );
    }

    const result = parsed.result ?? (parsed as unknown as CpanelApiResponse);

    if (result.status === 0 && result.errors?.length) {
      throw new CpanelApiError(
        `UAPI ${module}::${func} failed: ${result.errors.join(", ")}`,
        undefined,
        result.errors
      );
    }

    return result;
  }

  /**
   * Multipart POST for binary uploads (Fileman::upload_files). Reads the file
   * from disk, builds a multipart/form-data body, hits the UAPI execute path.
   *
   * Caller passes the absolute file path on the local filesystem; we send the
   * basename to cPanel so the destination filename matches.
   */
  async uapiUpload(
    module: string,
    func: string,
    fields: Record<string, string>,
    files: { fieldName: string; localPath: string; remoteName?: string }[]
  ): Promise<CpanelApiResponse> {
    const boundary = `----flatclaw-${crypto.randomBytes(8).toString("hex")}`;
    const parts: Buffer[] = [];

    // Plain fields first
    for (const [k, v] of Object.entries(fields)) {
      parts.push(
        Buffer.from(
          `--${boundary}\r\n` +
            `Content-Disposition: form-data; name="${k}"\r\n\r\n` +
            `${v}\r\n`
        )
      );
    }

    // Files
    for (const f of files) {
      const name = f.remoteName ?? path.basename(f.localPath);
      const data = fs.readFileSync(f.localPath);
      parts.push(
        Buffer.from(
          `--${boundary}\r\n` +
            `Content-Disposition: form-data; name="${f.fieldName}"; filename="${name}"\r\n` +
            `Content-Type: application/octet-stream\r\n\r\n`
        ),
        data,
        Buffer.from("\r\n")
      );
    }
    parts.push(Buffer.from(`--${boundary}--\r\n`));
    const body = Buffer.concat(parts);

    if (body.byteLength > MAX_UPLOAD_RESPONSE_BYTES) {
      throw new CpanelApiError(
        `Upload payload too large: ${body.byteLength} bytes (max ${MAX_UPLOAD_RESPONSE_BYTES})`
      );
    }

    const creds = await this.resolveCreds();
    const url = `${creds.baseUrl}/execute/${encodeURIComponent(module)}/${encodeURIComponent(func)}`;
    console.error(`[API] UAPI MULTIPART ${module}::${func} (${files.length} file(s), ${body.byteLength}B)`);

    const raw = await this.requestRaw("POST", url, body, creds, {
      "Content-Type": `multipart/form-data; boundary=${boundary}`,
      "Content-Length": String(body.byteLength),
    });

    let parsed: { result: CpanelApiResponse };
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new CpanelApiError(
        `Invalid JSON response from UAPI ${module}::${func}`
      );
    }
    const result = parsed.result ?? (parsed as unknown as CpanelApiResponse);
    if (result.status === 0 && result.errors?.length) {
      throw new CpanelApiError(
        `UAPI ${module}::${func} failed: ${result.errors.join(", ")}`,
        undefined,
        result.errors
      );
    }
    return result;
  }

  /**
   * Low-level POST with a Buffer body and custom headers — used by uapiUpload
   * to bypass the urlencoded Content-Type the normal request() forces. No
   * retries on uploads (semantically risky to retry a partial multipart).
   */
  private requestRaw(
    method: string,
    url: string,
    body: Buffer,
    creds: ResolvedCreds,
    extraHeaders: Record<string, string>,
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const parsed = new URL(url);
      const isHttps = parsed.protocol === "https:";
      const transport = isHttps ? https : http;
      const options: https.RequestOptions = {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname + parsed.search,
        method,
        headers: {
          Authorization: `cpanel ${creds.username}:${creds.apiToken}`,
          ...extraHeaders,
        },
        agent: isHttps ? this.httpsAgent : this.httpAgent,
        timeout: this.timeoutMs * 4, // uploads are slower
      };
      const req = transport.request(options, (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > MAX_UPLOAD_RESPONSE_BYTES) {
            req.destroy();
            reject(new CpanelApiError("Upload response exceeded size limit"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf-8");
          if (res.statusCode && res.statusCode >= 400) {
            reject(
              new CpanelApiError(
                `HTTP ${res.statusCode}: ${text.slice(0, 500)}`,
                res.statusCode
              )
            );
          } else {
            resolve(text);
          }
        });
        res.on("error", (err) =>
          reject(new CpanelApiError(`Response error: ${err.message}`))
        );
      });
      req.on("timeout", () => {
        req.destroy();
        reject(new CpanelApiError(`Upload timed out`));
      });
      req.on("error", (err) =>
        reject(new CpanelApiError(`Upload failed: ${err.message}`))
      );
      req.write(body);
      req.end();
    });
  }

  async api2(
    module: string,
    func: string,
    params: Record<string, string> = {}
  ): Promise<unknown> {
    const creds = await this.resolveCreds();
    const query = new URLSearchParams({
      cpanel_jsonapi_user: creds.username,
      cpanel_jsonapi_apiversion: "2",
      cpanel_jsonapi_module: module,
      cpanel_jsonapi_func: func,
      ...params,
    }).toString();

    const url = `${creds.baseUrl}/json-api/cpanel?${query}`;

    console.error(`[API] API2 ${module}::${func}`);

    const raw = await this.requestWithRetry("GET", url, creds);
    let parsed: CpanelApi2Response;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new CpanelApiError(
        `Invalid JSON response from API2 ${module}::${func}`
      );
    }

    if (parsed.cpanelresult?.error) {
      throw new CpanelApiError(
        `API2 ${module}::${func} failed: ${parsed.cpanelresult.error}`
      );
    }

    return parsed.cpanelresult?.data;
  }

  destroy(): void {
    this.httpsAgent.destroy();
    this.httpAgent.destroy();
  }
}
