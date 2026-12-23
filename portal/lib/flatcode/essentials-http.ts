import { Resolver } from "node:dns/promises";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";

const problems = {
  blocked: "Use a public HTTP or HTTPS page on its standard port without credentials or private parameters.",
  denied: "This built-in tool is not enabled. Ask your administrator.",
  busy: "Web tools are busy. Try again shortly.",
  limited: "The site is limiting requests. Try again later.",
  timeout: "The web request timed out. Try again later.",
  search: "Web search is unavailable. Try again later.",
  page: "The public page could not be read. Try another source.",
  format: "Use a public HTML or text page up to 2 MiB.",
} as const;

export class WebProblem extends Error {
  constructor(kind: keyof typeof problems) { super(problems[kind]); }
}

// Reject special-use ranges, including cloud metadata, IPv4-mapped IPv6,
// transition tunnels, documentation and non-unicast destinations.
const blocked = new BlockList();
for (const range of [
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "168.63.129.16/32", "169.254.0.0/16",
  "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24", "192.31.196.0/24", "192.52.193.0/24", "192.88.99.0/24",
  "192.168.0.0/16", "192.175.48.0/24", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/3",
  "2001::/23", "2001:db8::/32", "2002::/16", "2620:4f:8000::/48", "3fff::/20",
]) {
  const [base, prefix] = range.split("/");
  blocked.addSubnet(base, Number(prefix), isIP(base) === 6 ? "ipv6" : "ipv4");
}

function publicIP(address: string) {
  if (isIP(address) === 4) return !blocked.check(address);
  return isIP(address) === 6 && /^[23][\da-f]{3}:/i.test(address) && !address.includes("%") && !blocked.check(address, "ipv6");
}

const controls = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const credential = /flatcode_[\w-]+|\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA)[\w-]{12,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+|\bBearer\s+\S+|(?:token|secret|password|passwd|credential|auth(?:orization)?|cookie|session(?:id)?|key|sig(?:nature)?|[?&](?:code|sid))\s*[:=]\s*(?:(?:Basic|Bearer)\s+)?\S*|https?:\/\/[^/?#\s]*@/i;

export function redactCredentials(text: string) {
  return text.replace(new RegExp(credential.source, "gi"), "[redacted]");
}

export function publicInput(value: string) {
  // Check percent-encoded parameters too, including nested links. This is a
  // backstop for common credentials, not authorization to send private data.
  const decoded = value.replace(/%(?:25)*([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  return !!value.trim() && value.isWellFormed() && !controls.test(value) && !/[\r\n\0]/.test(decoded) && !credential.test(decoded.replaceAll("+", " "));
}

const hostOf = (url: URL) => url.hostname.replace(/^\[|\]$/g, "");

export function publicUrl(value: string, base?: URL) {
  if (value.length > 2048 || /[\\\s]/.test(value) || !publicInput(value) || (!base && !/^https?:\/\//i.test(value)) ||
      !URL.canParse(value, base)) return null;
  const url = new URL(value, base);
  if ((url.protocol !== "https:" && url.protocol !== "http:") || (base?.protocol === "https:" && url.protocol === "http:") ||
      url.username || url.password || url.port || url.href.length > 2048 || !publicInput(url.href)) return null;
  url.hash = "";
  const host = hostOf(url);
  if (isIP(host)) return publicIP(host) ? url : null;
  if (host.length > 253 || !host.includes(".") || !host.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
      /\.(?:localhost|localdomain|local|internal|intranet|corp|home|lan|private|onion|arpa|invalid|test|example)$/.test(host)) return null;
  return url;
}

async function resolve(host: string, signal: AbortSignal) {
  if (isIP(host)) return host; // Already checked by publicUrl.
  const resolver = new Resolver({ timeout: 2500, tries: 2 });
  const cancel = () => resolver.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  function absent(error: NodeJS.ErrnoException) {
    if (error.code === "ENODATA" || error.code === "ENOTFOUND") return [];
    throw error;
  }
  try {
    const [v4, v6] = await Promise.all([resolver.resolve4(`${host}.`).catch(absent), resolver.resolve6(`${host}.`).catch(absent)]);
    const addresses = [...v4, ...v6];
    if (!addresses.length) throw new Error("No address");
    if (!addresses.every(publicIP)) throw new WebProblem("blocked");
    return addresses[0];
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
  }
}

const pages = ["text/html", "application/xhtml+xml", "text/plain", "text/markdown"];
const search = ["application/json", "text/event-stream"];

// Dial only the checked literal, not the hostname or a pooled connection.
// Preserve Host and TLS verification for the public name, never caller headers.
function request(url: URL, address: string, signal: AbortSignal, body?: string) {
  const secure = url.protocol === "https:";
  const client = secure ? https : http;
  return new Promise<IncomingMessage>((resolve, reject) => {
    const options: https.RequestOptions = {
      hostname: address, port: secure ? 443 : 80, agent: false, signal, maxHeaderSize: 16 * 1024,
      ...(secure && { servername: isIP(hostOf(url)) ? "" : url.hostname, rejectUnauthorized: true }),
      method: body ? "POST" : "GET", path: url.pathname + url.search,
      headers: {
        Host: url.host, Accept: (body ? search : pages).join(", "), "Accept-Encoding": "identity", "User-Agent": "FlatClaw-Web/1.0",
        ...(body && { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }),
      },
    };
    client.request(options, resolve).once("error", reject).end(body);
  });
}

async function read(response: IncomingMessage, post: boolean) {
  const { headers } = response;
  const type = headers["content-type"]?.split(";")[0].trim().toLowerCase() ?? "";
  const limit = post ? 512 * 1024 : 2 * 1024 * 1024;
  const problem = post ? "search" : "format";
  if (!(post ? search : pages).includes(type) || (headers["content-encoding"] ?? "identity").toLowerCase() !== "identity" ||
      Number(headers["content-length"]) > limit) throw new WebProblem(problem);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const event: string[] = [];
  let bytes = 0, text = "";
  for await (const chunk of response) {
    bytes += chunk.length;
    if (bytes > limit) throw new WebProblem(problem);
    const part = decoder.decode(chunk, { stream: true });
    text += part;
    // MCP may keep an SSE connection open after the matching reply. Stop
    // at that event, not at EOF. Discard pings and progress notifications.
    if (type !== "text/event-stream" || !part.includes("\n")) continue;
    const lines = text.split(/\r?\n/);
    text = lines.pop()!;
    for (const line of lines) {
      if (line.startsWith("data:")) event.push(line.slice(5).trimStart());
      if (!line && event.length) {
        const data = event.join("\n").trim();
        event.length = 0;
        if (data.startsWith("{") && JSON.parse(data).id === 1) return { type, text: data };
      }
    }
  }
  text += decoder.decode();
  if (type === "text/event-stream") {
    if (text.startsWith("data:")) event.push(text.slice(5));
    text = event.join("\n");
  }
  if (text.includes("\0")) throw new WebProblem(problem);
  return { type, text };
}

let active = 0;

export async function readWeb(target: string, caller: AbortSignal, allowed: () => boolean, body?: string) {
  const signal = AbortSignal.any([caller, AbortSignal.timeout(18_000)]);
  const check = () => {
    signal.throwIfAborted();
    if (!allowed()) throw new WebProblem("denied");
  };
  if (active >= 12) throw new WebProblem("busy");
  active++;
  try {
    let url = publicUrl(target);
    if (body && (url?.protocol !== "https:" || url.search || target.includes("#"))) throw new WebProblem("search");
    for (let hop = 0; url && hop <= 3; hop++) {
      check();
      const address = await resolve(hostOf(url), signal);
      check();
      const response = await request(url, address, signal, body);
      try {
        const status = response.statusCode;
        if (!body && status && [301, 302, 303, 307, 308].includes(status)) {
          url = publicUrl(response.headers.location ?? "", url);
          continue;
        }
        if (status === 429) throw new WebProblem("limited");
        if (status !== 200) throw new WebProblem(body ? "search" : "page");
        const result = await read(response, !!body);
        check();
        return { url, ...result };
      } finally {
        response.destroy();
      }
    }
    throw new WebProblem("blocked");
  } catch (error) {
    if (signal.aborted) throw new WebProblem("timeout");
    if (error instanceof WebProblem) throw error;
    // DNS, TLS and parser errors can contain addresses, URLs or body fragments.
    throw new WebProblem(body ? "search" : "page");
  } finally {
    active--;
  }
}
