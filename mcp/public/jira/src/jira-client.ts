import { z } from "zod";

const bridge = z.object({
  ok: z.literal(true), email: z.string().min(1), api_token: z.string().min(1),
  workspace_url: z.string().regex(/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.atlassian\.net\/?$/i),
});
const postQueries = new Set([
  "/rest/api/3/search/jql", "/rest/api/3/search/approximate-count", "/rest/api/3/changelog/bulkfetch",
]);
type Query = Record<string, string | number | boolean | string[] | undefined>;

export class JiraApiError extends Error {}

async function bytes(res: Response, limit: number): Promise<Buffer> {
  if (!res.ok || !res.body || Number(res.headers.get("content-length")) > limit) {
    await res.body?.cancel();
    throw new JiraApiError(res.ok ? "Response too large or empty" : `Atlassian request rejected (${res.status})`);
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks, size);
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new JiraApiError("Response too large; narrow the request");
    }
    chunks.push(value);
  }
}

// Each invocation gets one workspace snapshot. There is no shared mutable
// compose state, no write transport and no reuse after credential rotation.
export class JiraApiClient {
  private remaining = 8 * 1024 * 1024;
  private readonly signal = AbortSignal.timeout(25_000);
  private credentials?: ReturnType<JiraApiClient["load"]>;

  constructor(private readonly portalBase: string, private readonly capabilityToken: string) {}

  private async load() {
    const response = await fetch(this.portalBase.replace(/\/+$/, "") + "/api/internal/jira-token", {
      headers: { Authorization: `Bearer ${this.capabilityToken}` }, redirect: "error", signal: this.signal,
    });
    const creds = bridge.parse(JSON.parse((await bytes(response, 32_768)).toString()));
    const basic = Buffer.from(`${creds.email}:${creds.api_token}`).toString("base64");
    return { origin: new URL(creds.workspace_url).origin, basic, token: creds.api_token };
  }

  async workspace() {
    return (await (this.credentials ??= this.load())).origin;
  }

  private async read(path: string, query: Query, json?: object, binaryLimit?: number) {
    if (!/^\/(?:rest\/(?:api\/3|agile\/1\.0)|wiki\/(?:api\/v2|rest\/api))(?:\/[A-Za-z0-9_~-]+)+$/.test(path) ||
        (json !== undefined && !postQueries.has(path))) throw new JiraApiError("Unsupported Atlassian request");
    const { origin, basic, token } = await (this.credentials ??= this.load());
    const url = new URL(path, origin);
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined) continue;
      for (const v of Array.isArray(value) ? value : [value]) url.searchParams.append(key, String(v));
    }
    const response = await fetch(url.toString(), {
      method: json === undefined ? "GET" : "POST", redirect: "error", signal: this.signal,
      headers: { Authorization: `Basic ${basic}`, Accept: binaryLimit ? "*/*" : "application/json",
        ...(json && { "Content-Type": "application/json" }) },
      body: json === undefined ? undefined : JSON.stringify(json),
    });
    const data = await bytes(response, Math.min(this.remaining, binaryLimit ?? 4 * 1024 * 1024));
    this.remaining -= data.length;
    if (this.remaining < 0 || [basic, token, this.capabilityToken].some(s => data.includes(s))) {
      throw new JiraApiError("Unsafe provider response");
    }
    return data;
  }

  async get<T = unknown>(path: string, query: Query = {}): Promise<T> {
    return JSON.parse((await this.read(path, query)).toString());
  }

  async query<T>(path: string, body: object): Promise<T> {
    return JSON.parse((await this.read(path, {}, body)).toString());
  }

  attachment(path: string, limit: number) {
    return this.read(path, { redirect: false }, undefined, limit);
  }
}
