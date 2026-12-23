// One failed request, one broken service or one clumsy search must not cost a
// member the open chats or every other tool.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { connect } from "./browser-gateway";
import { runTurn } from "./browser-turn";

const api = "/api/portal/me/gateway/";
const headers = { "Content-Type": "text/event-stream; charset=utf-8" };

function stream(chunks: object[], finish = "stop") {
  const events = [...chunks.map(delta => ({ choices: [{ index: 0, delta }] })),
    { choices: [{ index: 0, finish_reason: finish }] }, { choices: [], usage: {} }];
  return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n\n", { headers });
}
const call = (name: string, args: object, id: string) => stream([
  { tool_calls: [{ index: 0, id, type: "function", function: { name, arguments: JSON.stringify(args) } }] }], "tool_calls");
const refusal = (status: number, code: string, message: string) => Response.json({ error: { type: "policy", code, message } }, { status });

type Service = { tools: object[]; list?: () => Response };

async function fixture(t: TestContext, replies: Response[], services: Record<string, Service> = {}) {
  const lifetime = new AbortController();
  const prompts: string[] = [];
  let invalidated = 0;
  const state = { answer: undefined as undefined | (() => Response) };
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const route = url.slice(api.length);
    if (state.answer) return state.answer();
    if (route === "workspaces") return Response.json({ workspaces: [{ id: "personal", name: "My files" }] });
    if (route === "session") {
      return Response.json({ workspaceId: "personal", modelSources: { demo: "primary" }, instructions: "", config: {
        model: "flatclaw/demo", provider: { flatclaw: { models: { demo: { name: "Demo", tool_call: true } } } },
        mcp: Object.fromEntries(Object.keys(services).map(id => [id, { enabled: true }])),
      } }, { headers: { "x-flatclaw-revision": "rev" } });
    }
    if (route === "openai/chat/completions") {
      prompts.push(String(init.body));
      const response = replies.shift();
      assert.ok(response, "unexpected completion request");
      return response;
    }
    const service = services[route.slice("mcp/".length)];
    const { jsonrpc, id, method } = JSON.parse(String(init.body));
    assert.equal(method, "tools/list");
    return service.list?.() ?? Response.json({ jsonrpc, id, result: { tools: service.tools } });
  });
  const gateway = await connect("member", "agent", "personal", lifetime.signal, () => { invalidated++; lifetime.abort(); });
  const send = () => runTurn(gateway, gateway.defaultModel, [], "Test", [], lifetime.signal, {
    consent: async () => true, progress() {}, status() {}, changed() {}, isDirty: () => false, automaticReads: true,
  });
  return { gateway, prompts, send, state, invalidated: () => invalidated };
}

test("a refusal for one request leaves the tab open, a loss of access closes it", async t => {
  const signal = () => new AbortController().signal;
  for (const [status, code, message] of [
    [409, "reasoning_unavailable", "This model's reasoning policy needs review."],
    [403, "model_not_allowed", "This model is not assigned to you."],
    [403, "tool_not_allowed", "This connection is not available. Ask your administrator."],
  ] as const) {
    const ctx = await fixture(t, []);
    ctx.state.answer = () => refusal(status, code, message);
    await assert.rejects(ctx.gateway.complete({ model: "demo", messages: [] }, signal()), { message });
    assert.equal(ctx.invalidated(), 0, code);
  }
  for (const [status, code] of [[401, "unknown_key"], [403, "flatcode_off"], [403, "workspace_not_allowed"], [403, "no_agent"],
    [403, "invalid_origin"], [403, "access_changed"], [409, "access_changed"]] as const) {
    const ctx = await fixture(t, []);
    ctx.state.answer = () => refusal(status, code, "private-fixture");
    await assert.rejects(ctx.gateway.complete({ model: "demo", messages: [] }, signal()), /access changed/);
    assert.equal(ctx.invalidated(), 1, code);
  }
  // A proxy's 403 without a code is still treated as lost access.
  const ctx = await fixture(t, []);
  ctx.state.answer = () => new Response("Forbidden", { status: 403 });
  await assert.rejects(ctx.gateway.complete({ model: "demo", messages: [] }, signal()), /access changed/);
  assert.equal(ctx.invalidated(), 1);
});

test("a lost connection or a server error during a recheck is not a change of access", async t => {
  const ctx = await fixture(t, []);
  ctx.state.answer = () => { throw new TypeError("Failed to fetch"); };
  await assert.rejects(ctx.gateway.revalidate(), /Failed to fetch/);
  ctx.state.answer = () => new Response("Bad gateway", { status: 502 });
  await assert.rejects(ctx.gateway.revalidate(), /HTTP 502/);
  assert.equal(ctx.invalidated(), 0);
  ctx.state.answer = undefined;
  await ctx.gateway.revalidate();
  assert.equal(ctx.invalidated(), 0);
});

test("a service that cannot list its tools is left out of the turn and named", async t => {
  const tool = { name: "search_issues", description: "Search issues.", inputSchema: { type: "object" } };
  const ctx = await fixture(t, [stream([{ content: "Answer" }])], {
    jira: { tools: [tool] },
    slack: { tools: [], list: () => refusal(502, "upstream_error", "The connection could not complete this request.") },
    figma: { tools: [], list: () => refusal(403, "tool_not_allowed", "This connection is not available. Ask your administrator.") },
  });
  const warned = t.mock.method(console, "warn", () => {});
  const result = await ctx.send();
  assert.equal(result.answer, "Answer");
  assert.deepEqual(result.actions, ["slack: unavailable", "figma: unavailable"]);
  assert.equal(ctx.invalidated(), 0);
  assert.equal(warned.mock.callCount(), 2);
  const request = JSON.parse(ctx.prompts[0]);
  assert.deepEqual(request.tools.map((item: { function: { name: string } }) => item.function.name).filter((name: string) => name.startsWith("mcp_")),
    ["mcp_0_jira_search_issues"]);
  assert.match(request.messages[0].content, /could not be reached and have no tools in this turn: slack, figma\./);
});

test("a tool search matches every word anywhere and keeps the selection when nothing matches", async t => {
  const named = ([name, description]: string[]) => ({ name, description, inputSchema: { type: "object" } });
  const tools = [
    ...Array.from({ length: 16 }, (_, i) => named([`sheets_tool_${i}`, "Spreadsheet helper."])),
    ...[["gmail_search", "Search Gmail messages with a query."], ["calendar_events", "List events on a calendar between two times."],
      ["calendar_get_event", "Get one calendar event."]].map(named),
  ];
  const ctx = await fixture(t, [
    call("find_company_tools", { query: "google calendar" }, "one"),
    call("find_company_tools", { query: "list calendar events" }, "two"),
    call("find_company_tools", { query: "invoice ledger" }, "three"),
    stream([{ content: "done" }]),
  ], { google: { tools } });
  await ctx.send();
  const offered = (i: number) => JSON.parse(ctx.prompts[i]).tools.map((item: { function: { name: string } }) => item.function.name)
    .filter((name: string) => name.startsWith("mcp_")).map((name: string) => name.replace(/^mcp_\d+_google_/, ""));
  const told = (i: number) => JSON.parse(JSON.parse(ctx.prompts[i]).messages.at(-1).content);
  assert.ok(!offered(0).includes("calendar_events"), "the first page does not hold the calendar tools");
  // The service name counts as a word, and the words may be in any order.
  assert.deepEqual(offered(1), ["calendar_events", "calendar_get_event"]);
  assert.deepEqual(offered(2), ["calendar_events"]);
  // Nothing matches: the model keeps what it had and is told how to search.
  assert.deepEqual(offered(3), ["calendar_events"]);
  assert.match(told(3).note, /No tool matches all of these words/);
  assert.equal(told(3).enabled.length, 1);
});
