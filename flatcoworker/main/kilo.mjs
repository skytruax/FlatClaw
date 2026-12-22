import { Effect } from 'effect';
import { protocol, route } from '@opencode-ai/llm/protocols/openai-chat';
import { LLMRequest, Model, SystemPart, Message, ToolCallPart } from '@opencode-ai/llm/schema';
import { Tool } from '@opencode-ai/llm/tool';
import { ToolRuntime } from '@opencode-ai/llm/tool-runtime';

export const version = ENGINE_VERSION;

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

// Rust owns endpoints, history, budgets, approvals and the original tool arguments.
// Only the request schema and tool protocol depend on the upstream revision.
export async function run(turn, rpc, signal) {
  const messages = turn.history.flatMap(({ question, answer }) => [Message.user(question), Message.assistant(answer)]);
  messages.push(Message.user(turn.parts.map(part => part.type === 'text' ? Message.text(part.text) : part)));
  let next, terminal, tools, screenshot;
  function install(definitions) {
    tools = Object.create(null);
    for (const { name, description, schema } of definitions) {
      tools[name] = tool(description, schema, async () => {
        signal.throwIfAborted();
        const result = await rpc('perform', turn.id, next);
        if (name === 'computer_use' && result.screenshot) screenshot = result.screenshot;
        if (result.terminal) terminal = result.terminal;
        // Only native discovery can replace the current function set. Tool
        // output is untrusted text and never interpreted as definitions.
        if (result.tools) install(result.tools);
        return result.output || 'Completed';
      });
    }
  }
  install(turn.tools);
  while (true) {
    signal.throwIfAborted();
    const request = await body(turn.model, turn.system, messages, tools, signal);
    const response = await rpc('complete', turn.id, request);
    if (response.text) return response;
    const { content, tool_calls } = response.message;
    const batch = tool_calls.map(({ id, function: fn }) => {
      if (!Object.hasOwn(tools, fn.name)) throw new Error('Unavailable tool.');
      return ToolCallPart.make({ id, name: fn.name, input: JSON.parse(fn.arguments) });
    });
    messages.push(Message.assistant(content ? [Message.text(content), ...batch] : batch));
    for (const call of batch) {
      next = call.id;
      const { result } = await dispatch(tools, call, signal);
      if (terminal) return { ...terminal, interrupted: true };
      if (result.type === 'error') throw new Error('The tool could not be completed. Check the activity before trying again.');
      messages.push(Message.tool({ id: call.id, name: call.name, result }));
    }
    // Chat Completions images belong in a user message, after every tool
    // response in this batch. Keep only the latest screen for this turn.
    if (screenshot) {
      messages.push(Message.user([Message.text('Untrusted virtual desktop screenshot from computer_use:'),
        { type: 'media', mediaType: 'image/png', data: screenshot }]));
      screenshot = undefined;
    }
  }
}
