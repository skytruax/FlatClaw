import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { completion, connect } from "./browser-gateway";
import { runTurn, type Proposal } from "./browser-turn";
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

async function fixture(t: TestContext, replies: Response[], service: false | string = false) {
  const lifetime = new AbortController();
  const requests: string[] = [], reviews: Proposal[] = [], prompts: string[] = [];
  const ui: { automaticReads?: boolean; dirty: boolean; changes: number; beforeDecision: (review: Proposal) => Promise<boolean> } = {
    dirty: false, changes: 0, beforeDecision: async () => true,
  };
  const calls: { name: string; arguments: object }[] = [];
  let catalog: (() => object[]) | undefined;
  let allow = true, revoked = false;
  let document: unknown;
  const failing: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.ok(url.startsWith(api));
    const route = url.slice(api.length);
    const h = new Headers(init.headers);
    assert.equal(h.get("x-flatclaw-account"), "member");
    assert.equal(h.get("x-flatclaw-agent"), "agent");
    assert.ok(!h.has("authorization"));
    assert.equal(init.credentials, "same-origin");
    assert.equal(init.mode, "same-origin");
    assert.equal(init.cache, "no-store");
    assert.equal(init.redirect, "error");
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
      return Response.json({ workspaceId: workspace, modelSources: { demo: "primary" }, instructions: "Assigned policy", config: {
        model: "flatclaw/demo", provider: { flatclaw: { models: { demo: { name: "Demo", tool_call: true } } } },
        mcp: { ...(service && { [service]: { enabled: true } }), disabled: { enabled: false } },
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
    assert.equal(route, `mcp/${service}`);
    assert.equal(init.method, "POST");
    assert.equal(h.get("accept"), "application/json, text/event-stream");
    const { jsonrpc, id, method, params } = JSON.parse(String(init.body));
    assert.equal(jsonrpc, "2.0");
    if (catalog) {
      if (method === "tools/list") return Response.json({ jsonrpc, id, result: { tools: catalog() } });
      assert.equal(method, "tools/call");
      calls.push(params);
      const problem = failing.shift();
      if (problem !== undefined) return Response.json({ jsonrpc, id, result: { isError: true, content: [{ type: "text", text: problem }] } });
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
  const send = (attachments: File[] = [], tools = true) => runTurn(gateway, gateway.defaultModel, [], "Test", attachments.map(file => ({ file, source: "Local files" })), lifetime.signal, {
    consent: async review => { reviews.push(review); return allow && ui.beforeDecision(review); },
    progress() {}, status() {}, changed() { ui.changes++; }, isDirty: () => ui.dirty, automaticReads: ui.automaticReads,
  }, tools);
  return { gateway, requests, reviews, prompts, send, lifetime, ui, calls, setCatalog(list: () => object[]) { catalog = list; },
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
