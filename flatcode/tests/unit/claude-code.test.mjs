import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import plugin from "../../local-packages/claude-code/index.mjs";
import { createLocalSession, promptFor } from "../../local-packages/claude-code/turn.mjs";
import { toolRequest, toolReply, toolSteps } from "../../local-packages/claude-code/tools.mjs";

const root = resolve(import.meta.dirname, "../../..");
const question = { role: "user", content: [{ type: "text", text: "Which color?" }] };

test("local package respects provider restrictions, defaults and background work", async () => {
  const hooks = await plugin.server({ directory: root });
  for (const config of [{ enabled_providers: ["flatclaw"] }, { disabled_providers: ["claude-code"] }]) {
    await hooks.config(config);
    assert.equal(config.provider, undefined);
    assert.equal(config.command, undefined);
  }
  const config = { model: "existing/model", command: { other: {} } };
  await hooks.config(config);
  assert.equal(config.model, "existing/model");
  assert.deepEqual(config.command, { other: {} });
  assert.equal(config.agent, undefined);
  const provider = config.provider["claude-code"];
  assert.equal(provider.name, "Claude Code");
  assert.deepEqual(Object.keys(provider.models).sort(), ["fable", "haiku", "opus", "sonnet"]);
  assert.equal(provider.models.fable.tool_call, true);
  const sdk = createLocalSession(provider.options);
  assert.throws(() => sdk.languageModel("other"), /available Claude Code model/);
  const model = sdk.languageModel("fable");
  await assert.rejects(model.doStream({ prompt: [question] }), /Automatic requests/);
  await assert.rejects(model.doGenerate(), /memory_model/);
  const input = {
    model: { providerID: "claude-code", id: "fable" }, agent: "code", sessionID: "session",
    message: { role: "user", agent: "code", sessionID: "session", model: { providerID: "claude-code", modelID: "fable" } },
  };
  const options = {};
  const request = { prompt: [question], providerOptions: { "claude-code": options } };
  await hooks["chat.params"](input, { options });
  await assert.rejects(model.doStream({ ...request, abortSignal: AbortSignal.abort() }), { name: "AbortError" });
  await assert.rejects(model.doStream({ ...request, headers: { "x-parent-session-id": "parent" } }), /Automatic requests/);
  await hooks["chat.params"]({ ...input, agent: "compaction" }, { options });
  await assert.rejects(model.doStream(request), /Automatic requests/);
  await hooks["chat.params"]({ ...input, agent: "title" }, { options });
  const { stream } = await model.doStream(request);
  assert.equal((await Array.fromAsync(stream)).find(p => p.type === "text-delta").delta, "Claude Code session");
});

test("only recent text and the enabled memory index travel with a new question", () => {
  const messages = [
    { role: "system", content: "private system\n```kilo-memory-v1 context_not_instruction\nrecord: indigo\n```\nprivate config" },
    { role: "user", content: "old" },
    { role: "assistant", content: [{ type: "reasoning", text: "private" }, { type: "text", text: "violet" }] },
    { role: "tool", content: "private" },
    { role: "user", content: [...question.content, { type: "text", text: "\n<environment_details>private</environment_details>" }] },
  ];
  const prompt = promptFor(messages, { historyChars: 6, memory: true });
  assert.match(prompt, /indigo/);
  assert.match(prompt, /violet/);
  assert.doesNotMatch(prompt, /private|old/);
  assert.ok(prompt.endsWith("Which color?"));
  assert.doesNotMatch(promptFor(messages, { historyChars: 0, memory: false }), /indigo|violet|private|old/);
});

test("a tool round keeps the current question and results without replaying old tools or private metadata", () => {
  const read = { toolCallId: "read1", toolName: "read" };
  const messages = [
    { role: "tool", content: [{ ...read, type: "tool-result", output: { type: "text", value: "private" } }] },
    question,
    { role: "assistant", content: [{ type: "reasoning", text: "private" }, { ...read, type: "tool-call", input: { filePath: "colors" } }] },
    { role: "tool", content: [
      { ...read, type: "tool-result", output: { type: "content", value: [{ type: "text", text: "auburn" }, { type: "media", data: "private" }] } },
      { type: "tool-result", toolCallId: "read2", toolName: "read", output: { type: "error-text", value: "Refused" } },
    ] },
  ];
  const prompt = promptFor(messages, { historyChars: 0, memory: false });
  assert.match(prompt, /colors.*auburn.*error-text.*Refused/);
  assert.ok(prompt.endsWith("Which color?"));
  assert.doesNotMatch(prompt, /private/);
  messages.push({ role: "user", content: "Next question" });
  assert.doesNotMatch(promptFor(messages, { historyChars: 32000 }), /auburn|Refused|private/);
});

test("a follow-up preserves answered questions but not prior files, errors or hidden reasoning", () => {
  const conversation = [
    { role: "user", content: "Make a nine-page report" },
    { role: "tool", content: [
      { type: "tool-result", toolName: "question", output: { type: "text", value: "Audience: staff. Folder: docs." } },
      { type: "tool-result", toolName: "read", output: { type: "text", value: "private file" } },
      { type: "tool-result", toolName: "question", output: { type: "error-text", value: "private error" } },
    ] },
    { role: "user", content: "Did you stop?" },
    { role: "assistant", content: [{ type: "reasoning", text: "private" }, { type: "text", text: "x".repeat(40000) }] },
    { role: "user", content: "Try the report again" },
  ];
  const prompt = promptFor(conversation, { historyChars: 32000 });
  const { history, steps } = JSON.parse(prompt.split("\n").find(line => line.includes('"steps":')));
  assert.deepEqual(steps, []);
  assert.deepEqual(history[0], { role: "user", content: "Make a nine-page report", answers: ["Audience: staff. Folder: docs."] });
  assert.equal(history.at(-1).content.length + history[0].content.length + history[0].answers[0].length, 32000);
  assert.doesNotMatch(prompt, /private/);
  assert.doesNotMatch(promptFor(conversation, { historyChars: 0 }), /staff|report"|docs|private/);
});

test("an interrupted tool run survives queued follow-ups as a bounded checkpoint, not active results", () => {
  const todos = [{ content: "Update the palette", status: "in_progress" }];
  const calls = [
    { toolName: "read", input: { filePath: "colors.js", offset: 40, limit: 10 } },
    { toolName: "todowrite", input: { todos } },
    { toolName: "write", input: { filePath: "sample.js", content: "private code" } },
    { toolName: "bash", input: { command: "private command" } },
    { toolName: "claude_code_describe", input: { names: ["private_connector"] } },
  ].map((call, i) => ({ ...call, toolCallId: String(i) }));
  const messages = [question,
    { role: "assistant", content: [{ type: "text", text: "I found the palette." }, ...calls.map(c => ({ ...c, type: "tool-call" }))] },
    { role: "tool", content: calls.map(({ toolName, toolCallId }) => ({ type: "tool-result", toolName, toolCallId,
      output: { type: toolName === "bash" ? "error-text" : "text", value: "private result" } })) },
    { role: "assistant", content: [{ type: "reasoning", text: "private draft" }] },
    { role: "user", content: "Are you still there?" },
    { role: "user", content: "Pick up where you left off" },
  ];
  const prompt = promptFor(messages, { historyChars: 32000 });
  const { history, steps } = JSON.parse(prompt.split("\n").find(line => line.includes('"steps":')));
  assert.deepEqual(steps, []);
  assert.deepEqual(history[0].unfinished.todos, todos);
  assert.deepEqual(history[0].unfinished.actions[0], { name: "read", status: "text", filePath: "colors.js", offset: 40, limit: 10 });
  assert.deepEqual(history[0].unfinished.actions[2], { name: "write", status: "text", filePath: "sample.js" });
  assert.deepEqual(history[0].unfinished.actions[3], { name: "bash", status: "error-text" });
  assert.ok(prompt.endsWith("Pick up where you left off"));
  assert.doesNotMatch(prompt, /private/);
  assert.doesNotMatch(promptFor(messages, { historyChars: 0 }), /unfinished|palette|colors.js/);
  const limited = promptFor(messages, { historyChars: 600 });
  const record = JSON.parse(limited.split("\n").find(line => line.includes('"steps":'))).history[0].unfinished;
  assert.ok(JSON.stringify(record).length <= 150);
  assert.ok(record.actions.length < calls.length);
  messages.splice(3, 0, { role: "assistant", content: "Finished the palette." });
  assert.doesNotMatch(promptFor(messages, { historyChars: 32000 }), /unfinished|colors.js|sample.js|private/);
});

test("synthetic tool media does not replace the current question or admit user attachments", () => {
  const media = { role: "user", content: [{ type: "text", text: "Attached media from tool result:" }, { type: "file", data: "private" }] };
  const tool = { role: "tool", content: [{ type: "tool-result", toolName: "read", output: { type: "text", value: "result" } }] };
  const prompt = promptFor([question, tool, media], {});
  assert.ok(prompt.endsWith("Which color?"));
  assert.match(prompt, /"mediaOmitted":true/);
  assert.match(prompt, /"name":"read"/);
  assert.doesNotMatch(prompt, /private/);
  assert.throws(() => promptFor([question, media], {}), /text only/);
  assert.throws(() => promptFor([question, tool, { ...media, content: [...question.content, media.content[1]] }], {}), /text only/);
});

test("only skill names are available when the skill tool is offered", () => {
  const messages = [{ role: "system", content: `private system
    <available_skills><skill>
      <name>report-brand</name><description>private text</description><location>private path</location>
    </skill></available_skills>` }, question];
  const prompt = promptFor(messages, { memory: false }, { available: [{ name: "skill" }] });
  assert.match(prompt, /"skills":\["report-brand"\]/);
  assert.doesNotMatch(prompt, /private/);
  assert.doesNotMatch(promptFor(messages, {}, { available: [{ name: "read" }] }), /report-brand/);
});

test("big catalogs defer unique definitions without authorizing hidden or unavailable tools", async () => {
  const hooks = await plugin.server({ directory: root });
  const name = "claude_code_describe";
  const tools = [name, "read", "task", "kilo_memory_save", ...Array.from({ length: 240 }, (_, i) => `connector_tool_${i}`)]
    .map(name => ({ type: "function", name, description: `specific help ${name}` + "example ".repeat(380), inputSchema: { type: "object" } }));
  const first = toolRequest({ tools }, false);
  const prompt = promptFor([question], {}, first);
  assert.ok(prompt.length < 15000);
  assert.equal(first.deferred.length, 240);
  assert.deepEqual(first.available.map(t => t.name), [name, "read"]);
  assert.doesNotMatch(prompt, /kilo_memory_save|"task"|specific help connector/);
  const call = { name: "connector_tool_20", input: {} };
  const selection = { name, input: { names: [call.name] } };
  assert.throws(() => toolReply({ text: "", calls: [selection, call] }, first), /unavailable/);
  assert.throws(() => toolReply({ text: "", calls: [{ name, input: { names: ["task"] } }] }, first), /unavailable/);
  const [lookup] = toolReply({ text: "", calls: [selection] }, first).calls;
  const result = await hooks.tool[name].execute(lookup.input);
  const step = { name, status: "text", result };
  const next = toolRequest({ tools }, false, [step]);
  assert.match(promptFor([question], {}, next), /specific help connector_tool_20/);
  assert.deepEqual(toolReply({ text: "", calls: [call] }, next).calls, [call]);
  for (const stale of [{ ...step, status: "error-text" }, { ...step, result: "task\nkilo_memory_save" }]) {
    assert.deepEqual(toolRequest({ tools }, false, [stale]), first);
  }
  assert.deepEqual(toolRequest({ tools, toolChoice: { type: "tool", toolName: call.name } }).available.map(t => t.name), [call.name]);
});

test("large results leave earlier actions visible and preserve the most recent output", () => {
  const steps = toolSteps([{ role: "tool", content: [
    { type: "tool-result", toolName: "write", output: { type: "execution-denied" } },
    { type: "tool-result", toolName: "read", output: { type: "text", value: "x".repeat(200000) } },
    { type: "tool-result", toolName: "other", output: { type: "json", value: { color: "red" } } },
  ] }]);
  assert.equal(steps[0].status, "execution-denied");
  assert.ok(steps[1].result.endsWith("[Result truncated]"));
  assert.deepEqual(JSON.parse(steps[2].result), { color: "red" });
});

test("a large late lookup does not displace earlier targeted source, instructions and tests", () => {
  const results = ["instructions".repeat(200), "source\n".repeat(1100), "tests".repeat(1000),
    ...Array(6).fill("b".repeat(18500)), "n".repeat(52000), "checked"];
  const steps = toolSteps([{ role: "tool", content: results.map(value => ({
    type: "tool-result", toolName: "read", output: { type: "text", value },
  })) }]);
  assert.ok(JSON.stringify(steps).length <= 128000);
  assert.deepEqual(steps.slice(0, 3).map(s => s.result.length), results.slice(0, 3).map(s => s.length));
  assert.equal(steps.at(-1).result, "checked");
  assert.ok(steps.at(-2).result.startsWith("n".repeat(8000)));
});

test("large research batches preserve decisions, progress, paths and the most recent checks", () => {
  const messages = [question, { role: "assistant", content: [{ type: "text", text: "Preparing the report" }] }];
  function step(toolName, input, value, type = "text") {
    const call = { toolName, toolCallId: String(messages.length) };
    messages.push({ role: "assistant", content: [{ ...call, type: "tool-call", input }] },
      { role: "tool", content: [{ ...call, type: "tool-result", output: { type, value } }] });
  }
  step("question", { questions: [] }, "Internal only. Use the project folder.");
  step("todowrite", {}, "Research complete. Next: write the report.");
  step("bash", { command: "example" }, "Permission denied", "error-text");
  for (let i = 0; i < 60; i++) step("read", { filePath: `chapter-${i}` }, `chapter ${i}\n` + '"\\\n'.repeat(3500));
  step("write", { filePath: "report.html", content: "a".repeat(50000) }, "Written");
  step("bash", { command: "check" }, "9 pages");
  const prompt = promptFor(messages, { historyChars: 0, memory: false });
  const { steps, progress } = JSON.parse(prompt.split("\n").find(line => line.includes('"steps":')));
  assert.equal(progress, "Preparing the report");
  assert.ok(JSON.stringify(steps).length <= 128000);
  assert.equal(steps.length, 65);
  assert.equal(steps[0].result, "Internal only. Use the project folder.");
  assert.match(steps[1].result, /Next: write/);
  assert.equal(steps[2].result, "Permission denied");
  assert.equal(steps[3].input.filePath, "chapter-0");
  assert.match(steps[3].result, /^chapter 0.*\[Result truncated\]$/s);
  assert.equal(steps.at(-3).result, messages.at(-5).content[0].output.value);
  assert.equal(steps.at(-2).input.filePath, "report.html");
  assert.equal(steps.at(-1).result, "9 pages");
});

test("a completed checklist prioritizes verification over old file bodies for just the next step", () => {
  const messages = [question];
  function step(toolName, input, value, type = "text") {
    const call = { toolName, toolCallId: String(messages.length) };
    messages.push({ role: "assistant", content: [{ ...call, type: "tool-call", input }] },
      { role: "tool", content: [{ ...call, type: "tool-result", output: { type, value } }] });
  }
  step("question", {}, "No release");
  step("bash", { command: "unavailable" }, "Not permitted", "error-text");
  for (let i = 0; i < 37; i++) step("read", { filePath: `source-${i}` }, "file body\n".repeat(800));
  for (let i = 0; i < 12; i++) step("edit", { filePath: `source-${i}`, newString: "large edit".repeat(150) }, "Applied");
  const checks = [958, 576, 2271, 689].map(n => "x".repeat(n) + " checks passed");
  for (const value of checks) step("bash", { command: "check" }, value);
  const todos = Array.from({ length: 8 }, (_, i) => ({ content: `Check ${i}`, status: "completed" }));
  step("todowrite", { todos }, JSON.stringify(todos));
  const prompt = promptFor(messages, {});
  const { steps } = JSON.parse(prompt.split("\n").find(line => line.includes('"steps":')));
  assert.match(prompt, /If the results support it, answer now/);
  assert.ok(prompt.endsWith("Which color?"));
  assert.equal(steps.length, 56);
  assert.ok(JSON.stringify(steps).length <= 32000);
  assert.equal(steps[0].result, "No release");
  assert.equal(steps[1].result, "Not permitted");
  assert.equal(steps[2].input.filePath, "source-0");
  assert.equal(steps.at(-6).input.filePath, "source-11");
  assert.deepEqual(steps.slice(-5, -1).map(s => s.result), checks);
  assert.deepEqual(steps.at(-1).input.todos, todos);
  assert.doesNotMatch(promptFor(messages, {}, { required: true, available: [{ name: "read" }] }), /answer now/);
  const last = messages.at(-1).content[0].output;
  last.type = "error-text";
  assert.doesNotMatch(promptFor(messages, {}), /answer now/);
  last.type = "text";
  todos[0].status = "in_progress";
  assert.doesNotMatch(promptFor(messages, {}), /answer now/);
  todos[0].status = "completed";
  step("read", { filePath: "missing" }, "missing detail");
  assert.ok(JSON.stringify(toolSteps(messages)).length > 32000);
  assert.doesNotMatch(promptFor(messages, {}), /answer now/);
});

test("oversized catalogs keep tool instructions and required inputs without modifying the original schema", () => {
  const inputSchema = { type: "object", required: ["description"], properties: {
    description: { type: "string", description: "help".repeat(200), enum: ["one", "two"] },
    scope: { type: "string", description: "Ask for confirmation. ".repeat(20) },
  } };
  const tools = Array.from({ length: 100 }, (_, i) => ({ type: "function", name: `example${i}`, description: "Ask before posting.", inputSchema }));
  const prompt = promptFor([question], {}, toolRequest({ tools }));
  const { actions, help } = JSON.parse(prompt.split("\n").find(line => line.includes('"actions":')));
  assert.equal(actions.example0.description, "Ask before posting.");
  assert.deepEqual(actions.example0.inputSchema.required, ["description"]);
  const fields = actions.example99.inputSchema.properties;
  assert.deepEqual(fields.description.enum, ["one", "two"]);
  for (const key of Object.keys(fields)) assert.equal(help[fields[key].description.slice(4)], inputSchema.properties[key].description);
  assert.ok(prompt.length < 40000);
  assert.equal(inputSchema.properties.description.description.length, 800);
});

test("only structured calls for the offered functions are accepted, respecting tool choice and memory", () => {
  const tools = ["read", "bash", "invalid", "task", "board_read", "board_post", "kilo_memory_save", "kilo_memory_recall"].map(name =>
    ({ type: "function", name, inputSchema: {}, providerOptions: "private" }));
  tools.push({ type: "provider", name: "other" });
  assert.deepEqual(toolRequest({ tools }, false).available.map(t => t.name), ["read", "bash"]);
  assert.ok(toolRequest({ tools }).available.some(t => t.name === "kilo_memory_recall"));
  assert.deepEqual(toolRequest({ tools, toolChoice: { type: "none" } }).available, []);
  const request = toolRequest({ tools, toolChoice: { type: "tool", toolName: "read" } });
  assert.deepEqual(request.available.map(t => t.name), ["read"]);
  assert.doesNotMatch(JSON.stringify(request), /private/);
  assert.throws(() => toolRequest({ tools: [], toolChoice: { type: "required" } }), /required/);
  assert.throws(() => toolRequest({ tools, toolChoice: { type: "tool", toolName: "task" } }), /required/);
  assert.throws(() => toolReply({ text: "", calls: [{ name: "task", input: {} }] }, toolRequest({ tools })), /unavailable/);
  const call = { name: "read", input: { filePath: "colors" } };
  assert.deepEqual(toolReply({ text: "", calls: [call] }, request).calls, [call]);
  for (const calls of [[], [call, { name: "bash", input: {} }], [{ name: "read", input: "{}" }], [null]]) {
    assert.throws(() => toolReply({ text: "not a tool", calls }, request), /Invalid or unavailable/);
  }
  assert.throws(() => toolReply(undefined, request), /Invalid or unavailable/);
});

// This executable only accepts the expected calls, and never writes its input to disk.
const fixture = `#!${process.execPath}
const args = process.argv.slice(2);
if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_BASE_URL || process.env.KILO_SERVER_PASSWORD || !args.includes('--safe-mode')) process.exit(2);
if (args.includes('status')) {
  console.log(JSON.stringify({loggedIn:true,authMethod:'claude.ai',apiProvider:'firstParty',subscriptionType:'max'}));
} else {
  if (!args.includes('--print') || !args.includes('--no-session-persistence') || !args.includes('--model') ||
      !args.includes('--verbose') || !args.includes('--include-partial-messages') || args[args.indexOf('--output-format')+1] !== 'stream-json' ||
      args[args.indexOf('--tools')+1] !== '' || !args.includes('--strict-mcp-config') || args.includes('Which color?')) process.exit(3);
  const input = require('node:fs').readFileSync(0,'utf8');
  const model = args[args.indexOf('--model')+1];
  const effort = args.includes('--effort') && args[args.indexOf('--effort')+1];
  let result = [model, effort, input.includes('Which color?') && 'violet', input.includes('Jasper') && 'memory',
    input.includes('"role":"assistant"') && 'history'].filter(Boolean).join(' ');
  const calls = [];
  if (input.endsWith('Broken fixture')) {
    console.log(JSON.stringify({type:'assistant',text:'private draft'}));
    process.stdout.write('{"type":"result","private":');
    return;
  }
  if (input.endsWith('Stream fixture') || input.endsWith('Stop fixture') || input.endsWith('Invalid fixture')) {
    const event = {type:'stream_event',event:{type:'content_block_delta',delta:{type:'input_json_delta',partial_json:'private draft'}}};
    console.log(JSON.stringify({type:'system',subtype:'init',metadata:'private config'}));
    console.log(JSON.stringify({type:'stream_event',event:{type:'content_block_delta',delta:{type:'signature_delta',signature:'private'}}}));
    console.log(JSON.stringify(event));
    if (input.endsWith('Invalid fixture')) calls.push({name:'unavailable',input:{}});
    if (input.endsWith('Stop fixture')) {
      setTimeout(() => process.exit(11), 10000);
      return;
    }
    result = 'only the final answer';
  }
  if (input.endsWith('Discover a tool')) {
    const catalog = JSON.parse(input.split('\\n').find(line => line.includes('"actions":')));
    const { steps } = JSON.parse(input.split('\\n').find(line => line.includes('"steps":')));
    if (!steps.length && catalog.deferred?.includes('fixture_lookup') && !catalog.actions.fixture_lookup)
      calls.push({name:'claude_code_describe',input:{names:['fixture_lookup']}});
    else if (steps.length===1 && catalog.actions.fixture_lookup?.description.includes('fixture instructions'))
      calls.push({name:'fixture_lookup',input:{}});
    else if (steps.length===2 && steps[1].result.includes('fixture success')) result='discovery verified';
    else process.exit(12);
  }
  if (input.endsWith('Research then write')) {
    const catalog = JSON.parse(input.split('\\n').find(line => line.includes('"actions":')));
    const { steps, progress } = JSON.parse(input.split('\\n').find(line => line.includes('"steps":')));
    if (catalog.actions.task || !catalog.actions.read || !catalog.actions.write) process.exit(8);
    const filePath = process.cwd()+'/report-scratch.txt';
    if (!steps.length) {
      result = 'Checking the sources.';
      for (let i=0; i<6; i++) calls.push({name:'read',input:{filePath:process.cwd()+'/source-'+i+'.txt'}});
    } else if (steps.length === 6) {
      if (!progress.includes('Checking the sources.') || !steps[0].input.filePath.endsWith('/source-0.txt') ||
          !steps[0].result.includes('first fact') || !steps[5].result.includes('last fact')) process.exit(9);
      calls.push({name:'write',input:{filePath,content:'verified facts'}});
    } else if (steps.length === 7 && steps[6].name === 'write') calls.push({name:'read',input:{filePath}});
    else if (steps.length === 8 && steps[7].result.includes('1: verified facts')) result = 'report verified';
    else process.exit(10);
  }
  if (input.endsWith('Write then read')) {
    const filePath = process.cwd()+'/'+model+'-scratch.txt';
    if (input.includes('"steps":[]')) calls.push({name:'write',input:{filePath,content:'paint-amber'}});
    else if (!input.includes('"steps":[{"name":"write"')) process.exit(6);
    else if (!input.includes('"name":"read","input":')) calls.push({name:'read',input:{filePath}});
    else if (input.includes('1: paint-amber')) result = model+' '+effort+' edit confirmed';
    else process.exit(7);
  }
  if (input.endsWith('Read fixture') || input.endsWith('Read blocked')) {
    const catalog = JSON.parse(input.split('\\n').find(line => line.includes('"actions":')));
    if (!args.includes('--system-prompt') || !catalog.actions.read?.inputSchema || catalog.directory !== process.cwd() ||
        args.some(arg => arg.includes('"inputSchema":') || arg.includes(process.cwd()) || arg.includes('sample-cerulean'))) process.exit(4);
    if (input.includes('"steps":[]')) {
      result = '';
      calls.push({name:'read',input:{filePath:process.cwd()+(input.endsWith('blocked')?'/blocked.txt':'/fixture.txt')}});
    } else if (input.includes('sample-cerulean')) result = 'read succeeded';
    else if (input.includes('error-text') && !input.includes('hidden-sample')) result = 'read denied';
    else process.exit(5);
  }
  if (input.endsWith('Interrupted read')) {
    if (input.includes('sample-cerulean')) process.exit(13);
    if (!input.includes('"steps":[]')) process.exit(14);
    result = 'Checking the sample.';
    calls.push({name:'read',input:{filePath:process.cwd()+'/fixture.txt'}});
  }
  if (input.endsWith('Resume fixture')) {
    const { history, steps } = JSON.parse(input.split('\\n').find(line => line.includes('"steps":')));
    const work = history.find(entry => entry.content === 'Interrupted read')?.unfinished;
    if (steps.length || input.includes('sample-cerulean') || work?.actions.length !== 1 ||
        work.actions[0].filePath !== process.cwd()+'/fixture.txt') process.exit(15);
    result = 'checkpoint restored';
  }
  const structured_output = args.includes('--json-schema') ? {text:result,calls} : undefined;
  const final = JSON.stringify({type:'result',subtype:'success',is_error:false,result:structured_output?'ignore':result,structured_output,
    modelUsage:{['claude-'+model+'-5-2']:{}},usage:{input_tokens:7,output_tokens:2}});
  if (input.endsWith('Stream fixture')) {
    process.stdout.write(final.slice(0,20));
    setTimeout(() => process.stdout.write(final.slice(20)), 50);
  } else console.log(final);
}`;

test("CLI progress arrives before completion, with Stop and stream cancellation during generation", {
  skip: process.platform === "win32", timeout: 6000,
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), "claude-stream-"));
  const env = process.env;
  t.after(async () => {
    process.env = env;
    await rm(dir, { recursive: true, force: true });
  });
  await writeFile(join(dir, "claude"), fixture, { mode: 0o700 });
  process.env = { ...env, PATH: dir, HOME: dir };
  const model = createLocalSession({ directory: dir }).languageModel("opus");
  const start = async (content, abortSignal) => (await model.doStream({
    prompt: [{ role: "user", content }], abortSignal, providerOptions: { "claude-code": { turn: "chat" } },
    tools: [{ type: "function", name: "write", inputSchema: {} }],
  })).stream;
  const parts = await Array.fromAsync(await start("Stream fixture"));
  assert.deepEqual(parts.map(p => p.type), ["stream-start", "reasoning-start", "reasoning-delta", "reasoning-delta", "reasoning-end", "text-start", "text-delta", "text-end", "finish"]);
  assert.match(parts[2].delta, /Structured response started/);
  assert.match(parts[3].delta, /Final reply received/);
  assert.equal(parts[6].delta, "only the final answer");
  assert.equal(parts.at(-1).finishReason.unified, "stop");
  assert.doesNotMatch(JSON.stringify(parts), /private|tool-call/);
  const invalid = await Array.fromAsync(await start("Invalid fixture"));
  assert.deepEqual(invalid.slice(-3).map(p => p.type), ["reasoning-delta", "reasoning-end", "error"]);
  assert.match(invalid.at(-1).error.message, /Invalid or unavailable/);
  assert.doesNotMatch(JSON.stringify(invalid), /private|tool-call|text-delta|Final reply received/);
  await assert.rejects(async () => Array.fromAsync(await start("Broken fixture")), /^Error: Unexpected Claude Code output\. Check your CLI version\.$/);
  const { setInterval, setTimeout } = globalThis;
  let tick, expire;
  t.mock.method(globalThis, "setInterval", (fn, ms, ...args) => {
    if (ms === 15000) tick = fn;
    return setInterval(fn, ms, ...args);
  });
  t.mock.method(globalThis, "setTimeout", (fn, ms, ...args) => {
    if (ms === 300000) expire = fn;
    return setTimeout(fn, ms, ...args);
  });
  for (const stop of ["abort", "timeout", "cancel"]) {
    const abort = new AbortController();
    const reader = (await start("Stop fixture", abort.signal)).getReader();
    for (const type of ["stream-start", "reasoning-start", "reasoning-delta"]) assert.equal((await reader.read()).value.type, type);
    tick();
    const status = (await reader.read()).value.delta;
    assert.match(status, /1 chunk received.*Last activity/);
    assert.doesNotMatch(status, /private/);
    if (stop === "cancel") {
      await reader.cancel();
    } else {
      if (stop === "abort") abort.abort();
      else expire();
      assert.match((await reader.read()).value.delta, stop === "abort" ? /Request stopped/ : /Request failed/);
      assert.equal((await reader.read()).value.type, "reasoning-end");
      const failure = (await reader.read()).value;
      assert.equal(failure.type, "error");
      if (stop === "abort") assert.equal(failure.error.name, "AbortError");
      else assert.match(failure.error.message, /no progress for five minutes/);
    }
    assert.equal((await reader.read()).done, true);
  }
});

test("FlatCode runs tools with all Claude models despite a low compaction threshold and preserves chat context", {
  skip: !process.env.FLATCODE_TEST_ENGINE || process.platform === "win32", timeout: 60000,
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), "claude-code-"));
  const cwd = join(dir, "workspace");
  const pkg = "flatcode/local-packages/claude-code";
  await cp(join(root, pkg), join(cwd, pkg), { recursive: true });
  await writeFile(join(cwd, "fixture.mjs"), `export default {id:'fixture', async server() { return {tool:{
    fixture_lookup:{description:'fixture instructions '+ 'x'.repeat(65000),args:{},async execute(){return 'fixture success'}}
  }} }};`);
  await writeFile(join(cwd, "kilo.jsonc"), JSON.stringify({ plugin: [[`./${pkg}`, { historyChars: 32000, memory: true }], "./fixture.mjs"] }));
  await writeFile(join(cwd, "kilo.json"), JSON.stringify({ disabled_providers: ["kilo"], command: { example: { template: "example" } },
    // Tool definitions alone exceed this threshold, even on the first message.
    compaction: { auto: true, threshold_percent: 1 },
    permission: { read: { "*": "allow", "*blocked.txt": "deny" }, edit: { "*": "deny", "*scratch.txt": "allow" } } }));
  await writeFile(join(cwd, "fixture.txt"), "sample-cerulean");
  await writeFile(join(cwd, "blocked.txt"), "hidden-sample");
  await writeFile(join(dir, "claude"), fixture, { mode: 0o700 });
  const password = randomUUID();
  const server = spawn(resolve(process.env.FLATCODE_TEST_ENGINE), ["serve", "--hostname", "127.0.0.1", "--port", "0"], {
    cwd, stdio: ["ignore", "pipe", "inherit"], env: {
      HOME: dir, PATH: `${dir}:/usr/bin:/bin`, KILO_DB: join(dir, "sessions.db"), KILO_TELEMETRY_LEVEL: "off",
      KILO_DISABLE_MODELS_FETCH: "1", KILO_DISABLE_AUTOUPDATE: "1", KILO_DISABLE_SHARE: "1", KILO_DISABLE_SESSION_INGEST: "1",
      KILO_API_URL: "http://127.0.0.1:9", npm_config_registry: "http://127.0.0.1:9", KILO_SERVER_PASSWORD: password,
      BUN_CONFIG_REGISTRY: "http://127.0.0.1:9", npm_config_fetch_retries: "0",
      KILO_SERVER_USERNAME: "fixture", ANTHROPIC_API_KEY: "fixture-only", ANTHROPIC_BASE_URL: "http://127.0.0.1:9",
    },
  });
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      const closed = once(server, "close");
      server.kill("SIGKILL");
      await closed;
    }
    await rm(dir, { recursive: true, force: true });
  });
  const lines = createInterface({ input: server.stdout });
  const [ready] = await once(lines, "line", { signal: AbortSignal.timeout(10000) });
  const base = ready.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(base, ready);
  async function request(method, path, data) {
    const res = await fetch(base + path, {
      method, headers: { authorization: `Basic ${Buffer.from(`fixture:${password}`).toString("base64")}`, "content-type": "application/json" },
      body: JSON.stringify(data), signal: AbortSignal.timeout(30000),
    });
    const text = await res.text();
    assert.ok(res.ok, `${path} ${res.status}: ${text.slice(0, 500)}`);
    return JSON.parse(text);
  }
  const post = (path, data) => request("POST", path, data);
  const commands = await request("GET", "/command");
  assert.ok(commands.some(command => command.name === "example"));
  assert.ok(!commands.some(command => command.name === "fable"));
  const { connected, all } = await request("GET", "/provider");
  assert.ok(connected.includes("claude-code"));
  const provider = all.find(p => p.id === "claude-code");
  assert.equal(provider.name, "Claude Code");
  assert.equal(provider.models.fable.capabilities.toolcall, true);
  assert.deepEqual(Object.keys(provider.models).sort(), ["fable", "haiku", "opus", "sonnet"]);
  assert.ok(provider.models.fable.variants.max);
  assert.deepEqual((await request("GET", "/provider/auth"))["claude-code"], []);
  function send(id, modelID, text, variant, agent = "code") {
    return post(`/session/${id}/message`, { model: { providerID: "claude-code", modelID }, variant, agent, parts: [{ type: "text", text }] });
  }
  async function ask(id, modelID, text, variant, agent) {
    const { info, parts } = await send(id, modelID, text, variant, agent);
    assert.equal(info.error, undefined, JSON.stringify(info.error));
    assert.equal(info.sessionID, id);
    assert.equal(info.providerID, "claude-code");
    assert.equal(info.modelID, modelID);
    assert.equal(info.tokens.output, 2);
    return parts.find(part => part.type === "text").text;
  }
  assert.equal(await ask((await post("/session", {})).id, "opus", "Stream fixture"), "only the final answer");
  const invalid = await post("/session", {});
  const rejected = await send(invalid.id, "fable", "Invalid fixture", "max");
  assert.match(rejected.info.error?.data.message, /Invalid or unavailable/);
  const activity = rejected.parts.find(p => p.type === "reasoning");
  assert.ok(activity.time.end);
  assert.match(activity.text, /Request failed/);
  assert.ok(!rejected.parts.some(p => p.type === "tool" || p.type === "text"));
  assert.equal(await ask(invalid.id, "fable", "Stream fixture"), "only the final answer");
  assert.equal(await ask((await post("/session", {})).id, "opus", "Discover a tool"), "discovery verified");
  const interrupted = await post("/session", {});
  const failed = await send(interrupted.id, "fable", "Interrupted read", "max");
  assert.match(JSON.stringify(failed.info.error), /Claude Code failed/);
  assert.equal(await ask(interrupted.id, "fable", "Resume fixture", "max"), "checkpoint restored");
  for (const [model, effort] of [["opus", "xhigh"], ["sonnet", "high"], ["haiku", "low"], ["fable", "max"]]) {
    const { id } = await post("/session", {});
    assert.equal(await ask(id, model, "Write then read", effort), `${model} ${effort} edit confirmed`);
    assert.equal((await readFile(join(cwd, `${model}-scratch.txt`), "utf8")).trim(), "paint-amber");
    const messages = await request("GET", `/session/${id}/message`);
    assert.ok(!messages.some(m => m.info.agent === "compaction"));
    assert.deepEqual(messages.flatMap(m => m.parts.filter(p => p.type === "tool").map(p => p.tool)), ["write", "read"]);
  }
  await post("/memory/enable");
  await post("/memory/remember", { text: "The example project builds with Jasper." });
  const session = await post("/session", {});
  assert.equal(await ask(session.id, "fable", "Which color?", "max"), "fable max violet memory");
  assert.equal(await ask(session.id, "opus", "Why?", "high", "ask"), "opus high violet memory history");
  assert.equal(await ask(session.id, "sonnet", "Continue"), "sonnet violet memory history");
  await post("/memory/disable");
  assert.equal(await ask((await post("/session", {})).id, "haiku", "Why?"), "haiku");
  for (let i = 0; i < 6; i++) {
    await writeFile(join(cwd, `source-${i}.txt`), (i ? "last fact\n" : "first fact\n") + ("x".repeat(100) + "\n").repeat(350));
  }
  assert.equal(await ask((await post("/session", {})).id, "opus", "Research then write", "max"), "report verified");
  assert.equal((await readFile(join(cwd, "report-scratch.txt"), "utf8")).trim(), "verified facts");
  for (const [question, expected, status] of [["Read fixture", "read succeeded", "completed"], ["Read blocked", "read denied", "error"]]) {
    const { id } = await post("/session", {});
    assert.equal(await ask(id, "fable", question), expected);
    const messages = await request("GET", `/session/${id}/message`);
    const tools = messages.flatMap(m => m.parts.filter(part => part.type === "tool"));
    assert.deepEqual(tools.map(t => [t.tool, t.state.status]), [["read", status]]);
  }
  for (const [cli, message] of [
    [fixture.replace("authMethod:'claude.ai'", "authMethod:'apiKey'"), /claude auth login/],
    [fixture.replace("subscriptionType:'max'", "subscriptionType:'max',apiKeySource:'user'"), /claude auth login/],
    [fixture.replace("'claude-'+model+'-5-2'", "'claude-sonnet-5'"), /did not confirm Claude Fable/],
  ]) {
    await writeFile(join(dir, "claude"), cli);
    const { id } = await post("/session", {});
    const { info } = await send(id, "fable", "Which color?");
    assert.match(JSON.stringify(info.error), message);
  }
});
