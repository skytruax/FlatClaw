import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import plugin from "../../local-packages/claude-code/index.mjs";
import { createLocalSession, promptFor } from "../../local-packages/claude-code/turn.mjs";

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

test("only recent text and the enabled memory index travel with the question", () => {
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

// This executable only accepts the expected calls, and never writes its input to disk.
const fixture = `#!${process.execPath}
const args = process.argv.slice(2);
if (process.env.ANTHROPIC_API_KEY || process.env.KILO_SERVER_PASSWORD || !args.includes('--safe-mode')) process.exit(2);
if (args.includes('status')) {
  console.log(JSON.stringify({loggedIn:true,authMethod:'claude.ai',apiProvider:'firstParty',subscriptionType:'max'}));
} else {
  if (!args.includes('--print') || !args.includes('--no-session-persistence') || !args.includes('--model') ||
      args[args.indexOf('--tools')+1] !== '' || !args.includes('--strict-mcp-config') || args.includes('Which color?')) process.exit(3);
  const input = require('node:fs').readFileSync(0,'utf8');
  const model = args[args.indexOf('--model')+1];
  const effort = args.includes('--effort') && args[args.indexOf('--effort')+1];
  const result = [model, effort, input.includes('Which color?') && 'violet', input.includes('Jasper') && 'memory',
    input.includes('"role":"assistant"') && 'history'].filter(Boolean).join(' ');
  console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,result,modelUsage:{['claude-'+model+'-5-2']:{}},usage:{input_tokens:7,output_tokens:2}}));
}`;

test("FlatCode lists the provider and switches models in normal chat with memory on and off", {
  skip: !process.env.FLATCODE_TEST_ENGINE || process.platform === "win32", timeout: 60000,
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), "claude-code-"));
  const cwd = join(dir, "workspace");
  const pkg = "flatcode/local-packages/claude-code";
  await cp(join(root, pkg), join(cwd, pkg), { recursive: true });
  await writeFile(join(cwd, "kilo.jsonc"), JSON.stringify({ plugin: [`./${pkg}/index.mjs`] }));
  await writeFile(join(cwd, "kilo.json"), JSON.stringify({ disabled_providers: ["kilo"], command: { example: { template: "example" } } }));
  await writeFile(join(dir, "claude"), fixture, { mode: 0o700 });
  const password = randomUUID();
  const server = spawn(resolve(process.env.FLATCODE_TEST_ENGINE), ["serve", "--hostname", "127.0.0.1", "--port", "0"], {
    cwd, stdio: ["ignore", "pipe", "inherit"], env: {
      HOME: dir, PATH: `${dir}:/usr/bin:/bin`, KILO_DB: join(dir, "sessions.db"), KILO_TELEMETRY_LEVEL: "off",
      KILO_DISABLE_MODELS_FETCH: "1", KILO_DISABLE_AUTOUPDATE: "1", KILO_DISABLE_SHARE: "1", KILO_DISABLE_SESSION_INGEST: "1",
      KILO_API_URL: "http://127.0.0.1:9", npm_config_registry: "http://127.0.0.1:9", KILO_SERVER_PASSWORD: password,
      BUN_CONFIG_REGISTRY: "http://127.0.0.1:9", npm_config_fetch_retries: "0",
      KILO_SERVER_USERNAME: "fixture", ANTHROPIC_API_KEY: "fixture-only",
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
  assert.deepEqual(Object.keys(provider.models).sort(), ["fable", "haiku", "opus", "sonnet"]);
  assert.ok(provider.models.fable.variants.max);
  assert.deepEqual((await request("GET", "/provider/auth"))["claude-code"], []);
  await post("/memory/enable");
  await post("/memory/remember", { text: "The example project builds with Jasper." });
  const session = await post("/session", {});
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
  assert.equal(await ask(session.id, "fable", "Which color?", "max"), "fable max violet memory");
  assert.equal(await ask(session.id, "opus", "Why?", "high", "ask"), "opus high violet memory history");
  assert.equal(await ask(session.id, "sonnet", "Continue"), "sonnet violet memory history");
  await post("/memory/disable");
  assert.equal(await ask((await post("/session", {})).id, "haiku", "Why?"), "haiku");
  for (const [cli, message] of [
    [fixture.replace("authMethod:'claude.ai'", "authMethod:'apiKey'"), /claude auth login/],
    [fixture.replace("'claude-'+model+'-5-2'", "'claude-sonnet-5'"), /did not confirm Claude Fable/],
  ]) {
    await writeFile(join(dir, "claude"), cli);
    const { id } = await post("/session", {});
    const { info } = await send(id, "fable", "Which color?");
    assert.match(JSON.stringify(info.error), message);
  }
});
