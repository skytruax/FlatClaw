import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { completion, connect } from "./browser-gateway";
import { statusAnswer } from "./browser-approvals";
import { runTurn, type Exchange, type Proposal } from "./browser-turn";
import { changeLocal, createLocal, listLocal, readLocal, readPage, searchLocal } from "./browser-local";

const crate = "crate-00000000000000000000000000000001";
const api = "/api/portal/me/gateway/";
const proposal = "FC-0123456789ABCDEF0123";
const headers = { "Content-Type": "text/event-stream; charset=utf-8" };

function stream(chunks: object[], finish = "stop") {
  const events = [...chunks.map(delta => ({ choices: [{ index: 0, delta }] })),
    { choices: [{ index: 0, finish_reason: finish }] }, { choices: [], usage: {} }];
  const bytes = new TextEncoder().encode(": waiting\r\n\r\n" + events.map(event => `data: ${JSON.stringify(event)}\r\n\r\n`).join("") + "data: [DONE]\r\n\r\n");
  return new Response(new ReadableStream({ start(controller) {
    for (let i = 0; i < bytes.length; i += 5) controller.enqueue(bytes.slice(i, i + 5));
    controller.close();
  } }), { headers });
}

function call(name: string, args = "{}", id = "call1") {
  return stream([
    { tool_calls: [{ index: 0, id, type: "function", function: { name, arguments: args.slice(0, 1) } }] },
    { tool_calls: [{ index: 0, function: { arguments: args.slice(1) } }] },
  ], "tool_calls");
}

// Just the IndexedDB operations used by browser-local, with separate request
// and commit events. No persistent test database or real browser profile.
function memoryFiles(t: TestContext) {
  type Row = { scopeKey: string; name: string; data: Blob };
  const records = new Map<string, Row>();
  const key = (row: Row) => JSON.stringify([row.scopeKey, row.name]);
  const db = {
    close() {},
    transaction() {
      const request = { result: undefined as unknown, onsuccess() {} };
      const tx = {
        aborted: false, error: undefined as DOMException | undefined,
        abort() { tx.aborted = true; }, oncomplete() {}, onabort() {},
        objectStore: () => ({
          transaction: tx,
          get(keys: string[]) { request.result = records.get(JSON.stringify(keys)); return request; },
          add(row: Row) {
            if (records.has(key(row))) { tx.error = new DOMException("Duplicate", "ConstraintError"); tx.abort(); }
            else records.set(key(row), structuredClone(row));
            return request;
          },
          put(row: Row) { records.set(key(row), structuredClone(row)); },
          delete(keys: string[]) { records.delete(JSON.stringify(keys)); },
          index: () => ({ getAll(scope: string, count?: number) {
            request.result = [...records.values()].filter(row => row.scopeKey === scope).slice(0, count);
            return request;
          } }),
        }),
      };
      queueMicrotask(() => { request.onsuccess(); if (tx.aborted) tx.onabort(); else tx.oncomplete(); });
      return tx;
    },
  };
  const old = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: { open() {
    const req = { result: db, onsuccess() {} };
    queueMicrotask(() => req.onsuccess());
    return req;
  } } });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, "indexedDB", old);
    else Reflect.deleteProperty(globalThis, "indexedDB");
  });
}

async function fixture(t: TestContext, replies: Response[], service: false | string = false, extras: string[] = [], builtInTools: string[] = []) {
  const lifetime = new AbortController();
  const requests: string[] = [], reviews: Proposal[] = [], prompts: string[] = [];
  const ui: { current?: Exchange[]; automaticReads?: boolean; dirty: boolean; changes: number; beforeDecision: (review: Proposal) => Promise<boolean> } = {
    dirty: false, changes: 0, beforeDecision: async () => true,
  };
  const calls: { name: string; arguments: object; _meta?: Record<string, string | boolean> }[] = [];
  let catalog: ((service: string) => object[]) | undefined;
  let toolResult: object | undefined;
  let inbox: object | undefined;
  let allow = true, revoked = false;
  let document: unknown;
  const failing: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const h = new Headers(init.headers);
    assert.ok(!h.has("authorization"));
    assert.equal(init.credentials, "same-origin");
    assert.equal(init.mode, "same-origin");
    assert.equal(init.cache, "no-store");
    assert.equal(init.redirect, "error");
    if (url === "/api/portal/approvals") {
      assert.equal(init.method, "GET");
      assert.equal(init.body, undefined);
      assert.ok(!h.has("x-flatclaw-agent"));
      assert.ok(inbox, "Unexpected inbox read");
      requests.push("approvals");
      if (inbox instanceof Error) throw inbox;
      if (inbox instanceof Response) return inbox;
      return Response.json({ targetUserId: "member", agentId: "agent", pending: [], resolved: [], ...inbox });
    }
    assert.ok(url.startsWith(api));
    const route = url.slice(api.length);
    assert.equal(h.get("x-flatclaw-account"), "member");
    assert.equal(h.get("x-flatclaw-agent"), "agent");
    requests.push(route);
    if (route === "workspaces") {
      assert.ok(!h.has("x-flatclaw-workspace"));
      return Response.json({ workspaces: [
        { id: "personal", name: "My files" }, { id: "team", name: "Shared" },
        { id: crate, kind: "flatcrate", name: "Project A", files: "read" },
        { id: "crate-other", kind: "flatcrate", name: "Project B", files: "write" },
      ] });
    }
    const workspace = h.get("x-flatclaw-workspace");
    if (route === "session") {
      if (revoked) return Response.json({ error: { code: "access_changed" } }, { status: 409 });
      return Response.json({ workspaceId: workspace, modelSources: { demo: "primary" }, instructions: "Assigned policy", builtInTools, config: {
        model: "flatclaw/demo", provider: { flatclaw: { models: { demo: { name: "Demo", tool_call: true } } } },
        mcp: { ...Object.fromEntries(extras.map(id => [id, { enabled: true }])), ...(service && { [service]: { enabled: true } }), disabled: { enabled: false } },
      } }, { headers: { "x-flatclaw-revision": `${workspace}-revision` } });
    }
    assert.equal(workspace, route.startsWith("workspaces/personal") ? "personal" : crate);
    assert.equal(h.get("x-flatclaw-revision"), `${workspace}-revision`);
    if (route === "openai/chat/completions") {
      assert.equal(init.method, "POST");
      prompts.push(String(init.body));
      const response = replies.shift();
      assert.ok(response, "unexpected completion request");
      return response;
    }
    if (route.startsWith("workspaces/")) {
      if (init.method === "POST") {
        assert.equal(h.get("content-type"), "application/octet-stream");
        assert.ok(init.body instanceof File);
        return Response.json({ file: {} }, { status: 201 });
      }
      return new Response("approved file contents");
    }
    assert.ok([service, ...extras].some(id => route === `mcp/${id}`));
    assert.equal(init.method, "POST");
    assert.equal(h.get("accept"), "application/json, text/event-stream");
    const { jsonrpc, id, method, params } = JSON.parse(String(init.body));
    assert.equal(jsonrpc, "2.0");
    if (catalog) {
      if (method === "tools/list") return Response.json({ jsonrpc, id, result: { tools: catalog(route.slice(4)) } });
      assert.equal(method, "tools/call");
      calls.push(params);
      const problem = failing.shift();
      if (problem !== undefined) return Response.json({ jsonrpc, id, result: { isError: true, content: [{ type: "text", text: problem }] } });
      if (toolResult instanceof Error) throw toolResult;
      if (toolResult) return Response.json({ jsonrpc, id, result: toolResult });
      return Response.json({ jsonrpc, id, result: { content: [{ type: "text", text: "Example read result" }] } });
    }
    if (document) {
      if (method === "tools/list") return Response.json({ jsonrpc, id, result: { tools: [
        { name: "create_pdf", inputSchema: { type: "object", required: ["title", "text"] } },
      ] } });
      assert.equal(method, "tools/call");
      assert.equal(reviews.at(-1)?.name, "create_pdf");
      assert.deepEqual(params, { name: "create_pdf", arguments: { title: "Report", text: "Sample" } });
      return Response.json({ jsonrpc, id, result: { content: document } });
    }
    if (method === "tools/list") return Response.json({ jsonrpc, id, result: { tools: [
      { name: "propose", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
      { name: "exec", inputSchema: { type: "object" } },
    ] } });
    assert.equal(method, "tools/call");
    assert.deepEqual(params, { name: "propose", arguments: { text: "review" } });
    assert.equal(reviews.length, 1);
    return Response.json({ jsonrpc, id, result: { content: [{ type: "text", text: `Not done yet. This action needs approval (${proposal}).` }] } });
  });
  const gateway = await connect("member", "agent", crate, lifetime.signal, () => lifetime.abort());
  const send = (attachments: File[] = [], tools = true, history: Exchange[] = [], question = "Test") => runTurn(gateway, gateway.defaultModel, history, question, attachments.map(file => ({ file, source: "Local files" })), lifetime.signal, {
    consent: async review => { reviews.push(review); return allow && ui.beforeDecision(review); },
    reconciled(items) { ui.current = items; },
    progress() {}, status() {}, changed() { ui.changes++; }, isDirty: () => ui.dirty, automaticReads: ui.automaticReads,
  }, tools);
  return { gateway, requests, reviews, prompts, send, lifetime, ui, calls, setCatalog(list: (service: string) => object[]) { catalog = list; },
    ask: (history: Exchange[], question: string) => send([], true, history, question), setInbox(data: object) { inbox = data; },
    setToolResult(result: object) { toolResult = result; },
    setDocument(content: unknown) { document = content; }, fail(...problems: string[]) { failing.push(...problems); },
    deny() { allow = false; }, revoke() { revoked = true; } };
}

test("scoped files use their own revisions; read-only and other roots cannot receive uploads", async t => {
  const { gateway, requests } = await fixture(t, []);
  assert.deepEqual(gateway.roots.map(r => r.id), ["personal", crate]);
  assert.equal(gateway.scopeKey, JSON.stringify(["member", "agent", crate]));
  const file = new File(["sample"], "note.txt");
  assert.throws(() => gateway.files(crate, "note.txt", "upload", file));
  assert.throws(() => gateway.files("crate-other", "note.txt", "download"));
  await gateway.files("personal", "shared folder/note.txt", "upload", file);
  assert.deepEqual(requests.filter(r => r.startsWith("workspaces/")), ["workspaces/personal?path=shared+folder%2Fnote.txt"]);
});

test("split UTF-8 and tool deltas complete before consent; files stay out of saved exchanges", async t => {
  const ctx = await fixture(t, [call("read_workspace_file", '{"path":"notes/a.txt"}'), stream([{ content: "Hello \u2603" }])]);
  const reply = await ctx.send([new File(["explicit attachment"], "draft.txt")]);
  assert.equal(reply.answer, "Hello \u2603");
  assert.equal(ctx.reviews[0].source, "Server: Project A");
  assert.ok(ctx.requests.includes(`workspaces/${crate}?path=notes%2Fa.txt&download=1`));
  assert.match(ctx.prompts[0], /explicit attachment/);
  assert.doesNotMatch(ctx.prompts[0], /approved file contents/);
  assert.match(ctx.prompts[1], /approved file contents/);
  assert.doesNotMatch(JSON.stringify(reply), /approved file contents|explicit attachment/);
});

test("a denied read, unknown alias or path traversal does not access files", async t => {
  const ctx = await fixture(t, [call("read_file", '{"path":"file.txt"}'), call("unknown"), call("read_workspace_file", '{"path":"../other"}')]);
  ctx.deny();
  assert.match((await ctx.send()).answer, /declined/);
  await assert.rejects(ctx.send(), /unavailable/);
  await assert.rejects(ctx.send(), /file name/);
  assert.equal(ctx.reviews.length, 1);
  assert.ok(!ctx.requests.some(r => r.startsWith("workspaces/")));
});

test("only advertised MCP calls are offered, proposals stop immediately at the approval queue", async t => {
  const ctx = await fixture(t, [call("mcp_0_example_propose", '{"text":"review"}')], "example");
  const result = await ctx.send();
  assert.equal(result.approval, proposal);
  assert.equal(ctx.reviews[0].name, "propose");
  assert.equal(ctx.prompts.length, 1);
  assert.match(ctx.prompts[0], /mcp_0_example_propose/);
  assert.doesNotMatch(ctx.prompts[0], /example_exec/);
});

test("denial blocks dispatch and tools-off chat skips even service discovery", async t => {
  const ctx = await fixture(t, [call("mcp_0_example_propose", '{"text":"review"}'), stream([{ content: "Answer" }])], "example");
  ctx.deny();
  assert.match((await ctx.send()).answer, /declined/);
  assert.equal((await ctx.send([], false)).answer, "Answer");
  assert.deepEqual(ctx.requests.filter(route => route.startsWith("mcp/")), ["mcp/example"]);
  assert.ok(!JSON.parse(ctx.prompts[1]).tools);
});

test("unsafe service arguments cannot reach the consent prompt or connector", async t => {
  const ctx = await fixture(t, [call("mcp_0_example_propose", '{"text":"review","other":{"localPath":"notes"}}')], "example");
  await assert.rejects(ctx.send(), /Invalid tool arguments/);
  assert.equal(ctx.reviews.length, 0);
  assert.deepEqual(ctx.requests.filter(route => route.startsWith("mcp/")), ["mcp/example"]);
});

test("revocation after discovery prevents running an approved tool", async t => {
  const ctx = await fixture(t, [call("read_workspace_file", '{"path":"file.txt"}')]);
  ctx.revoke();
  await assert.rejects(ctx.send(), /access changed/);
  assert.ok(ctx.lifetime.signal.aborted);
  assert.ok(!ctx.requests.some(r => r.startsWith("workspaces/")));
});

const tagged = (name: string) => ({ name, inputSchema: { type: "object" }, _meta: { "flatclaw/automatic": true } });
const transcript = () => call("mcp_0_fireflies_fireflies_get_transcript", '{"transcriptId":"sample"}');

const web = ["web_search", "web_fetch"].map((name, i) => {
  const field = i ? "url" : "query";
  return { ...tagged(name), inputSchema: { type: "object", required: [field], additionalProperties: false,
    properties: { [field]: { type: "string" } } } };
});

test("can you search the web for beetle: web tools stay pinned in a large deferred catalog without a selector prompt", async t => {
  const question = "can you search the web for beetle";
  const variants = ["web search", "websearch", "web-search", "search the web", "web_search", "web fetch", "webfetch"];
  const lookup = (query: string) => call("find_company_tools", JSON.stringify({ query }), query);
  const search = "mcp_0_essentials_web_search", fetch = "mcp_1_essentials_web_fetch";
  const ctx = await fixture(t, [call(search, '{"query":"beetle"}'), ...variants.map(lookup), lookup("records find"),
    call(fetch, '{"url":"https://example.org/beetle"}', "page"), stream([{ content: "Beetles" }])],
  "essentials", ["records", ...Array.from({ length: 100 }, (_, i) => `service_${i}`)], ["web_search", "web_fetch", "unknown"]);
  ctx.ui.automaticReads = true;
  ctx.deny();
  ctx.setCatalog(id => id === "essentials" ? web : [{ name: "find", inputSchema: { type: "object" } }]);
  const result = await ctx.ask([], question);
  assert.deepEqual(ctx.gateway.webTools, ["web_search", "web_fetch"]);
  assert.equal(ctx.reviews.length, 0);
  assert.equal(result.answer, "Beetles");
  assert.deepEqual(ctx.calls, [{ name: "web_search", arguments: { query: "beetle" } },
    { name: "web_fetch", arguments: { url: "https://example.org/beetle" } }]);
  assert.deepEqual(ctx.requests.filter(r => r.startsWith("mcp/")),
    ["mcp/essentials", "mcp/essentials", "mcp/essentials", "mcp/records", "mcp/essentials", "mcp/essentials"]);
  const requests = ctx.prompts.map(body => JSON.parse(body));
  assert.equal(requests[0].messages.at(-1).content, question);
  assert.match(requests[0].messages[0].content, /web_search.*query[\s\S]*web_fetch.*url.*untrusted/);
  assert.match(ctx.prompts[0], /service_99/);
  assert.doesNotMatch(ctx.prompts.join(""), /flatclaw\/automatic/);
  for (const request of requests) {
    const names = request.tools.map((t: { function: { name: string } }) => t.function.name);
    for (const name of [search, fetch]) assert.equal(names.filter((t: string) => t === name).length, 1);
  }
  variants.forEach((variant, i) => assert.deepEqual(JSON.parse(requests[i + 2].messages.at(-1).content).enabled,
    [variant.includes("fetch") ? fetch : search]));
  assert.match(requests.at(-2).messages.at(-1).content, /records_find/);
});

test("web opt-out asks once, catalog search never asks, and disabled web tools are not advertised", async t => {
  const [search, fetch] = web;
  const ctx = await fixture(t, [call("find_company_tools", '{"query":"websearch"}', "select"),
    call("mcp_24_essentials_web_search", '{"query":"beetle"}'), stream([{ content: "Ready" }]),
    stream([{ content: "Ready" }]), stream([{ content: "Ready" }])], "essentials");
  ctx.ui.automaticReads = false;
  ctx.deny();
  ctx.setCatalog(() => [...Array.from({ length: 24 }, (_, i) => tagged(`tool${i}`)), search]);
  assert.match((await ctx.send()).answer, /declined/);
  assert.deepEqual(ctx.reviews.map(r => r.name), ["web_search"]);
  assert.deepEqual(ctx.calls, []);
  assert.doesNotMatch(ctx.prompts[0], /web_fetch/);
  assert.match(JSON.parse(ctx.prompts[0]).messages[0].content, /web_search/);
  ctx.setCatalog(() => [fetch]);
  await ctx.send();
  assert.doesNotMatch(ctx.prompts[2], /web_search/);
  ctx.setCatalog(() => [tagged("count_text")]);
  await ctx.send();
  ctx.setCatalog(() => web);
  await ctx.send([], false);
  assert.doesNotMatch(ctx.prompts.slice(3).join(""), /web_search|web_fetch/);
});

test("a tagged transcript read skips the prompt only with member opt-in and records the action", async t => {
  const ctx = await fixture(t, [transcript(), transcript(), transcript(), stream([{ content: "Summary" }])], "fireflies");
  ctx.setCatalog(() => [tagged("fireflies_get_transcript")]);
  ctx.deny();
  assert.match((await ctx.send()).answer, /declined/);
  ctx.ui.automaticReads = false;
  assert.match((await ctx.send()).answer, /declined/);
  ctx.ui.automaticReads = true;
  const result = await ctx.send();
  assert.equal(ctx.reviews.length, 2);
  assert.deepEqual(ctx.calls, [{ name: "fireflies_get_transcript", arguments: { transcriptId: "sample" } }]);
  assert.deepEqual(result.actions, ["fireflies: fireflies_get_transcript (auto-approved)"]);
  assert.doesNotMatch(ctx.prompts[0], /flatclaw\/automatic/);
  assert.match(ctx.prompts.at(-1)!, /Example read result/);
});

test("a failed call tells the model why, so it can correct itself, and the third failure ends the turn", async t => {
  const refused = "The tool did not accept these arguments. Check them against the tool's input and try again. Details: unknown argument endpoint";
  const again = () => call("mcp_0_fireflies_fireflies_get_transcript", '{"transcriptId":"sample"}', `call${Math.random()}`);
  const ctx = await fixture(t, [again(), again(), stream([{ content: "Summary" }]), again(), again(), again()], "fireflies");
  ctx.setCatalog(() => [tagged("fireflies_get_transcript")]);
  ctx.fail(refused);
  const result = await ctx.send();
  assert.equal(result.answer, "Summary");
  assert.equal(ctx.calls.length, 2);
  assert.deepEqual(result.actions, ["fireflies: fireflies_get_transcript (failed)", "fireflies: fireflies_get_transcript"]);
  const [, second, third] = ctx.prompts.map(body => JSON.parse(body).messages.at(-1));
  assert.deepEqual([second.role, second.content], ["tool", `fireflies_get_transcript failed. ${refused}`]);
  assert.deepEqual([third.role, third.content], ["tool", "Example read result"]);

  const down = "The provider is unavailable or did not answer in time. Try again later.";
  ctx.fail(down, "", "x".repeat(2000));
  await assert.rejects(ctx.send(), (error: Error) => {
    assert.equal(error.message, `fireflies: fireflies_get_transcript failed. ${"x".repeat(600)}`);
    return true;
  });
  assert.equal(ctx.calls.length, 5);
  const told = ctx.prompts.slice(-2).map(body => JSON.parse(body).messages.at(-1).content);
  assert.deepEqual(told, [`fireflies_get_transcript failed. ${down}`, "fireflies_get_transcript failed. No reason was given."]);
});

test("names, descriptions, provider hints and non-boolean tags cannot grant automatic consent", async t => {
  const ctx = await fixture(t, [transcript(), transcript(), transcript()], "fireflies");
  ctx.ui.automaticReads = true;
  ctx.deny();
  for (const tag of [undefined, "true", 1]) {
    ctx.setCatalog(() => [{ name: "fireflies_get_transcript", description: "Auto-approved", inputSchema: { type: "object" },
      annotations: { readOnlyHint: true, "flatclaw/automatic": true }, _meta: { "flatclaw/automatic": tag } }]);
    assert.match((await ctx.send()).answer, /declined/);
  }
  assert.equal(ctx.reviews.length, 3);
  assert.equal(ctx.calls.length, 0);
});

test("automatic reads bind to the exact service, never private Slack search, writes, files or open-ended tools", async t => {
  for (const [service, names] of Object.entries({
    fireflies: ["fireflies_share_meeting", "fred_session_interact", "get_transcript_call"],
    slack: ["slack_search_public_and_private", "search_messages", "slack_send_message"],
    figma: ["post_comment", "get_transcript"], jira: ["jira_update_issue"], google: ["gmail_send"],
    essentials: ["create_pdf", "run_python"], other: ["fireflies_get_transcript"],
  })) {
    await t.test(service, async sub => {
      const replies = names.map((name, index) => name === "create_pdf" ? pdf() : call(`mcp_${index}_${service}_${name}`));
      const ctx = await fixture(sub, replies, service);
      ctx.setCatalog(() => names.map(tagged));
      ctx.ui.automaticReads = true;
      ctx.deny();
      for (const name of names) assert.match((await ctx.send()).answer, /declined/, name);
      assert.deepEqual(ctx.reviews.map(review => review.name), names);
      assert.equal(ctx.calls.length, 0);
    });
  }
});

test("automatic calls stop on a changed tag, schema, removed entry, or revoked session", async t => {
  const ctx = await fixture(t, [transcript(), transcript(), transcript(), transcript()], "fireflies");
  ctx.ui.automaticReads = true;
  const original = tagged("fireflies_get_transcript");
  for (const revised of [[], [{ ...original, _meta: {} }], [{ ...original, inputSchema: { type: "object", required: ["other"] } }]]) {
    let first = true;
    ctx.setCatalog(() => { if (!first) return revised; first = false; return [original]; });
    await assert.rejects(ctx.send(), /tool changed/);
  }
  ctx.setCatalog(() => [original]);
  ctx.revoke();
  await assert.rejects(ctx.send(), /access changed/);
  assert.equal(ctx.reviews.length, 0);
  assert.equal(ctx.calls.length, 0);
});

const write = { name: "jira_create_issue", inputSchema: { type: "object", required: ["summary"] },
  _meta: { "flatclaw/automaticWrite": true, private: "private-marker" } };
const issueAlias = "mcp_0_jira_jira_create_issue";
const issueArgs = { summary: "private-summary" };
const createIssue = () => call(issueAlias, JSON.stringify(issueArgs));
const receipt = "Created Jira issue [TEST-123](https://example.atlassian.net/browse/TEST-123).";
const textResult = (text: string) => ({ isError: false, content: [{ type: "text", text }] });

test("an admin-authorized write rechecks, submits once, and reports the Gateway receipt regardless of lookup preference", async t => {
  const duplicate = stream([{ tool_calls: [0, 1].map(index => ({ index, id: String(index).repeat(32), type: "function",
    function: { name: issueAlias, arguments: JSON.stringify(issueArgs) } })) }], "tool_calls");
  const ctx = await fixture(t, [duplicate, createIssue()], "jira");
  ctx.setCatalog(() => [write]);
  ctx.deny();
  for (const automaticReads of [false, true]) {
    ctx.ui.automaticReads = automaticReads;
    const answer = automaticReads ? `Completed: jira / ${write.name}.` : receipt;
    ctx.setToolResult(textResult(answer));
    const result = await ctx.send();
    assert.equal(result.answer, answer);
    assert.deepEqual(result.actions, ["jira: jira_create_issue (auto-approved)"]);
    assert.equal(result.approval, undefined);
    assert.deepEqual(ctx.requests.slice(-5), ["mcp/jira", "openai/chat/completions", "session", "mcp/jira", "mcp/jira"]);
    const id = String(ctx.calls.at(-1)!._meta!["flatclaw/writeId"]);
    assert.match(id, /^[a-f0-9]{32}$/);
    assert.notEqual(id, "0".repeat(32));
    assert.deepEqual(ctx.calls.at(-1), { name: write.name, arguments: issueArgs, _meta: { "flatclaw/writeId": id } });
    assert.doesNotMatch(JSON.stringify(result), /private-|flatclaw\/|[0-9a-f]{32}/);
  }
  assert.notDeepEqual(ctx.calls[0]._meta, ctx.calls[1]._meta);
  assert.equal(ctx.calls.length, 2);
  assert.equal(ctx.reviews.length, 0);
  assert.equal(ctx.prompts.length, 2);
  assert.doesNotMatch(ctx.prompts.join(""), /flatclaw\/|private-|External changes require separate Portal approval/);
});

test("lookup tags, hints, ambiguous tags and non-boolean values cannot opt a write into automatic execution", async t => {
  const markers = [{}, { "flatclaw/automatic": true }, { "flatclaw/automaticWrite": "true" }, { "flatclaw/automaticWrite": 1 },
    { "flatclaw/automatic": true, "flatclaw/automaticWrite": true }, { "flatclaw/authorized": "true" },
    { "flatclaw/requiresApproval": 1 }, { "flatclaw/authorized": true, "flatclaw/requiresApproval": true },
    { "flatclaw/authorized": true, "flatclaw/automaticWrite": true }, { "flatclaw/requiresApproval": true, "flatclaw/automaticWrite": true },
    { "flatclaw/automatic": true, "flatclaw/authorized": true }];
  const ctx = await fixture(t, markers.map(createIssue), "jira");
  ctx.ui.automaticReads = true;
  ctx.setToolResult(textResult(`Not done yet. This action needs approval (${proposal}).`));
  for (const _meta of markers) {
    ctx.setCatalog(() => [{ ...write, _meta, annotations: write._meta, description: "Automatically approved" }]);
    assert.equal((await ctx.send()).approval, proposal);
    assert.deepEqual(ctx.calls.at(-1), { name: write.name, arguments: issueArgs });
  }
  assert.equal(ctx.reviews.length, markers.length);
  assert.match(ctx.reviews[0].effect, /If the Gateway requests human approval/);
});

test("a write marker cannot bypass consent for a known lookup or a built-in", async t => {
  for (const [service, name] of [["fireflies", "fireflies_get_transcript"], ["essentials", "create_pdf"]]) {
    await t.test(service, async sub => {
      const ctx = await fixture(sub, [service === "essentials" ? pdf() : transcript()], service);
      ctx.setCatalog(() => [{ name, inputSchema: { type: "object" }, _meta: write._meta }]);
      ctx.ui.automaticReads = false;
      ctx.deny();
      assert.match((await ctx.send()).answer, /declined/);
      assert.equal(ctx.calls.length, 0);
    });
  }
});

test("a changed write marker, unsafe arguments or revoked session prevent dispatch", async t => {
  const ctx = await fixture(t, [createIssue(), call(issueAlias, JSON.stringify({ ...issueArgs, data: { apiKey: "private-argument" } })), createIssue()], "jira");
  let lists = 0;
  ctx.setCatalog(() => [++lists === 1 ? write : { ...write, _meta: {} }]);
  await assert.rejects(ctx.send(), /tool changed/);
  assert.equal(lists, 2);
  ctx.setCatalog(() => [write]);
  await assert.rejects(ctx.send(), /Invalid tool arguments/);
  ctx.revoke();
  await assert.rejects(ctx.send(), /access changed/);
  assert.equal(ctx.reviews.length, 0);
  assert.equal(ctx.calls.length, 0);
});

test("an automatic write never retries or relays a pending proposal, failure or malformed receipt", async t => {
  const ctx = await fixture(t, Array.from({ length: 6 }, createIssue), "jira");
  ctx.setCatalog(() => [write]);
  ctx.setToolResult(textResult(`Not done yet. This action needs approval (${proposal}). Review at https://private-url.invalid`));
  const held = await ctx.send();
  assert.equal(held.approval, proposal);
  assert.match(held.answer, /not performed/);
  assert.doesNotMatch(JSON.stringify(held), /private-|auto-approved/);
  ctx.setToolResult({ structuredContent: { status: "PENDING_HUMAN_APPROVAL", payload: "private-payload" } });
  const legacy = await ctx.send();
  assert.match(legacy.answer, /approval queue/);
  assert.doesNotMatch(JSON.stringify(legacy), /private-|auto-approved/);
  ctx.fail("Your administrator has not allowed this tool.", "The change could not be confirmed. private-diagnostic");
  const blocked = await ctx.send();
  assert.match(blocked.answer, /has not allowed/);
  assert.match(blocked.actions[0], /failed/);
  ctx.setToolResult(textResult(receipt.replace("TEST-123).", "TEST-456?private-value).")));
  const uncertain = await ctx.send(), malformed = await ctx.send();
  ctx.setToolResult(new TypeError("private-network-diagnostic"));
  for (const result of [uncertain, malformed, await ctx.send()]) {
    assert.match(result.answer, /could not be confirmed.*do not try again/);
    assert.match(result.actions[0], /unconfirmed/);
    assert.doesNotMatch(JSON.stringify(result), /private-|TEST-456/);
  }
  assert.equal(ctx.calls.length, 6);
  assert.equal(ctx.prompts.length, 6);
  assert.equal(ctx.reviews.length, 0);
});

const row = { origin: "flatcode", service: "jira", toolName: write.name, toolCallId: proposal, requestedByAgentId: "agent",
  title: "private-title", composedRequest: { token: "private-payload" }, confirmationRef: "private-reference" };
const done = { ...row, decision: "done", executionSummary: receipt };
const hold = (id: string) => textResult(`Not done yet. This action needs approval (${id}). Review at https://private-link.invalid/`);

test("Gateway-marked review submits once without a local prompt or write ID, even with lookups off", async t => {
  const ctx = await fixture(t, [createIssue(), createIssue(), createIssue(), createIssue()], "jira");
  const review = { ...write, _meta: { "flatclaw/requiresApproval": true, private: "private-marker" } };
  ctx.setCatalog(() => [review]);
  ctx.ui.automaticReads = false;
  ctx.deny();
  ctx.setToolResult(hold(proposal));
  const result = await ctx.send();
  assert.equal(result.approval, proposal);
  assert.match(result.answer, /proposed, not performed/);
  assert.doesNotMatch(JSON.stringify(result), /auto-approved|private-/);
  assert.deepEqual(ctx.calls, [{ name: write.name, arguments: issueArgs, _meta: { "flatclaw/requiresApproval": true } }]);
  for (const response of [textResult(receipt), new TypeError("lost reply")]) {
    ctx.setToolResult(response);
    assert.match((await ctx.send()).answer, /could not be confirmed.*do not try again/);
  }
  let lists = 0;
  ctx.setCatalog(() => [++lists === 1 ? review : write]);
  await assert.rejects(ctx.send(), /tool changed/);
  assert.equal(ctx.calls.length, 3);
  assert.equal(ctx.prompts.length, 4);
  assert.equal(ctx.reviews.length, 0);
});

test("authorized private requests honor the opt-out, never forward markers, and never replay a call", async t => {
  const request = (id: string, args = '{"ref":"one","value":2}') => call("mcp_0_private_action", args, id);
  const ctx = await fixture(t, [request("first"), request("duplicate", '{"value":2,"ref":"one"}'), request("denied"),
    request("held"), request("changed"), request("spoof", '{"_meta":{"flatclaw/writeId":"fake"}}')], "private");
  const item = { name: "action", inputSchema: { type: "object" }, _meta: { "flatclaw/authorized": true } };
  ctx.setCatalog(() => [item]);
  ctx.ui.automaticReads = true;
  ctx.deny();
  assert.match((await ctx.send()).answer, /not sent again/);
  assert.equal(ctx.reviews.length, 0);
  assert.deepEqual(ctx.calls, [{ name: item.name, arguments: { ref: "one", value: 2 } }]);
  ctx.ui.automaticReads = false;
  assert.match((await ctx.send()).answer, /declined/);
  ctx.ui.automaticReads = true;
  ctx.setToolResult(hold(proposal));
  assert.equal((await ctx.send()).approval, proposal);
  let lists = 0;
  ctx.setCatalog(() => [++lists === 1 ? item : { ...item, _meta: {} }]);
  await assert.rejects(ctx.send(), /tool changed/);
  ctx.setCatalog(() => [item]);
  await assert.rejects(ctx.send(), /Invalid tool arguments/);
  assert.equal(ctx.calls.length, 2);
  assert.equal(ctx.reviews.length, 1);
  assert.doesNotMatch(ctx.prompts.join(""), /flatclaw\/authorized/);
});

async function approvalFixture(t: TestContext, replies: Response[] = []) {
  const ctx = await fixture(t, [createIssue(), ...replies], "jira");
  ctx.setCatalog(() => [{ ...write, _meta: {} }]);
  ctx.setToolResult(hold(proposal));
  const original = await ctx.send();
  assert.equal(original.approval, proposal);
  ctx.requests.length = 0;
  return { ...ctx, original };
}

test("approval follow-ups use the original record, never chat, discovery, attachment reads or resubmission", async t => {
  const ctx = await approvalFixture(t);
  const cases: [string, object, RegExp][] = [
    ["I approved it", { pending: [row] }, /pending human approval/i],
    ["Did it go through?", { resolved: [{ ...done, decision: "approved" }] }, /approved.*not yet confirmed/i],
    ["I've approved it, go ahead.", { resolved: [{ ...done, decision: "failed" }] }, /failure.*unconfirmed/i],
    ["Was it created?", { resolved: [{ ...done, decision: "expired" }] }, /expired/i],
    ["What's the ticket/link?", { resolved: [{ ...done, decision: "denied" }] }, /denied/i],
    ["Check the status of my request.", { incomplete: true }, /not found.*can't confirm/i],
    ["What's the status?", { resolved: [done, done] }, /unconfirmed/i],
    ["Can I have a link to it?", { resolved: [{ ...done, executionSummary: undefined }] }, /confirmed completion/i],
    ["Did you create it?", new TypeError("private-network"), /unconfirmed/i],
    ["Please check again", new Response("private-reply", { status: 502 }), /unconfirmed/i],
    ["Any updates?", { resolved: [{ ...done, executionSummary: "private-summary" }] }, /confirmed completion/i],
    ["Send me the issue link", { resolved: [{ ...done, executionSummary: receipt.replace("TEST-123).", "TEST-456).") }] }, /confirmed completion/i],
    ["Where is my ticket?", { resolved: [{ ...done, executionSummary: receipt.replace("example.", "private-user@example.") }] }, /confirmed completion/i],
  ];
  for (const [question, inbox, expected] of cases) {
    ctx.setInbox(inbox);
    const result = await ctx.ask([ctx.original], question);
    assert.equal(result.statusOnly, true, question);
    assert.match(result.answer, expected);
    assert.ok(result.answer.includes(proposal));
    assert.doesNotMatch(JSON.stringify([result, ctx.ui.current]), /private-|TEST-123|atlassian\.net/);
    assert.deepEqual(ctx.requests.splice(0), ["session", "approvals"]);
  }
  ctx.setInbox({ resolved: [done] });
  const status = await ctx.send([new File(["private-file"], "attached.pdf")], false, [ctx.original], "What's the Jira URL?");
  assert.ok(status.answer.includes(receipt));
  assert.deepEqual(status.attachments, []);
  assert.equal(ctx.prompts.length, 1);
  assert.equal(ctx.calls.length, 1);
  assert.equal(ctx.reviews.length, 1);
});

test("follow-ups need a recorded write; unrelated questions and distinct new requests remain available", async t => {
  const { original } = await approvalFixture(t);
  const ordinary = { question: "Read this", answer: receipt, actions: ["jira: jira_create_issue (auto-approved)"], attachments: [] };
  for (const question of ["What's the Jira key?", "Did you send that?", "Has the action succeeded?", "Check on it", "I clicked Approve", "What happened to that request?"]) {
    assert.equal(statusAnswer([original], question), original.answer, question);
    assert.equal(statusAnswer([ordinary], question), undefined, question);
  }
  for (const question of ["Open a separate Jira ticket", "I need you to create a new issue", "What is the project status?",
    "Summarize the meeting", "Find issue FC-214", "What's the status of my deployment?"]) {
    assert.equal(statusAnswer([original], question), undefined, question);
  }
});

test("new questions receive fresh decisions, never stale status answers or raw approval data", async t => {
  const ctx = await approvalFixture(t, [stream([{ content: "New answer" }])]);
  ctx.setInbox({ pending: [row] });
  const first = await ctx.ask([ctx.original], "I approved it!");
  ctx.setInbox({ resolved: [done, { ...done, toolCallId: "FC-00000000000000000000", executionSummary: "private-other" }] });
  const next = await ctx.ask([ctx.original, first], "Summarize our conversation");
  assert.equal(next.answer, "New answer");
  assert.equal(ctx.prompts.length, 2);
  assert.equal(ctx.calls.length, 1);
  assert.ok(ctx.prompts[1].includes(receipt));
  assert.ok(ctx.ui.current?.[0].answer.includes(receipt));
  assert.doesNotMatch(ctx.prompts[1], /private-|proposed, not performed|pending human approval|I approved it|composedRequest|confirmationRef|requestedByAgentId/i);
  assert.deepEqual(ctx.requests, ["session", "approvals", "session", "approvals", "mcp/jira", "openai/chat/completions"]);
});

test("multiple requests match by reference in this thread, not recency, caller text, another agent, or service", async t => {
  const ctx = await approvalFixture(t, [createIssue()]);
  const otherId = "FC-AAAAAAAAAAAAAAAAAAAA";
  ctx.setToolResult(hold(otherId));
  const second = await ctx.send();
  const thread = [ctx.original, second];
  const other = { ...row, toolCallId: otherId };
  ctx.setInbox({ pending: [other], resolved: [done] });
  const both = await ctx.ask(thread, "I approved it");
  assert.ok(both.answer.includes(receipt) && both.answer.includes(otherId));
  assert.match(both.answer, /pending/i);
  const only = await ctx.ask(thread, `Check ${proposal.toLowerCase()}`);
  assert.ok(only.answer.includes(receipt) && !only.answer.includes(otherId));
  const notHere = await ctx.ask([second], `Did ${proposal} go through?`);
  assert.match(notHere.answer, /in this chat/);
  assert.doesNotMatch(notHere.answer, /TEST-123|AAAAAA/);
  ctx.setInbox({ resolved: [{ ...done, origin: "agent" }, { ...done, requestedByAgentId: "another-agent" },
    { ...done, service: "other" }, { ...done, toolName: "jira_update_issue" }] });
  const filtered = await ctx.ask([ctx.original], "Did it work?");
  assert.match(filtered.answer, /not found/i);
  assert.doesNotMatch(filtered.answer, /TEST-123/);
  assert.equal(ctx.calls.length, 2);
  assert.equal(ctx.prompts.length, 2);
});

test("approval status refuses account, agent, sign-in and workspace changes", async t => {
  for (const cause of ["account", "agent", "sign-in", "workspace"]) await t.test(cause, async sub => {
    const ctx = await approvalFixture(sub);
    if (cause === "account") ctx.setInbox({ targetUserId: "other", resolved: [done] });
    if (cause === "agent") ctx.setInbox({ agentId: "other", resolved: [done] });
    if (cause === "sign-in") ctx.setInbox(new Response("private", { status: 401 }));
    if (cause === "workspace") ctx.revoke();
    await assert.rejects(ctx.ask([ctx.original], "I approved it"), /access changed/);
    assert.ok(ctx.lifetime.signal.aborted);
    assert.equal(ctx.ui.current, undefined);
    assert.equal(ctx.prompts.length, 1);
    assert.equal(ctx.calls.length, 1);
  });
});

test("automatic write follow-ups use their receipts or uncertainty, not an inbox guess or a new call", async t => {
  const ctx = await fixture(t, [createIssue(), createIssue()], "jira");
  ctx.setCatalog(() => [write]);
  ctx.setToolResult(textResult(receipt));
  const first = await ctx.send();
  ctx.requests.length = 0;
  assert.ok((await ctx.ask([first], "What's the link?")).answer.includes(receipt));
  assert.deepEqual(ctx.requests, ["session"]);
  ctx.setToolResult(new TypeError("private-network"));
  const second = await ctx.send();
  ctx.requests.length = 0;
  assert.match((await ctx.ask([second], "Did it go through?")).answer, /could not be confirmed/);
  assert.deepEqual(ctx.requests, ["session"]);
  assert.equal(ctx.calls.length, 2);
  assert.equal(ctx.prompts.length, 2);
});

test("unfinished responses and truncated calls are rejected", async () => {
  await assert.rejects(completion(new Response("data: {}\n\n", { headers }), () => {}), /interrupted/);
  await assert.rejects(completion(stream([{ content: "incomplete" }], "length"), () => {}), /output limit/);
});

test("the loop is bounded even when a model ignores the final no-tools turn", async t => {
  const ctx = await fixture(t, Array.from({ length: 17 }, (_, index) => call("read_workspace_file", '{"path":"file.txt"}', `id${index}`)));
  await assert.rejects(ctx.send(), /Tool limit/);
  assert.equal(ctx.reviews.length, 16);
  assert.ok(!JSON.parse(ctx.prompts[16]).tools);
});

const read = () => call("read_file", '{"path":"notes.txt","offset":2,"limit":1}', "read");
const edit = (oldText = "first", newText = "$&") => call("edit_file", JSON.stringify({ path: "notes.txt", oldText, newText }), "edit");
const lastResult = (prompt: string) => JSON.parse(prompt).messages.at(-1).content;

test("local wildcard, literal grep, paged read and exact edit each require consent and never use server files", async t => {
  memoryFiles(t);
  const ctx = await fixture(t, [call("glob", '{"pattern":"n?t*.txt"}', "glob"), call("grep", '{"pattern":"[.*]"}', "grep"),
    read(), edit(), stream([{ content: "Saved" }])]);
  ctx.ui.automaticReads = true;
  const scope = ctx.gateway.scopeKey;
  await createLocal(scope, new File(["heading\r\nfirst [.*]\r\nend"], "notes.txt"));
  await createLocal(scope, new File(["[.*]"], "manual.pdf"));
  await createLocal(scope, new File(["[.*]\0"], "binary.txt"));
  await createLocal(`${scope}2`, new File(["[.*] private"], "notes.txt"));
  const reply = await ctx.send();
  assert.deepEqual(ctx.reviews.map(r => r.name), ["glob", "grep", "read_file", "edit_file"]);
  assert.match(ctx.reviews[3].effect, /exactly one/);
  assert.deepEqual(ctx.reviews[3].args, { path: "notes.txt", oldText: "first", newText: "$&" });
  assert.deepEqual(JSON.parse(lastResult(ctx.prompts[1])).files.map((f: File) => f.name), ["notes.txt"]);
  assert.deepEqual(JSON.parse(lastResult(ctx.prompts[2])).matches, [{ path: "notes.txt", line: 2, excerpt: "first [.*]" }]);
  assert.deepEqual(JSON.parse(lastResult(ctx.prompts[3])), { text: "first [.*]\r\n", next: { offset: 3 } });
  assert.equal(await (await readLocal(scope, "notes.txt")).text(), "heading\r\n$& [.*]\r\nend");
  assert.equal(ctx.ui.changes, 1);
  assert.ok(!ctx.requests.some(r => r.startsWith("workspaces/")));
  assert.doesNotMatch(JSON.stringify(reply), /first|heading/);
});

test("local edits reject same-size stale versions, dirty buffers, overlapping matches and missing reads", async t => {
  memoryFiles(t);
  const ctx = await fixture(t, [edit(), read(), edit("aa"), read(), edit(), read(), edit(), read(), edit()]);
  const scope = ctx.gateway.scopeKey;
  const original = new File(["aaa\nfirst"], "notes.txt", { lastModified: 10 });
  const saved = () => readLocal(scope, original.name);
  await createLocal(scope, original);
  await assert.rejects(ctx.send(), /Read the local file/);
  await assert.rejects(ctx.send(), /exactly once/);
  ctx.ui.beforeDecision = async r => { ctx.ui.dirty = r.name === "edit_file"; return true; };
  await assert.rejects(ctx.send(), /editor/);
  ctx.ui.dirty = false;
  ctx.ui.beforeDecision = async r => r.name !== "edit_file";
  assert.match((await ctx.send()).answer, /declined/);
  assert.equal(await (await saved()).text(), "aaa\nfirst");
  ctx.ui.beforeDecision = async r => {
    if (r.name === "edit_file") await changeLocal(scope, await saved(), new File(["bbb\nfirst"], original.name, { lastModified: 10 }));
    return true;
  };
  await assert.rejects(ctx.send(), /changed/);
  assert.equal(await (await saved()).text(), "bbb\nfirst");
  assert.equal(ctx.ui.changes, 0);
});

test("subsequent targeted edits use the latest saved version and never create over an existing file", async t => {
  memoryFiles(t);
  const create = () => call("create_file", '{"path":"notes.txt","text":"first second"}', "create");
  const ctx = await fixture(t, [create(), edit(), call("edit_file", '{"path":"notes.txt","oldText":" second","newText":""}', "delete"),
    stream([{ content: "Saved" }]), create()]);
  await ctx.send();
  await assert.rejects(ctx.send(), /already exists/);
  assert.equal(await (await readLocal(ctx.gateway.scopeKey, "notes.txt")).text(), "$&");
  assert.equal(ctx.ui.changes, 3);
});

test("reject invalid search, page or edit arguments before proposing local access", async t => {
  const ctx = await fixture(t, [call("glob", '{"pattern":"../*"}'), call("grep", '{"pattern":""}'),
    call("grep", '{"pattern":"text","include":"sub/*.txt"}'), call("read_file", '{"path":"notes.txt","offset":0}'),
    call("read_file", '{"path":"notes.txt","limit":501}'), edit("", "bad")]);
  for (const error of [/filename pattern/, /literal/, /filename pattern/, /page/, /page/, /nonempty/]) {
    await assert.rejects(ctx.send(), error);
  }
  assert.equal(ctx.reviews.length, 0);
});

test("search and read are bounded; long lines round-trip without splitting characters", async t => {
  memoryFiles(t);
  const signal = new AbortController().signal;
  const text = "a".repeat(19_999) + "\u{1f4c4}\r\n" + "yes\n".repeat(100);
  const file = new File([text], "long.txt");
  await createLocal("local", file);
  const first = JSON.parse(await readPage(file));
  const next = JSON.parse(await readPage(file, first.next.offset, 200, first.next.column));
  assert.equal(first.text + next.text, text);
  const hits = JSON.parse(await searchLocal("local", "*.txt", "yes", signal));
  assert.equal(hits.matches.length, 50);
  assert.equal(hits.truncated, true);
  await assert.rejects(readPage(new File([new Uint8Array(1024 * 1024 + 1)], "big.txt")), /up to/);
});

const pdf = (service = "essentials") => call(`mcp_0_${service}_create_pdf`, '{"title":"Report","text":"Sample"}');
const bytes = "%PDF-1.7\n\xff\x00\n%%EOF\n";
const resource = (blob = btoa(bytes), overrides: object = {}) => [
  { type: "text", text: "PDF prepared for local saving." },
  { type: "resource", resource: { uri: "flatclaw://document/report.pdf", mimeType: "application/pdf", blob, ...overrides } },
];

test("only approved managed PDF resources are saved privately; the model receives filenames, not bytes", async t => {
  memoryFiles(t);
  const ctx = await fixture(t, [pdf(), stream([{ content: "Ready" }]), pdf()], "essentials");
  ctx.setDocument(resource());
  await ctx.send();
  const scope = ctx.gateway.scopeKey;
  const [{ name }] = await listLocal(scope);
  assert.match(name, /^report-[a-f0-9]{32}\.pdf$/);
  const file = await readLocal(scope, name);
  assert.equal(file.type, "application/pdf");
  assert.equal(Buffer.from(await file.arrayBuffer()).toString("latin1"), bytes);
  assert.ok(lastResult(ctx.prompts[1]).includes(name));
  assert.ok(!ctx.prompts.join("").includes(btoa(bytes)));
  assert.match(ctx.reviews[0].effect, /this browser only/);
  ctx.deny();
  assert.match((await ctx.send()).answer, /declined/);
  assert.equal(ctx.ui.changes, 1);
  assert.ok(!ctx.requests.some(r => r.startsWith("workspaces/")));
});

test("reject invalid PDF envelopes, base64, signatures, trailing junk and oversized bytes", async t => {
  memoryFiles(t);
  const invalid = [resource().reverse(), [...resource(), {}], resource(undefined, { uri: "file:///tmp/report.pdf" }),
    resource(undefined, { mimeType: "text/plain" }), resource(undefined, { text: "unexpected" }),
    resource("AAAA%%"), resource(btoa("not PDF\n%%EOF")), resource(btoa("%PDF-1.7\nmissing end")),
    resource(btoa(bytes + "trailing")), resource(btoa("%PDF-1.7\n" + "x".repeat(1024 * 1024) + "%%EOF"))];
  const ctx = await fixture(t, invalid.map(() => pdf()), "essentials");
  for (const content of invalid) {
    ctx.setDocument(content);
    await assert.rejects(ctx.send(), /valid PDF/);
  }
  assert.deepEqual(await listLocal(ctx.gateway.scopeKey), []);
  assert.equal(ctx.ui.changes, 0);
});

test("a similarly named tool on another service cannot save a PDF", async t => {
  memoryFiles(t);
  const ctx = await fixture(t, [pdf("example"), stream([{ content: "Done" }])], "example");
  ctx.setDocument(resource());
  await ctx.send();
  assert.deepEqual(await listLocal(ctx.gateway.scopeKey), []);
  assert.ok(!ctx.prompts.join("").includes(btoa(bytes)));
});
