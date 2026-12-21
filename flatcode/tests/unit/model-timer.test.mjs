import assert from "node:assert/strict";
import { test } from "node:test";
import { create } from "../../panel/model-timer.js";

const id = "ses_first", other = "ses_second";
const destination = { providerID: "another", modelID: "model/2" };

async function fixture(t) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
  const notices = [], prompts = [];
  const state = { allowed: null, status: "idle" };
  const sdk = {
    session: {
      get: async ({ sessionID }) => ({ data: { id: sessionID, directory: "/work/one", agent: "plan", metadata: { "kilo.goal": state.goal } } }),
      status: async () => ({ data: { [id]: { type: state.status } } }),
      promptAsync: async (input) => prompts.push(input),
    },
    provider: { list: async ({ directory }) => {
      assert.equal(directory, "/work/one");
      return { data: { connected: ["another", "kilo", "claude-code"], all: [
        { id: "another", name: "Another", key: "private", models: { "model/2": { name: "Two", options: { key: "private" } } } },
        { id: "offline", models: { offline: {} } }, { id: "kilo", models: { auto: {} } },
        { id: "claude-code", name: "Claude Code", models: { opus: { name: "Claude Opus" } } },
      ] } };
    } },
  };
  const timers = create({ client: () => sdk, managed: () => state.allowed, notify: (...args) => notices.push(args) });
  t.after(() => timers.dispose());
  function page() {
    const messages = [];
    let receive, close;
    timers.attach({
      onDidReceiveMessage(fn) { receive = fn; return { dispose() {} }; },
      postMessage(msg) { messages.push(msg); },
    }, { onDidDispose(fn) { close = fn; } });
    return { messages, close, send: (action, data) => receive({ type: "flatcodeTimer", action, id, ...data }) };
  }
  const chat = page(), settings = page();
  await chat.send("focus", { providerID: "first", modelID: "one" });
  await settings.send("list");
  await settings.send("models");
  const set = (options) => settings.send("set", { ...destination, at: 1010, ...options });
  const tick = (ms = 10) => { t.mock.timers.tick(ms); return new Promise((resolve) => setImmediate(resolve)); };
  return { set, chat, settings, state, tick, sdk, prompts, notices };
}

test("only connected choices cross the webview boundary, without credentials or unsupported handoffs", async (t) => {
  const { settings, set, chat, tick } = await fixture(t);
  assert.deepEqual(settings.messages.at(-1).choices, [
    { ...destination, name: "Another / Two", tools: true },
    { providerID: "claude-code", modelID: "opus", name: "Claude Code / Claude Opus", tools: false },
  ]);
  for (const options of [{ at: 999 }, { at: NaN }, { modelID: "unknown" }, { providerID: "claude-code", modelID: "opus", handoff: true }]) {
    await set(options);
    assert.equal(settings.messages.at(-1).type, "flatcodeTimerError");
  }
  await tick();
  assert.deepEqual(chat.messages, []);
});

test("replacement and cancellation are session-only; switching chats cannot redirect a pick", async (t) => {
  const { settings, set, chat, tick, prompts } = await fixture(t);
  await set();
  await set({ at: 1020 });
  await tick();
  assert.deepEqual(chat.messages, []);
  await settings.send("cancel");
  await tick();
  assert.deepEqual(chat.messages, []);
  await set({ at: 1030, handoff: true });
  settings.close();
  await chat.send("focus", { id: other });
  await tick();
  assert.deepEqual(chat.messages, []);
  assert.deepEqual(prompts, []);
  await chat.send("focus");
  assert.deepEqual(chat.messages, [{ type: "flatcodeTimerPick", id, ...destination }]);
  await chat.send("focus", destination);
  await chat.send("focus", { modelID: "manual" });
  assert.equal(chat.messages.length, 1);
});

test("a provider no longer allowed at firing time never receives a request", async (t) => {
  const { state, set, tick, chat, notices, prompts } = await fixture(t);
  state.status = "busy";
  await set({ handoff: true });
  state.allowed = { "model/2": {} };
  await tick();
  assert.deepEqual(chat.messages, []);
  assert.deepEqual(prompts, []);
  assert.equal(notices[0][1], true);
});

test("cancellation during validation prevents both the switch and the continuation", async (t) => {
  const { set, tick, sdk, chat, settings, prompts } = await fixture(t);
  const status = Promise.withResolvers();
  sdk.session.status = () => status.promise;
  await set({ handoff: true });
  await tick();
  await settings.send("cancel");
  status.resolve({ data: { [id]: { type: "busy" } } });
  await tick();
  assert.deepEqual(chat.messages, []);
  assert.deepEqual(prompts, []);
});

test("only an opted-in busy chat queues one background turn, preserving directory and agent", async (t) => {
  const { set, tick, state, prompts } = await fixture(t);
  state.status = "busy";
  await set();
  await tick();
  state.goal = { active: true };
  await set({ at: 1020, handoff: true });
  await tick();
  state.goal = { status: "waiting", active: false };
  await set({ at: 1030, handoff: true });
  await tick();
  assert.deepEqual(prompts, []);
  state.goal = undefined;
  await set({ at: 1040, handoff: true });
  await tick(60_000);
  assert.equal(prompts.length, 1);
  const { parts, ...request } = prompts[0];
  assert.deepEqual(request, { sessionID: id, directory: "/work/one", agent: "plan", model: destination });
  assert.equal(parts[0].synthetic, true);
  assert.equal(parts[0].metadata.background, true);
});

test("a failed continuation is reported even after the picker acknowledges the change", async (t) => {
  const { set, tick, state, sdk, chat, notices } = await fixture(t);
  state.status = "busy";
  sdk.session.promptAsync = async () => {
    await chat.send("focus", destination);
    throw new Error("private SDK diagnostics");
  };
  await set({ handoff: true });
  await tick();
  assert.equal(notices[0][1], true);
  assert.match(notices[0][0], /continuation could not be confirmed/);
  assert.doesNotMatch(notices[0][0], /private/);
});
