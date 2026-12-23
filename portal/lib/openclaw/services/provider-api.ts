import { z } from "zod";
import { problemError, textProblem } from "@/lib/flatcode/tool-problems";

export type ReadService = "fireflies" | "figma" | "slack";

// Bound the decoded response, not just Content-Length (which may be absent
// or describe compressed bytes). Never forward provider errors or headers.
export async function providerJson(url: URL, init: RequestInit, secret: string) {
  const response = await fetch(url, {
    ...init, redirect: "error", credentials: "omit", cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    // The status is a number the provider chose. Its body and headers stay here.
    throw Object.assign(new Error("Provider request rejected"), { status: response.status });
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 4 * 1024 * 1024) {
      await reader.cancel();
      throw new Error("Provider response too large");
    }
    chunks.push(value);
  }
  const data = z.record(z.string(), z.unknown()).parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  if (JSON.stringify(data).includes(JSON.stringify(secret).slice(1, -1))) {
    throw new Error("Unsafe provider response");
  }
  return data;
}

export async function fireflies(key: string, query: string, variables: object = {}) {
  const result = await providerJson(new URL("https://api.fireflies.ai/graphql"), {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  }, key);
  // The error codes choose the sentence the model gets. The messages stay here.
  if (result.errors) throw problemError(textProblem(JSON.stringify(result.errors).slice(0, 2000)));
  return z.record(z.string(), z.unknown()).parse(result.data);
}

export function figma(token: string, path: string, params: Record<string, string> = {}) {
  const url = new URL(`https://api.figma.com/v1/${path}`);
  url.search = new URLSearchParams(params).toString();
  return providerJson(url, { headers: { "X-Figma-Token": token } }, token);
}

type SlackMethod = "auth.test" | "conversations.list" | "conversations.history" | "conversations.replies" | "search.messages";

export async function slack(token: string, method: SlackMethod, params: Record<string, string> = {}) {
  const result = await providerJson(new URL(`https://slack.com/api/${method}`), {
    method: "POST", headers: { Authorization: `Bearer ${token}` }, body: new URLSearchParams(params),
  }, token);
  // Slack answers 200 with a short code such as invalid_auth, ratelimited or channel_not_found.
  if (result.ok !== true) throw problemError(textProblem(typeof result.error === "string" ? result.error : ""));
  return result;
}

export async function verifyCredential(service: ReadService, raw: unknown) {
  const secret = z.string().trim().regex(/^[\x21-\x7e]{8,4096}$/).parse(raw);
  const id = z.string().min(1).max(160);
  switch (service) {
    case "fireflies": {
      const { user } = await fireflies(secret, "query { user { user_id } }");
      return { secret, identity: z.object({ user_id: id }).parse(user).user_id };
    }
    case "figma": {
      const user = await figma(secret, "me");
      return { secret, identity: id.parse(user.id) };
    }
    case "slack": {
      // Bot/app tokens represent a shared actor, not the member authorizing.
      if (!secret.startsWith("xoxp-")) throw new Error("Expected a Slack user token");
      const user = await slack(secret, "auth.test");
      if (user.bot_id) throw new Error("Expected a Slack user");
      return { secret, identity: `${id.parse(user.user_id)} @ ${id.parse(user.team_id)}` };
    }
  }
}
