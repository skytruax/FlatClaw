import assert from "node:assert/strict";
import { test } from "node:test";
import { create } from "../../panel/model-timer.js";

const id = "ses_queue", directory = "/project";
const model = { providerID: "flatclaw", modelID: "tools" };
const open = { content: "Review the change", status: "in_progress", priority: "high" };
const done = { content: "Run tests", status: "completed", priority: "high" };

async function fixture(t) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
  const prompts = [], notices = [];
  const session = { id, directory, agent: "code", projectID: "one", model: { providerID: model.providerID, id: model.modelID, variant: "high" } };
  const last = { ...model, sessionID: id, agent: session.agent, id: "msg_1", role: "assistant", time: { completed: 1 }, finish: "stop" };
  const state = { board: [done, open], allowed: { tools: { capabilities: { toolcall: true } } }, status: "idle", reads: 0 };
  const list = () => ({ list: async () => ({ data: [] }) });
  const sdk = {
    session: {
      get: async () => ({ data: session }),
      todo: async scope => {
        assert.deepEqual(scope, { sessionID: id, directory });
        state.reads++;
        return { data: state.board };
      },
      status: async () => ({ data: { [id]: { type: state.status } } }),
      messages: async () => ({ data: [{ info: last }] }),
      promptAsync: async input => prompts.push(input),
    },
    provider: { list: async () => ({ data: { all: [{ id: "flatclaw", models: state.allowed }], connected: ["flatclaw"] } }) },
    question: list(), permission: list(), suggestion: list(),
    kilocode: { wakeups: list().list, backgroundJobs: list().list },
  };
  const timers = create({ client: () => sdk, managed: () => state.allowed, notify: text => notices.push(text) });
  t.after(() => timers.dispose());
  function page() {
    let receive, close;
    const messages = [];
    timers.attach({
      onDidReceiveMessage(fn) { receive = fn; return { dispose() {} }; },
      postMessage(msg) { messages.push(msg); },
    }, { onDidDispose(fn) { close = fn; } });
    return { messages, close, send: (action, data) => receive({ type: "flatcodeTimer", action, id, ...data }) };
  }
  const chat = page(), settings = page();
  const focus = (data) => chat.send("focus", { ...model, agent: "code", reply: last.id, ready: true, ...data });
  const watch = (enabled = true) => settings.send("watch", { enabled });
  const watching = () => settings.messages.findLast(m => m.type === "flatcodeTimerState").chats.some(c => c.watching);
  const tick = async (ms = 15_000) => { t.mock.timers.tick(ms); await new Promise(resolve => setImmediate(resolve)); };
  await focus();
  await settings.send("list");
  await settings.send("models");
  return { chat, settings, focus, watch, watching, tick, prompts, notices, session, last, state, sdk };
}

test("opt-in only; one queued reminder per idle reply, no board contents in Settings", async t => {
  const { watch, watching, tick, prompts, state, settings } = await fixture(t);
  await tick();
  assert.equal(state.reads, 0);
  await watch();
  await watch();
  await tick(14_999);
  assert.equal(prompts.length, 0);
  await tick(1);
  await tick();
  assert.equal(prompts.length, 1);
  const { parts, ...request } = prompts[0];
  assert.deepEqual(request, { sessionID: id, directory, model, agent: "code", variant: "high" });
  assert.equal(parts[0].synthetic, true);
  assert.deepEqual(parts[0].metadata, { background: true });
  assert.deepEqual(JSON.parse(parts[0].text.split("\n").at(-1)), [done, open]);
  assert.doesNotMatch(JSON.stringify(settings.messages), /Review the change|Run tests/);
  state.board = [done, { ...open, status: "cancelled" }];
  await tick();
  assert.equal(watching(), false);
  assert.equal(prompts.length, 1);
});

test("opt-in before the first checklist waits without prompting, then retires on clear", async t => {
  const { watch, watching, tick, prompts, state, last, focus } = await fixture(t);
  state.board = [];
  await watch();
  await tick();
  await tick();
  assert.equal(watching(), true);
  assert.deepEqual(prompts, []);
  state.board = [open];
  last.id = "msg_checklist";
  await focus();
  await tick();
  assert.equal(prompts.length, 1);
  state.board = [];
  await tick();
  assert.equal(watching(), false);
});

test("a finished list at opt-in keeps the watch for the next list, which retires it when it is done", async t => {
  const { watch, watching, tick, prompts, state, last, focus, notices } = await fixture(t);
  const finished = [done, { ...open, status: "cancelled" }];
  state.board = finished;
  await watch();
  await tick();
  const reads = state.reads;
  await tick();
  assert.equal(watching(), true);
  assert.equal(state.reads, reads, "the same reply is not read again");
  assert.deepEqual(prompts, []);
  state.board = [...finished, open];
  last.id = "msg_next_list";
  await focus();
  await tick();
  assert.equal(prompts.length, 1);
  state.board = [...finished, { ...open, status: "completed" }];
  last.id = "msg_done";
  await focus();
  await tick();
  assert.equal(watching(), false);
  assert.equal(prompts.length, 1);
  assert.deepEqual(notices, []);
});

test("the member's own message between reminders is not counted as no progress", async t => {
  const { watch, watching, chat, tick, prompts, last, focus, notices } = await fixture(t);
  await watch();
  await tick();
  assert.equal(prompts.length, 1);
  // The member sends a follow-up. The agent answers it and stops with the same item open.
  await chat.send(null, { type: "sendMessage", sessionID: id });
  last.id = "msg_after_follow_up";
  await focus();
  await tick();
  assert.equal(watching(), true);
  assert.equal(prompts.length, 2);
  assert.deepEqual(notices, []);
  // A reminder that changes nothing still ends the watch.
  last.id = "msg_stalled";
  await focus();
  await tick();
  assert.equal(watching(), false);
  assert.match(notices[0], /paused/);
  assert.equal(prompts.length, 2);
});

test("a follow-up typed while a question is open keeps the watch", async t => {
  const { watch, watching, chat, tick, prompts, last, focus } = await fixture(t);
  await watch();
  // Kilo's page dismisses the open question itself when the member sends a message.
  await chat.send(null, { type: "questionReject" });
  await chat.send(null, { type: "sendMessage", sessionID: id });
  assert.equal(watching(), true);
  last.id = "msg_answered";
  await focus();
  await tick();
  assert.equal(watching(), true);
  assert.equal(prompts.length, 1);
});

test("a manual compaction waits for the next reply instead of ending the watch", async t => {
  const { watch, watching, tick, prompts, last, focus, state } = await fixture(t);
  last.summary = true;
  await watch();
  await tick();
  const reads = state.reads;
  await tick();
  assert.equal(watching(), true);
  assert.equal(state.reads, reads, "the summary is not read again");
  assert.deepEqual(prompts, []);
  delete last.summary;
  last.id = "msg_after_compaction";
  await focus();
  await tick();
  assert.equal(prompts.length, 1);
});

test("during a check, a newer user message wins and the next reply uses the new board", async t => {
  const { watch, chat, sdk, focus, tick, last, prompts, state } = await fixture(t);
  const reading = Promise.withResolvers();
  const status = sdk.session.status;
  sdk.session.status = () => reading.promise;
  await watch();
  await tick();
  await chat.send(null, { type: "sendMessage", sessionID: id });
  reading.resolve({ data: {} });
  await tick(0);
  await focus(); // A stale view still shows the preceding reply.
  await tick();
  assert.equal(prompts.length, 0);
  sdk.session.status = status;
  last.id = "msg_new";
  state.board = [{ ...open, content: "Verify revised request" }];
  await focus();
  await tick();
  assert.equal(prompts.length, 1);
  assert.match(prompts[0].parts[0].text, /Verify revised request/);
  assert.doesNotMatch(prompts[0].parts[0].text, /Review the change/);
});

for (const action of ["abort", "reject", "disable", "close", "switch", "expiry"]) {
  test(`${action} cancels even an outstanding board read`, async t => {
    const { chat, sdk, tick, watch, watching, focus, prompts } = await fixture(t);
    const reading = Promise.withResolvers();
    sdk.session.todo = () => reading.promise;
    await watch();
    await tick();
    assert.equal(watching(), true);
    if (action === "abort") await chat.send(null, { type: "abort", sessionID: id });
    if (action === "reject") await chat.send(null, { type: "permissionResponse", sessionID: id, response: "reject" });
    if (action === "disable") await watch(false);
    if (action === "close") chat.close();
    if (action === "switch") await focus({ modelID: "different" });
    if (action === "expiry") await tick(3_600_000);
    reading.resolve({ data: [open] });
    await tick(0);
    await tick();
    assert.equal(watching(), false);
    assert.deepEqual(prompts, []);
  });
}

test("no continuation during waits, running jobs, retries, compaction or queued messages", async t => {
  const { watch, tick, prompts, state, sdk, last, session } = await fixture(t);
  await watch();
  session.time = { compacting: 1 };
  await tick();
  session.time = {};
  for (const kind of ["question", "permission", "suggestion"]) {
    sdk[kind].list = async () => ({ data: [{ sessionID: id }] });
    await tick();
    sdk[kind].list = async () => ({ data: [{ sessionID: "ses_unrelated" }] });
  }
  sdk.kilocode.wakeups = async () => ({ data: [{ sessionID: id, pending: 1 }] });
  await tick();
  sdk.kilocode.wakeups = async () => ({ data: [] });
  sdk.kilocode.backgroundJobs = async () => ({ data: [{ status: "running" }] });
  await tick();
  sdk.kilocode.backgroundJobs = async () => ({ data: [] });
  last.role = "user";
  await tick();
  last.role = "assistant";
  for (const status of ["busy", "retry"]) {
    state.status = status;
    await tick();
  }
  assert.equal(prompts.length, 0);
  state.status = "idle";
  await tick();
  assert.equal(prompts.length, 1);
});

test("a watch never takes over unfinished, waiting or legacy goals", async t => {
  const { watch, watching, tick, prompts, session } = await fixture(t);
  for (const goal of [{ active: true }, { active: false }, ...["active", "paused", "blocked", "waiting", "unknown"].map(status => ({ status }))]) {
    session.metadata = { "kilo.goal": { text: "Objective", ...goal } };
    await watch();
    await tick();
    assert.equal(watching(), false, JSON.stringify(goal));
    assert.deepEqual(prompts, []);
  }
  session.metadata = { "kilo.goal": { text: "Objective", status: "complete", active: false } };
  await watch();
  await tick();
  assert.equal(prompts.length, 1);
});

test("a goal or routing change during validation prevents dispatch", async t => {
  const { watch, tick, prompts, session, sdk, watching } = await fixture(t);
  for (const change of [{ metadata: { "kilo.goal": { status: "waiting", active: false } } }, { projectID: "two" }]) {
    let current = session;
    sdk.session.get = async () => ({ data: current });
    sdk.question.list = async () => {
      current = { ...session, ...change };
      return { data: [] };
    };
    await watch();
    await tick();
    assert.equal(watching(), false);
    assert.deepEqual(prompts, []);
  }
});

test("cancel on missing access, changed routing, interrupted or invalid turns", async t => {
  const { watch, tick, prompts, state, last, session, watching } = await fixture(t);
  for (const [obj, key, value] of [
    [session, "parentID", "ses_parent"], [state, "allowed", { tools: { capabilities: { toolcall: false } } }],
    [session, "directory", "/other"], [session, "workspaceID", "other"], [session, "agent", "plan"],
    [last, "error", {}], [last, "finish", "length"], [state, "allowed", {}],
    [state, "board", [{ ...open, status: "unknown" }]], [state, "board", undefined],
  ]) {
    const original = obj[key];
    await watch();
    obj[key] = value;
    await tick();
    assert.equal(watching(), false, key);
    obj[key] = original;
  }
  assert.equal(prompts.length, 0);
});

test("a board completed mid-check is not replayed", async t => {
  const { watch, sdk, tick, prompts, watching } = await fixture(t);
  let read = 0;
  sdk.session.todo = async () => ({ data: ++read === 1 ? [open] : [done] });
  await watch();
  await tick();
  await tick();
  assert.equal(watching(), false);
  assert.equal(prompts.length, 0);
});

test("no progress and unconfirmed dispatch both stop without retries or logging", async t => {
  const { sdk, watch, tick, prompts, last, focus, notices, watching } = await fixture(t);
  await watch();
  await tick();
  last.id = "msg_stalled";
  await focus();
  await tick();
  assert.equal(watching(), false);
  assert.match(notices[0], /paused/);
  sdk.session.promptAsync = async () => { throw new Error("private diagnostics"); };
  await watch();
  await tick();
  assert.equal(watching(), false);
  assert.doesNotMatch(notices.join(), /private|Review the change/);
  assert.equal(prompts.length, 1);
});

test("even with progress the watch stops at three reminders", async t => {
  const { watch, state, tick, prompts, focus, last, watching } = await fixture(t);
  await watch();
  for (let i = 4; i > 0; i--) {
    state.board = Array.from({ length: i }, (_, n) => ({ ...open, content: `Task ${n}` }));
    last.id = `msg_step${i}`;
    await focus();
    await tick();
  }
  assert.equal(prompts.length, 3);
  assert.equal(watching(), false);
});
