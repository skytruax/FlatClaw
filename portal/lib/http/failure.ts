// A failure that reaches a client as one generic sentence still has to be
// visible to whoever runs the server. Messages and stacks of provider, parser
// and vault errors can carry credentials, request bodies or chat text, so only
// structural facts are recorded: the type of the error, a system or protocol
// code, an HTTP status, and the same for each cause behind it.

const typeName = /^[A-Za-z][\w.]{0,60}$/;
const systemCode = /^[A-Z][A-Z0-9_]{1,50}$/;

function facts(error: object): string {
  const { name, code, status, statusCode } = error as Record<string, unknown>;
  const parts = [typeof name === "string" && typeName.test(name) ? name : "Error"];
  if (typeof code === "string" && systemCode.test(code)) parts.push(code);
  else if (typeof code === "number" && Number.isInteger(code)) parts.push(`code ${code}`);
  const http = [status, statusCode].find(n => typeof n === "number" && Number.isInteger(n) && n >= 100 && n <= 599);
  if (http !== undefined) parts.push(`HTTP ${http}`);
  return parts.join(" ");
}

/** What failed, in terms that are safe to log: never a message, a stack or a thrown value. */
export function describeFailure(error: unknown): string {
  const chain: string[] = [];
  let current = error;
  try {
    for (let depth = 0; depth < 4 && current !== undefined && current !== null; depth++) {
      if (typeof current !== "object") {
        chain.push(`thrown ${typeof current}`);
        break;
      }
      chain.push(facts(current));
      current = (current as { cause?: unknown }).cause;
    }
  } catch {
    // A property of the thrown value could not be read. Say so, and keep what was read.
    chain.push("unreadable");
  }
  return chain.join(" <- ") || "no error value";
}

/** Record a failure for the operator. `what` is our own fixed wording, never caller data. */
export function reportFailure(what: string, error?: unknown) {
  console.warn(`[portal] ${what}${error === undefined ? "" : `: ${describeFailure(error)}`}`);
}
