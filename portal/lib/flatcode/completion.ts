import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Counts } from "./usage";

export const upstreamError = {
  error: { type: "upstream_error", code: "upstream_error", message: "The model could not answer. Please try again." },
};

const maxBytes = 8 * 1024 * 1024;

// A Content-Length check alone misses chunked uploads and compressed replies.
export async function readJson(res: Request | Response, limit = maxBytes): Promise<unknown> {
  if (!res.body) throw new SyntaxError();
  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "", bytes = 0;
  try {
    if (Number(res.headers.get("content-length")) > limit) throw new RangeError();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode());
      bytes += value.byteLength;
      if (bytes > limit) throw new RangeError();
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel();
  }
}

// Project just the Chat Completions fields. Provider IDs, diagnostics and
// arbitrary metadata must not cross the gateway, even on a successful HTTP 200.
const count = z.int().nonnegative();
const call = z.object({ name: z.string().nullish(), arguments: z.string().nullish() });
const message = z.object({
  role: z.literal("assistant").nullish(), content: z.string().nullish(), refusal: z.string().nullish(),
  reasoning_content: z.string().nullish(), reasoning: z.string().nullish(), function_call: call.nullish(),
  reasoning_summary: z.string().max(16_384).optional().catch(undefined),
  tool_calls: z.array(z.object({
    index: count.optional(), id: z.string().nullish(), type: z.literal("function").nullish(), function: call.nullish(),
  })).nullish(),
});
const reply = z.object({
  error: z.null().optional(),
  choices: z.array(z.object({
    index: count.default(0), message: message.optional(), delta: message.optional(),
    finish_reason: z.enum(["stop", "length", "tool_calls", "function_call", "content_filter"]).nullish(),
  })).default([]),
  usage: z.object({
    prompt_tokens: count, completion_tokens: count, cached_tokens: count.nullish(),
    prompt_tokens_details: z.object({ cached_tokens: count.nullish() }).nullish(),
    completion_tokens_details: z.object({ reasoning_tokens: count.nullish() }).nullish(),
  }).nullish(),
});

// Keep only the unfinished event between reads. UTF-8, CRLF and the JSON
// itself can each straddle network chunks, including the final usage event.
async function* events(reader: ReadableStreamDefaultReader<Uint8Array>) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "";
  for (;;) {
    const { done, value } = await reader.read();
    pending += decoder.decode(value, { stream: !done });
    if (done) pending += "\n\n";
    const blocks = pending.split(/\r?\n\r?\n/);
    pending = blocks.pop()!;
    if (pending.length > maxBytes) throw new RangeError();
    for (const block of blocks) {
      if (block.length > maxBytes) throw new RangeError();
      const data = block.split(/\r?\n/).filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5)).join("\n").trim();
      if (data === "[DONE]") return;
      if (data) yield JSON.parse(data);
    }
    if (done) throw new Error("Incomplete completion stream");
  }
}

export async function completionResponse(
  response: Response, model: string, stream: boolean, signal: AbortSignal,
  input: number, output: number, finish: (counts?: Counts) => void,
) {
  const id = `chatcmpl-${randomUUID()}`, created = Math.floor(Date.now() / 1000);
  const object = stream ? "chat.completion.chunk" : "chat.completion";
  const headers = { "Cache-Control": "no-store, no-transform" };
  let counts: Counts | undefined;
  let received = false;
  let outputBytes = 0;

  function project(raw: unknown) {
    const { choices, usage } = reply.parse(raw);
    if (!choices.length && !(stream && usage)) throw new Error("Missing completion");
    // Some providers omit usage or a disconnect can precede it. Track just
    // lengths as a fallback, never reassemble an answer to estimate tokens.
    for (const choice of choices) {
      const part = stream ? choice.delta : choice.message;
      if (!part && !choice.finish_reason) throw new Error("Missing message");
      if (part) {
        outputBytes += Buffer.byteLength(part.content ?? "") + Buffer.byteLength(part.reasoning_content ?? part.reasoning ?? "")
          + Buffer.byteLength(part.reasoning_summary ?? "") + Buffer.byteLength(part.refusal ?? "") + Buffer.byteLength(part.function_call?.arguments ?? "");
        for (const tool of part.tool_calls ?? []) outputBytes += Buffer.byteLength(tool.function?.arguments ?? "");
        if (outputBytes > maxBytes) throw new RangeError();
      }
    }
    received = true;
    const result = { id, created, model, object, choices };
    if (!usage) return result;
    // Usage is cumulative, not a delta. SGLang may report it more than once.
    const { prompt_tokens: inputTokens, completion_tokens: outputTokens } = usage;
    const cachedTokens = Math.min(inputTokens, usage.prompt_tokens_details?.cached_tokens ?? usage.cached_tokens ?? 0);
    counts = { inputTokens, cachedTokens, outputTokens };
    return { ...result, usage: {
      prompt_tokens: inputTokens, completion_tokens: outputTokens, total_tokens: inputTokens + outputTokens,
      prompt_tokens_details: { cached_tokens: cachedTokens }, completion_tokens_details: usage.completion_tokens_details,
    } };
  }

  function settle() {
    if (!received) return finish();
    finish(counts ?? { inputTokens: input, cachedTokens: 0, outputTokens: Math.min(output, Math.ceil(outputBytes / 4)) });
  }

  if (!stream) {
    const result = project(await readJson(response));
    settle();
    return Response.json(result, { headers });
  }

  if (!response.body || !response.headers.get("content-type")?.startsWith("text/event-stream")) {
    throw new Error("Expected a completion stream");
  }
  const reader = response.body.getReader();
  const source = events(reader);
  const encoder = new TextEncoder();
  const data = (value: unknown) => encoder.encode(`data: ${JSON.stringify(value)}\n\n`);
  let ended = false;
  let end: (failed: boolean, cancelled?: boolean) => void;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const heartbeat = setInterval(() => {
        if ((controller.desiredSize ?? 0) > 0) controller.enqueue(encoder.encode(": waiting\n\n"));
      }, 10_000).unref();
      const abort = () => end(true);
      end = (failed, cancelled = false) => {
        if (ended) return;
        ended = true;
        clearInterval(heartbeat);
        signal.removeEventListener("abort", abort);
        try {
          settle();
        } catch {
          if (cancelled) throw new Error("Could not record completion usage");
          failed = true;
        }
        if (cancelled) return;
        if (failed) controller.enqueue(data(upstreamError));
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      };
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
    },
    async pull(controller) {
      try {
        const { done, value } = await source.next();
        if (ended) return;
        if (done) end(!received);
        else controller.enqueue(data(project(value)));
      } catch {
        end(true);
      }
    },
    cancel() {
      // Some bodies only finish cancelling once fetch itself is aborted.
      const closing = reader.cancel();
      end(false, true);
      return closing;
    },
  });
  return new Response(body, { headers: { ...headers, "Content-Type": "text/event-stream; charset=utf-8", "X-Accel-Buffering": "no" } });
}
