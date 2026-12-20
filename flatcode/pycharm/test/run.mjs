// node pycharm/test/run.mjs <plugin.zip> <host FlatCode engine> <PyCharm JBR directory>
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve, join } from "node:path";

const [zip, engine, runtime] = process.argv.slice(2).map(arg => resolve(arg));
const root = await mkdtemp(resolve(import.meta.dirname, "../../.work/pycharm/test-"));
const project = join(root, "test project");
let permitted = false;
let inspected = false;
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks));
  const message = { role: "assistant", content: "Test session" };
  const usage = { prompt_tokens: 10, completion_tokens: 4 };
  if (!body.stream) return res.end(JSON.stringify({choices: [{ index: 0, message, finish_reason: "stop" }], usage}));
  if (body.messages.at(-1).role === "tool") {
    const read = JSON.stringify(body.messages.at(-1).content).includes("fixture file contents");
    assert.ok(!read || permitted, "A denied file reached the model");
    inspected ||= read;
    message.content = read ? "Sample inspected" : "Request denied";
  } else if (body.tools?.some(t => t.function.name === "read")) {
    permitted = server.asked === true;
    server.asked = true;
    message.content = "";
    message.tool_calls = [{ index: 0, id: "sample", type: "function", function: { name: "read", arguments: JSON.stringify({filePath: join(project,"sample.py")}) } }];
  }
  res.writeHead(200, {"Content-Type": "text/event-stream"});
  for (const event of [
    {choices: [{ index: 0, delta: message, finish_reason: null }]},
    {choices: [{ index: 0, delta: {}, finish_reason: message.tool_calls ? "tool_calls" : "stop" }]},
    {choices: [], usage},
  ]) res.write(`data: ${JSON.stringify(event)}\n\n`);
  res.end("data: [DONE]\n\n");
});
try {
  await mkdir(project);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  await writeFile(join(project, "sample.py"), "print('fixture file contents')\n");
  await writeFile(join(project, "kilo.json"), JSON.stringify({
    provider: { fixture: { npm: "@ai-sdk/openai-compatible", name: "Fixture",
      options: { baseURL: `http://127.0.0.1:${server.address().port}/v1`, apiKey: "local" },
      models: { example: { name: "Example", limit: { context: 128000, output: 4096 } } } } },
  }));
  execFileSync("unzip", ["-q", zip, "FlatCode/lib/*", "-d", root]);
  const cp = `${root}/FlatCode/lib/*:${root}:${resolve(runtime, "../lib/*")}:${resolve(runtime, "../lib/modules/*")}`;
  execFileSync(join(runtime, "bin/javac"), ["-cp", cp, "-d", root, join(import.meta.dirname, "EngineTest.java")]);
  const child = spawn(join(runtime, "bin/java"), ["-ea", "-cp", cp, "org.flatclaw.flatcode.EngineTest", engine, project], {
    cwd: root, stdio: "inherit", env: { HOME: root, PATH: "/usr/bin:/bin" }, timeout: 65000,
  });
  const [code] = await once(child, "exit");
  assert.equal(code, 0);
  assert.ok(inspected, "The model must receive the approved file");
} finally {
  server.close();
  await rm(root, { recursive: true, force: true });
}
