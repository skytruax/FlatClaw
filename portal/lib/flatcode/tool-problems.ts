import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

// What a failed tool call may say to a model.
//
// A provider's own words can carry credentials, request bodies or text written
// to steer a model, so they never pass the Portal. One of these fixed sentences
// does, chosen from the HTTP status or from the kind of words the provider
// used. With it the model can correct its arguments, and the member learns
// whether to reconnect the service, wait, or ask for access.
//
// mcp/public/problems.mjs holds the same list and the same rules for the
// connector processes. tool-problems.test.ts compares the two files.

export const problems = Object.freeze({
  arguments: "The tool did not accept these arguments. Check them against the tool's input and try again.",
  credential: "The provider refused the saved credential or its permissions for this request. Check this service's connection in the Portal.",
  missing: "The provider could not find that item, or this account cannot see it.",
  limited: "The provider is limiting requests, or the plan's quota is used up. Try again later.",
  unavailable: "The provider is unavailable or did not answer in time. Try again later.",
  rejected: "The provider rejected the request.",
  empty: "The tool returned nothing that can be shown as text.",
  failed: "The connection could not complete this tool call.",
});

const sentences = new Set<string>(Object.values(problems));
const detailPrefix = `${problems.arguments} Details: `;
const notDetail = /[^\w .,:;'"/()[\]<>=|$^+*?-]+/g;

/** The arguments sentence, with what the schema check found. The check speaks
 * about the tool's public input and the names the caller sent, never a value. */
export function argumentsProblem(detail?: unknown): string {
  const clean = typeof detail === "string" ? detail.replace(notDetail, " ").replace(/\s+/g, " ").trim().slice(0, 300).trim() : "";
  return clean ? detailPrefix + clean : problems.arguments;
}

/** True for text that is exactly one of the sentences, with or without details. */
export function isProblem(text: unknown): text is string {
  if (typeof text !== "string") return false;
  if (sentences.has(text)) return true;
  if (!text.startsWith(detailPrefix)) return false;
  const detail = text.slice(detailPrefix.length);
  return detail.length > 0 && detail.length <= 300 && argumentsProblem(detail) === text;
}

/** The sentence for an HTTP status that a provider answered with. */
export function statusProblem(status: unknown): string {
  if (typeof status !== "number" || !Number.isInteger(status)) return problems.failed;
  if (status === 401 || status === 403 || status === 407) return problems.credential;
  if (status === 404 || status === 410) return problems.missing;
  if (status === 429 || status === 402) return problems.limited;
  if (status === 408 || status >= 500) return problems.unavailable;
  if (status === 400 || status === 422) return problems.arguments;
  return problems.rejected;
}

const kinds: Array<[RegExp, string]> = [
  // A rate limit often arrives with status 403, so it is looked for first.
  [/\b(?:429|402)\b|rate[ _-]?limit|too many requests|quota|out of credits|insufficient credits|payment required/i, problems.limited],
  [/\b(?:401|403|407)\b|unauthori[sz]ed|forbidden|permission|not authenticated|authentication|auth[a-z]*[ _-](?:failed|failure|error|required)|invalid[ _-]auth|not[ _-]authed|missing[ _-]scope|access[ _-]denied|token[ _-](?:revoked|expired)|(?:invalid|missing|expired|revoked|bad)[^.\n]{0,30}(?:api[ _-]?key|(?:access|auth|api|bearer|refresh|personal)[ _-]?token|credential|secret)|(?:api[ _-]?key|(?:access|auth|api|bearer|refresh|personal)[ _-]?token|credential)[^.\n]{0,30}(?:invalid|missing|expired|revoked)/i, problems.credential],
  [/\b(?:404|410)\b|not[ _]found|does not exist|doesn't exist|no such|not[ _]in[ _]channel|unknown (?:id|project|resource)/i, problems.missing],
  [/\b(?:408|5\d\d)\b|timed? ?out|unavailable|overloaded|ECONN\w+|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|socket hang up|fetch failed|network error|internal[ _]error/i, problems.unavailable],
  [/\b(?:400|422)\b|invalid|required|must be|validation|bad request|unprocessable|malformed|not supported|unsupported/i, problems.arguments],
];

/** The sentence for what a third party wrote about its own failure. Only the
 * kind of failure leaves this function. The text does not. */
export function textProblem(text: unknown): string {
  if (typeof text !== "string" || !text) return problems.rejected;
  const sample = text.slice(0, 4000);
  for (const [pattern, sentence] of kinds) if (pattern.test(sample)) return sentence;
  return problems.rejected;
}

const offline = /^(?:ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EPIPE|UND_ERR_[A-Z_]+)$/;

/** The sentence for an error thrown while calling a provider or a connector. It
 * reads the type, the code and the status of the error and of its cause, never a message. */
export function errorProblem(error: unknown): string {
  let current = error;
  try {
    for (let depth = 0; depth < 4 && current && typeof current === "object"; depth++) {
      const { name, code, status, statusCode, problem, cause } = current as Record<string, unknown>;
      if (typeof problem === "string" && isProblem(problem)) return problem;
      for (const http of [status, statusCode]) {
        if (typeof http === "number" && Number.isInteger(http) && http >= 400 && http <= 599) return statusProblem(http);
      }
      // -32001 is the MCP request timeout.
      if (name === "TimeoutError" || name === "AbortError" || code === -32001 ||
          (typeof code === "string" && offline.test(code))) return problems.unavailable;
      current = cause;
    }
  } catch {
    // A property of the thrown value could not be read. The general sentence stands.
    return problems.failed;
  }
  return problems.failed;
}

/** An error of ours that already knows its sentence. */
export function problemError(problem: string) {
  return Object.assign(new Error("Tool call failed"), { problem });
}

/** What a schema check of ours found: the path of each argument and the rule it
 * broke. The rule comes from the schema and the path from the caller's own names. */
export function schemaDetail(error: unknown): string | undefined {
  const issues = error && typeof error === "object" && (error as { name?: unknown }).name === "ZodError"
    ? (error as { issues?: unknown }).issues : undefined;
  if (!Array.isArray(issues)) return undefined;
  return issues.slice(0, 5).map((issue: { path?: unknown; message?: unknown }) => {
    const path = Array.isArray(issue.path) ? issue.path.join(".") : "";
    return `${path || "arguments"}: ${typeof issue.message === "string" ? issue.message : "not accepted"}`;
  }).join("; ");
}

/** What the Portal tells the model about a failed call. A connector's fixed
 * sentence passes as it is. Anything else is reduced to the kind of failure
 * that its words describe, or to the general sentence. */
export function relayProblem(result: Pick<CallToolResult, "content">): string {
  const text = result.content.flatMap(block => block.type === "text" ? [block.text] : []).join("\n");
  if (isProblem(text)) return text;
  const kind = textProblem(text);
  return kind === problems.rejected ? problems.failed : kind;
}
