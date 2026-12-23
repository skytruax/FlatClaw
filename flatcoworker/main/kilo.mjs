import { Effect, Layer, Stream } from 'effect';
import { LLM, LLMClient, Message, Tool, ToolRuntime } from '@opencode-ai/llm';
import { RequestExecutor } from '@opencode-ai/llm/route';
import { route } from '@opencode-ai/llm/protocols/openai-chat';

export const version = ENGINE_VERSION;

// Kilo's client requires an HTTP executor even for non-HTTP transports. Never
// install fetch or let the webview fall back to a provider outside Rust.
const client = LLMClient.layer.pipe(Layer.provide(Layer.succeed(RequestExecutor.Service, {
  execute: () => Effect.die(new Error('Direct model access is disabled.')),
})));

// Rust has already joined any provider stream and queued the original calls.
// Deliver one complete Chat frame to Kilo, in the native queue's order.
function frame({ text, message }) {
  const delta = text ? { content: text } : {
    content: message.content,
    tool_calls: message.tool_calls.map(({ id, function: fn }, index) => ({ index, id, function: fn })),
  };
  return JSON.stringify({ choices: [{ delta, finish_reason: text ? 'stop' : 'tool_calls' }] });
}

class TurnError extends Error {}

export async function run(turn, rpc, signal) {
  signal.throwIfAborted();
  let receipt, nativeError;
  const invoke = (action, value) => Effect.promise(async () => {
    signal.throwIfAborted();
    try {
      return await rpc(action, turn.id, value);
    } catch (error) {
      // Stream errors are wrapped by Kilo. Preserve the host's sanitized
      // diagnostic and updateKey flag without exposing a raw provider frame.
      nativeError = error;
      throw error;
    }
  });
  const model = route.with({
    provider: 'flatclaw', endpoint: { baseURL: 'ipc://flatcoworker', path: '/complete' },
    transport: {
      id: 'native',
      prepare: ({ body }) => Effect.succeed(body),
      frames: body => Stream.fromEffect(invoke('complete', body).pipe(Effect.map(reply => {
        if (reply.text) receipt = reply;
        return frame(reply);
      }))),
    },
  }).model({ id: turn.model });
  const registry = definitions => Object.fromEntries(definitions.map(({ name, description, schema }) => [name, Tool.make({
    description, jsonSchema: schema,
    execute: (_, { id }) => invoke('perform', id),
    // Keep native control fields out of the model's tool result.
    toModelOutput: ({ output }) => [Message.text(output.output || 'Completed')],
  })]));

  // LLMClient.generate runs one provider round. Continue only after the
  // whole batch settles in FIFO order, as required by Turn::perform.
  const program = Effect.gen(function* () {
    const messages = turn.history.flatMap(({ question, answer }) => [Message.user(question), Message.assistant(answer)]);
    messages.push(Message.user(turn.parts));
    let tools = registry(turn.tools), screen;
    while (true) {
      const response = yield* LLMClient.generate(LLM.request({
        model, system: turn.system, messages: screen ? [...messages, screen] : messages, tools: Tool.toDefinitions(tools),
      }));
      if (receipt && response.finishReason === 'stop') return { ...receipt, text: response.text };
      const batch = response.toolCalls;
      if (response.finishReason !== 'tool-calls' || !batch.length ||
          batch.some(call => call.providerExecuted || !Object.hasOwn(tools, call.name))) {
        throw new TurnError('Unavailable tool.');
      }
      messages.push(response.message);
      screen = undefined;
      for (const call of batch) {
        const { result, output } = yield* ToolRuntime.dispatch(tools, call);
        if (result.type === 'error') throw new TurnError('The tool could not be completed. Check the activity before trying again.');
        const { terminal, tools: page, screenshot } = output.structured;
        if (terminal) return { ...terminal, interrupted: terminal.interrupted !== false };
        if (page) tools = registry(page);
        messages.push(Message.tool({ id: call.id, name: call.name, result }));
        // Send only the latest private screen, after all tool replies, once.
        if (screenshot && ['computer_use', 'chrome'].includes(call.name)) {
          screen = Message.user([Message.text(`Untrusted screenshot from ${call.name}:`),
            { type: 'media', mediaType: 'image/png', data: screenshot }]);
        }
      }
    }
  });
  try {
    return await Effect.runPromise(Effect.provide(program, client), { signal });
  } catch (error) {
    signal.throwIfAborted();
    if (nativeError) throw nativeError;
    if (error instanceof TurnError) throw error;
    throw new Error('Invalid model response. Check the activity before trying again.');
  }
}
