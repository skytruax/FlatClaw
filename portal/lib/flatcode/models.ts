import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { SYNTHETIC_URL } from "@/lib/settings/inference-config";
import { levelsFor, reasoningFor } from "./reasoning";
import { gatewayOwner, refused, scopedUser, type GatewayUser } from "./access";
import { modelRoutes, modelSelection } from "./model-policy";
import { completionResponse, readJson } from "./completion";
import { takePlace } from "./places";
import { recordUsage, reserveBudget, type Counts } from "./usage";

export async function listModels(user: GatewayUser) {
  const { routes, problem } = await modelRoutes(user, user.access.modelIds);
  if (problem) return refused(503, "inference_unavailable", problem);
  const data = modelSelection(user.access, routes).routes.map(({ model: { id } }) => ({ id, object: "model", created: 0, owned_by: "flatclaw" }));
  return Response.json({ object: "list", data }, { headers: { "Cache-Control": "no-store" } });
}

// Only inline images: a client cannot ask the inference server to open a
// file or fetch a URL. z.object also strips provider-specific switches.
const part = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({ type: z.literal("image_url"), image_url: z.object({
    url: z.string().regex(/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/i),
    detail: z.enum(["auto", "low", "high"]).optional(),
  }) }),
]);
const chat = z.object({
  messages: z.array(z.object({
    role: z.enum(["system", "developer", "user", "assistant", "tool", "function"]),
    content: z.union([z.string(), z.array(part)]).nullish(), name: z.string().optional(),
    tool_call_id: z.string().optional(), tool_calls: z.array(z.unknown()).nullish(), function_call: z.unknown().optional(),
    reasoning_content: z.string().nullish(), reasoning: z.string().nullish(),
  })).min(1),
  tools: z.array(z.unknown()).optional(), tool_choice: z.unknown().optional(), parallel_tool_calls: z.boolean().optional(),
  temperature: z.number().optional(), top_p: z.number().optional(), stop: z.union([z.string(), z.array(z.string())]).nullish(),
  seed: z.int().optional(), response_format: z.unknown().optional(), reasoning_effort: z.string().optional(),
  stream: z.boolean().default(false), max_tokens: z.int().positive().nullish(), max_completion_tokens: z.int().positive().nullish(),
});

function rateLimit(code: "limit_reached" | "busy", retryAfter = 2) {
  const message = code === "busy" ? "The model is busy. Please try again." : "This request exceeds your weekly token limit.";
  const response = refused(429, code, message);
  response.headers.set("Retry-After", String(retryAfter));
  return response;
}

type SessionRoutes = Awaited<ReturnType<typeof modelRoutes>>["routes"];

export async function chatCompletion(req: Request, user: GatewayUser, browserRoutes?: SessionRoutes): Promise<Response> {
  let raw: unknown;
  try {
    raw = await readJson(req);
  } catch (error) {
    return error instanceof RangeError ? refused(413, "request_too_large", "The request exceeds 8 MiB.")
      : refused(400, "invalid_request", "Send a JSON chat request.");
  }
  if (!raw || typeof raw !== "object" || !("model" in raw) || typeof raw.model !== "string") {
    return refused(400, "invalid_request", "Choose a model from your list.");
  }
  const { userId, keyId, access } = user;
  const assigned = access.modelIds.includes(raw.model);
  // Never write an arbitrary client-supplied string as a model ID.
  const account = { day: new Date(Date.now()).toISOString().slice(0, 10), userId, keyId, modelId: assigned ? raw.model : "_unlisted" };
  function deny(response: Response) {
    recordUsage(account, true);
    return response;
  }
  if (!assigned) return deny(refused(403, "model_not_allowed", "That model is not on your list. Ask your administrator."));
  const { routes, denied } = await modelRoutes(user, [raw.model]);
  if (denied.has(raw.model)) return deny(refused(403, "model_not_allowed", "OpenClaw does not allow this model for your agent."));
  const settings = routes[0];
  if (!settings) return deny(refused(502, "upstream_error", "Your OpenClaw model is unavailable. Ask your administrator."));
  if (browserRoutes && !browserRoutes.some(route => isDeepStrictEqual(route, settings))) {
    return deny(refused(409, "access_changed", "The model assignment changed. Refresh this workspace."));
  }
  const { model } = settings;
  const parsed = chat.safeParse(raw);
  if (!parsed.success) return deny(refused(400, "invalid_request", "Check the messages and chat options."));
  const { max_tokens, max_completion_tokens, ...fields } = parsed.data;
  const rule = access.reasoning?.[model.id];
  const options = reasoningFor(levelsFor(model.upstream, settings.url === SYNTHETIC_URL), rule);
  if (rule && !options) return deny(refused(409, "reasoning_unavailable", "This model's reasoning policy needs review."));
  if (options) {
    const level = options.locked ? options.default : fields.reasoning_effort ?? options.default;
    if (level !== null && !options.levels.some(v => v === level)) {
      return deny(refused(400, "invalid_reasoning", "Choose a supported reasoning level for this model."));
    }
    fields.reasoning_effort = level ?? undefined;
  } else if (settings.url === SYNTHETIC_URL && fields.reasoning_effort !== undefined) {
    return deny(refused(400, "invalid_reasoning", "This model does not advertise reasoning levels."));
  }
  // The provider owns the tokenizer. Include tools in our preflight estimate,
  // but account for image patches separately from the base64 transport.
  let bytes = Buffer.byteLength(JSON.stringify(fields)), images = 0;
  for (const { content } of fields.messages) {
    if (!Array.isArray(content)) continue;
    for (const item of content) if (item.type === "image_url") {
      if (!model.images) return deny(refused(400, "invalid_request", "This model does not accept images."));
      bytes -= item.image_url.url.length;
      images++;
    }
  }
  const input = Math.ceil(bytes / 4) + images * 1024;
  const output = Math.min(model.output, model.context - input, max_tokens ?? Infinity, max_completion_tokens ?? Infinity);
  if (output < 1) return deny(refused(413, "context_length_exceeded", "Shorten the conversation or choose a larger model."));

  const budget = reserveBudget(userId, access.weeklyTokenLimit, input, output);
  if (budget.denied) return deny(rateLimit(budget.denied, budget.retryAfter));
  const stop = new AbortController();
  const signal = AbortSignal.any([req.signal, stop.signal, AbortSignal.timeout(600_000)]);
  let release: (() => void) | null = null;
  const finish = (counts?: Counts) => {
    if (stop.signal.aborted) return;
    stop.abort();
    release?.();
    budget.release();
    recordUsage(account, !counts, counts);
  };
  try {
    release = await takePlace(settings.url, model.upstream, model.places, signal);
    if (!release) {
      finish();
      return rateLimit("busy");
    }
    const url = new URL(settings.url);
    url.pathname = `${url.pathname.replace(/\/+$/, "")}/chat/completions`;
    const headers = new Headers({ "Content-Type": "application/json" });
    if (settings.apiKey) headers.set("Authorization", `Bearer ${settings.apiKey}`);
    const body = JSON.stringify({
      ...fields, model: model.upstream,
      [max_completion_tokens ? "max_completion_tokens" : "max_tokens"]: budget.output,
      stream_options: fields.stream ? { include_usage: true } : undefined,
    });
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      const owner = gatewayOwner(keyId);
      if (!owner || !isDeepStrictEqual(scopedUser(owner, user.crateId), user)) {
        finish();
        return refused(403, "model_not_allowed", "Access changed. Refresh your workspace and model.");
      }
      const res = await fetch(url, { method: "POST", headers, body, signal, cache: "no-store", redirect: "error" });
      if (res.ok) {
        return await completionResponse(res, model.id, fields.stream, signal, input, budget.output, finish);
      }
      await res.body?.cancel();
      if (res.status !== 429) throw new Error("Completion failed");
      const seconds = Number(res.headers.get("retry-after"));
      const retry = Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 1;
      if (attempt || retry > 2) {
        finish();
        return rateLimit("busy", retry);
      }
      await delay(retry * 1000, undefined, { signal });
    }
  } catch (error) {
    finish();
    throw error;
  }
}
