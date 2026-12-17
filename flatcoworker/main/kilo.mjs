import { Effect } from 'effect';
import { protocol, route } from '@opencode-ai/llm/protocols/openai-chat';
import { LLMRequest, Model, SystemPart } from '@opencode-ai/llm/schema';
import { Tool } from '@opencode-ai/llm/tool';
import { ToolRuntime } from '@opencode-ai/llm/tool-runtime';

export { Message, ToolCallPart } from '@opencode-ai/llm/schema';

// Use Kilo's canonical request and protocol, not its provider transport.
// Each connection owns its destination, authentication and retry policy.
export function body(id, system, messages, tools, signal) {
  const request = new LLMRequest({
    model: Model.make({ id, provider: 'flatclaw', route }),
    system: SystemPart.content(system), messages, tools: Tool.toDefinitions(tools),
  });
  return Effect.runPromise(protocol.body.from(request), { signal });
}

export function tool(description, jsonSchema, execute) {
  return Tool.make({ description, jsonSchema, execute: args => Effect.promise(() => execute(args)) });
}

export function dispatch(tools, call, signal) {
  return Effect.runPromise(ToolRuntime.dispatch(tools, call), { signal });
}
