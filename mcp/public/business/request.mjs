import { graphBase, graphId, id as identifier, slots } from "./operations.mjs";
import { problemError, problems, statusProblem } from "../problems.mjs";

const slotValue = new RegExp(identifier.pattern);
const graphValue = new RegExp(graphId.pattern);
// SharePoint site IDs are hostname,collectionId,webId. Worksheets and tables
// can return brace-wrapped GUIDs. Other providers keep their original grammar.
const graphResource = /^(?:[\w.-]+,[\da-f-]{36},[\da-f-]{36}|\{[\da-f-]{36}\})$/i;

function parameters(fields) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) params.set(key, String(value));
  }
  return params;
}

function compose(service, op, args, auth) {
  op.validate?.(args);
  const fields = { ...args };
  const path = op.path.replace(slots, (_, key) => {
    // Even a more permissive schema cannot insert a path or query delimiter.
    const value = args[key];
    const safe = service.base === graphBase ? graphValue.test(value) || graphResource.test(value) : slotValue.test(value);
    if (!Object.hasOwn(args, key) || !safe) throw problemError(problems.arguments);
    delete fields[key];
    return encodeURIComponent(args[key]);
  });
  const url = new URL(service.base + path);
  if (url.protocol !== "https:" || url.origin !== new URL(service.base).origin) throw new Error("Invalid provider origin");
  const query = op.query ? op.query(args) : op.method === "GET" ? fields : {};
  for (const [key, value] of parameters(query)) url.searchParams.set(key, value);
  const headers = new Headers(auth.headers);
  if (typeof op.headers === "function") {
    // A Planner update must match the exact version read by the user.
    const tag = op.headers(args)["If-Match"];
    if (service.base !== graphBase || !op.write || !/^(?:W\/)?"[!#-~]{1,1024}"$/.test(tag)) throw problemError(problems.arguments);
    headers.set("If-Match", tag);
  } else {
    for (const [key, value] of Object.entries(op.headers ?? {})) headers.set(key, value);
  }
  const payload = op.body ? op.body(args) : op.method !== "GET" && !op.query && Object.keys(fields).length ? fields : undefined;
  let body;
  if (payload !== undefined) {
    if (!headers.has("Content-Type")) headers.set("Content-Type", op.form ? "application/x-www-form-urlencoded" : "application/json");
    body = op.form ? parameters(payload).toString() : JSON.stringify(payload);
  }
  return { url, headers, method: op.method, body };
}

// Keep paging cursors (e.g. nextPageToken), never access tokens, temporary
// download links, credentials or environment settings from provider objects.
function redact(key, value) {
  if (key === "automation_email" || key === "serviceExceptionJson") return undefined;
  if (/^(?:next_?page_?token|page_token|prevPageToken|next_token|previous_token|nextSkipToken|continuationToken)$/i.test(key) && typeof value === "string") return value;
  if (/password|passwd|token|private[_-]?key|secret|api[_-]?key|authorization|download_?url|signed_?url/i.test(key)) return undefined;
  if (/^(?:(?:start|join|cancel|reschedule|edit|view|response|screenshot|origin|hosted_invoice)_url|invoice_pdf|env|environment|deploy_hook|default_hooks_data|session_id|response_content|response_options)$/i.test(key)) return undefined;
  if (typeof value === "string" && /^https?:\/\//i.test(value) &&
      (/[?&](?:[^&=]*signature|sig|token|key|access_token)=/i.test(value) || /(?:airtableusercontent\.com|canva\.com)\//i.test(value))) return undefined;
  return value;
}

function graphResult(key, value) {
  if (/^(?:@odata\.(?:nextLink|deltaLink)|contentBytes|contentUrl|joinWebUrl|joinUrl|onlineMeetingUrl|uploadUrl|hostedContents|attachments|messageHistory|eventDetail)$/i.test(key)) return undefined;
  // Teams returns HTML even for some plain posts (mentions and quoted replies).
  // Keep the visible text, not inline images, attachment cards or link targets.
  if (value?.contentType === "html" && typeof value.content === "string") {
    const content = value.content.replace(/<br\s*\/?>|<\/p>/gi, "\n").replace(/<[^>]*>/g, "")
      .replaceAll("&nbsp;", " ").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
    return { contentType: "text", content };
  }
  return redact(key, value);
}

// Never follow a pagination link or expose a provider-supplied destination.
function nextCursor(service, headers, url, properties) {
  if (service === "bugsnag" && (properties.offset || properties.page_token)) {
    const key = properties.offset ? "offset" : "page_token";
    const schema = properties[key];
    for (const link of (headers.get("link") ?? "").split(",")) {
      const match = /<([^>]+)>;\s*rel="?next\b/.exec(link);
      if (!match || !URL.canParse(match[1], url)) continue;
      const next = new URL(match[1], url);
      if (next.origin !== url.origin || next.pathname !== url.pathname) continue;
      const cursor = next.searchParams.get(key);
      if (schema.type === "integer") {
        if (/^\d+$/.test(cursor) && Number(cursor) <= schema.maximum) return Number(cursor);
      } else if (cursor && cursor.length <= schema.maxLength && new RegExp(schema.pattern).test(cursor)) return cursor;
    }
  }
  if (!properties.cursor) return;
  if (service === "flyio") return headers.get("fly-next-cursor");
  if (service === "sentry") {
    for (const link of (headers.get("link") ?? "").split(",")) {
      if (/;\s*rel="next"/.test(link) && /;\s*results="true"/.test(link)) {
        return /;\s*cursor="([0-9:]+)"/.exec(link)?.[1];
      }
    }
  }
}

// Both stdio bridges validate against the reviewed schema before calling.
export async function request(service, op, args, auth, fetcher, signal) {
  const { url, ...init } = compose(service, op, args, auth);
  const result = await fetcher(url, { ...init, redirect: "error", credentials: "omit",
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) });
  if (!result.ok) {
    await result.body?.cancel();
    throw problemError(statusProblem(result.status));
  }
  let size = 0;
  const chunks = [];
  if (result.body) for await (const chunk of result.body) {
    size += chunk.byteLength;
    if (size > 4 * 1024 * 1024) throw new Error("Response too large");
    chunks.push(chunk);
  }
  const data = size ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null;
  // GraphQL and some REST providers can reject a change with HTTP 200.
  if ((Array.isArray(data?.errors) ? data.errors.length : data?.errors) || data?.success === false || data?.error ||
      (service.id === "linear" && Object.values(data?.data ?? {}).some(item => item?.success === false))) {
    throw problemError(problems.rejected);
  }
  if (op.write) return result.status === 202 ? "Request accepted. Processing is not confirmed." : "Action completed.";
  if (!size && result.status !== 204) throw problemError(problems.empty);
  // Do not follow or relay Graph links. Return only the paging value allowed
  // by this operation. A subsequent request rebuilds the same fixed route.
  if (service.base === graphBase && data?.["@odata.nextLink"]) {
    const next = new URL(data["@odata.nextLink"]);
    delete data["@odata.nextLink"];
    if (next.origin === url.origin) {
      for (const [key, value] of next.searchParams) {
        if (key.toLowerCase() === "$skiptoken" && op.inputSchema.properties.skipToken) data.nextSkipToken = value;
        if (key.toLowerCase() === "$skip" && op.inputSchema.properties.skip && /^\d+$/.test(value)) data.nextSkip = Number(value);
      }
    }
  }
  const cursor = nextCursor(service.id, result.headers, url, op.inputSchema.properties);
  const text = JSON.stringify(cursor != null ? { nextCursor: cursor, data } : data, service.base === graphBase ? graphResult : redact);
  if (auth.secrets.some(s => text.includes(JSON.stringify(s).slice(1, -1)))) throw new Error("Credential in result");
  return text.length <= 100000 ? text : `${text.slice(0, 100000)}\n[Result truncated]`;
}
