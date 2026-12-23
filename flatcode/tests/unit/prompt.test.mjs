import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { test } from "node:test";

const layer = fileURLToPath(new URL("../../layer/apply.py", import.meta.url));
const python = `import ast, json, re, sys
module = ast.parse(open(sys.argv[1], encoding="utf8").read())
function = next(node for node in module.body if isinstance(node, ast.FunctionDef) and node.name == (sys.argv[3] if len(sys.argv)>3 else "prompt_fast_path"))
scope = {"re": re, "found": {"prompt fast path": 0, "prompt sizing": 0, "native prompt": 0}}
exec(compile(ast.Module(body=[function], type_ignores=[]), "<layer-test>", "exec"), scope)
result = scope[function.name](sys.argv[2])
print(json.dumps({"result": result, "count": scope["found"]["prompt fast path"]}))`;

test("the prompt fast path skips only empty paste reconciliation", () => {
  const source = `
  const tracking = { pastes: [], saved: [], diffCalls: 0 };
  let pending;
  const span = () => false;
  const diff = (ranges, before, after) => { tracking.diffCalls++; return ranges; };
  const rebase = (ranges) => ranges;
  function reconcile(y) {
    let v=pending;pending=void 0;
    let x=v&&span(initial,y,v.start,v.end);if(y===initial)return;let w=x?rebase(t(),x.start,x.end,x.length):diff(t(),initial,y);initial=y,n(w);
  }
  const t = () => tracking.pastes;
  const n = (value) => { tracking.saved.push(value); };
  this.install = (value) => { initial = value; };
  this.pending = (value) => { pending = value; };
  this.states = () => ({ text: initial, ...tracking });
  var initial = "";`;
  const transformed = JSON.parse(execFileSync("python3", ["-c", python, layer, source], { encoding: "utf8" }));
  assert.equal(transformed.count, 1);
  const context = vm.createContext({}); vm.runInContext(transformed.result, context);
  context.install("abc"); context.pending(undefined); context.reconcile("abcd");
  assert.deepEqual(JSON.parse(JSON.stringify(context.states())), { text: "abcd", pastes: [], saved: [], diffCalls: 0 });
  const ranges = [{ id: 1, start: 0, end: 1, text: "a" }];
  context.install("a"); context.states().pastes.push(...ranges); context.pending({ start: 0, end: 0 });
  context.reconcile("ab");
  assert.equal(context.states().diffCalls, 1, "real collapsed-paste ranges still use the upstream diff");
  assert.equal(context.states().saved.length, 1);
});

test("native field sizing has a literal upstream fallback", () => {
  const source = `this.resize=()=>{E&&(E.style.height="auto",E.value&&(E.style.height=\`${"${Math.min(E.scrollHeight,200)}"}px\`))}`;
  const result = JSON.parse(execFileSync("python3", ["-c", python, layer, source], { encoding: "utf8" })).result;
  const supported = vm.createContext({ E: { style: {}, value: "text", scrollHeight: 360 }, CSS: { supports: () => true } });
  vm.runInContext(result, supported); supported.resize();
  assert.equal(supported.E.style.fieldSizing, "content");
  assert.equal(supported.E.style.height, "");
  const height = supported.E.scrollHeight; supported.E.scrollHeight = 160; supported.resize(); supported.E.scrollHeight = height;
  assert.equal(supported.E.style.height, "", "later inputs do not enter the forced height read/write branch");
  supported.E.value = ""; supported.resize();
  assert.equal(supported.E.style.height, "auto");
  assert.equal(supported.E.style.fieldSizing, "", "empty input uses Kilo's native placeholder sizing, not field-sizing");

  const fallback = vm.createContext({ E: { style: {}, value: "text", scrollHeight: 360 }, CSS: { supports: () => false } });
  vm.runInContext(result, fallback); fallback.resize();
  assert.equal(fallback.E.style.height, "200px");
  assert.equal(fallback.E.style.fieldSizing, "", "field sizing is left unset on the legacy path");
});

test("plain edits do not rebuild the mirror, read scroll position or write back the native value", () => {
  const source = `
    // class=prompt-input-highlight-overlay aria-hidden=true dir=auto></div><textarea class=prompt-input rows=1 dir=auto>
    const p = { pastes: () => chips, afterInput() {}, segments: () => ["mirror"] };
    let a,b; const history={reset(){}}, resize=()=>{}, sync=()=>scrolls++, get=()=>draft, paths=()=>new Set();
    this.input=()=>{p.afterInput(),a=null,b=null,resize(),sync(),history.reset(),paths()};
    this.mirror={get each(){return p.segments(get(),paths())},children:null};
    this.line={get when(){return get().endsWith(\`\n\`)}};
    const effect=fn=>this.refresh=fn, events=()=>{};
    this.bind=()=>{return (()=>{return effect(()=>area.value=get()),area})()};events(["beforeinput"]);`;
  const { result } = JSON.parse(execFileSync("python3", ["-c", python, layer, source, "native_prompt"], { encoding: "utf8" }));
  let writes = 0;
  const ctx = vm.createContext({ draft: "plain\n", chips: [], scrolls: 0, area: { get value() { return "plain\n"; }, set value(v) { writes++; } } });
  vm.runInContext(result, ctx);
  ctx.bind(); ctx.input(); ctx.refresh();
  assert.equal(ctx.mirror.each.length, 0);
  assert.equal(ctx.line.when, false);
  assert.equal(ctx.scrolls, 0);
  assert.equal(writes, 0);
  ctx.draft = "@terminal\n"; ctx.input(); ctx.refresh();
  assert.equal(ctx.mirror.each.length, 1);
  assert.equal(ctx.line.when, true);
  assert.equal(writes, 1);
  ctx.draft = "[Pasted ~10 lines]"; ctx.chips.push({ id: 1 }); ctx.input();
  assert.equal(ctx.mirror.each.length, 1);
  assert.equal(ctx.scrolls, 2);
});

test("typing yields stream frames but does not postpone the deadline or control messages", async () => {
  const source = `
    function queue(e,t=()=>!0){let n=[],r,a,i=()=>{r!==void 0&&typeof cancelAnimationFrame=="function"&&cancelAnimationFrame(r),a!==void 0&&clearTimeout(a),r=void 0,a=void 0},o=()=>{i(),n.length!==0&&e(n.splice(0))},s=()=>{if(r!==void 0||a!==void 0)return;let l=typeof document<"u"&&document.visibilityState==="hidden";typeof requestAnimationFrame=="function"&&!l&&(r=requestAnimationFrame(o)),a=setTimeout(o,l?0:100)};return{push(l){if(!t(l)){o(),e([l]);return}n.push(l),s()},flush:o,cancel(){i(),n.length=0},get size(){return n.length}}}
    const t={},u=()=>{},s="owner",key=(s,id,x,mode)=>[s,id,x,mode].join(":"),resource=(_,fetch)=>fetch;
    this.render=resource(()=>({projection:u(),streaming:t.streaming??!1}),async b=>{
      let y=b.key;return Promise.all(b.projection.blocks.map(async(v,x)=>{let w=y?\`\${y}:\${x}:\${v.mode}\`:void 0,k=key(s,b.key,x,v.mode);if(v.mode==="code")return "code";return "parse"}))});`;
  const { result } = JSON.parse(execFileSync("python3", ["-c", python, layer, source, "stream_updates"], { encoding: "utf8" }));
  let now = 1000, input, frame, timer;
  const ctx = vm.createContext({
    performance: { now: () => now }, document: { addEventListener(type, fn) { if (type === "input") input = fn; } },
    requestAnimationFrame(fn) { frame = fn; return 1; }, cancelAnimationFrame() { frame = undefined; },
    setTimeout(fn, ms) { timer = { fn, ms }; return 2; }, clearTimeout() { timer = undefined; },
  });
  vm.runInContext(result, ctx);
  const batches = [], queue = ctx.queue(items => batches.push([...items]), item => item !== "stop");
  const type = () => input({ target: { matches: selector => selector === "textarea.prompt-input" } });
  queue.push("a");
  const deadline = timer;
  type(); frame();
  now += 80; type(); queue.push("b");
  assert.equal(batches.length, 0);
  assert.equal(timer, deadline);
  assert.equal(timer.ms, 100);
  now += 20; timer.fn();
  queue.push("c"); queue.push("stop");
  assert.deepEqual(batches, [["a", "b"], ["c"], ["stop"]]);
  assert.equal(timer, undefined);
  now += 200; queue.push("d"); frame();
  assert.deepEqual(batches.at(-1), ["d"]);
  ctx.document.visibilityState = "hidden";
  queue.push("e"); assert.equal(timer.ms, 0); queue.cancel();
  assert.equal(timer, undefined);
  assert.equal(queue.size, 0);

  const old = { key: "owner:one:0:full", mode: "full", raw: "done" };
  const render = async (block, key = "one") => (await ctx.render({ key, projection: { blocks: [block] } }, { value: { blocks: [old] } }))[0];
  assert.equal(await render({ ...old }), old);
  assert.equal(await render({ ...old, raw: "changed" }), "parse");
  assert.equal(await render(old, "other"), "parse");
  assert.equal(await render({ ...old, mode: "live" }), "parse");
  assert.equal(await render({ ...old, mode: "code" }), "code");
});

test("finished prose is reused whatever short names the minifier gave the renderer", async () => {
  // One build named the index k and the key C in Agent Manager, and x and k in the chat.
  const queue = `function queue(e,t=()=>!0){let n=[],r,a,i=()=>{r!==void 0&&typeof cancelAnimationFrame=="function"&&cancelAnimationFrame(r),a!==void 0&&clearTimeout(a),r=void 0,a=void 0},o=()=>{i(),n.length!==0&&e(n.splice(0))},s=()=>{if(r!==void 0||a!==void 0)return;let l=typeof document<"u"&&document.visibilityState==="hidden";typeof requestAnimationFrame=="function"&&!l&&(r=requestAnimationFrame(o)),a=setTimeout(o,l?0:100)};return{push(l){if(!t(l)){o(),e([l]);return}n.push(l),s()},flush:o,cancel(){i(),n.length=0},get size(){return n.length}}}`;
  const renderer = (arg, item, index, key) => `${queue}
    const t={},u=()=>{},s="owner",XFe=(s,id,x,mode)=>[s,id,x,mode].join(":"),resource=(_,fetch)=>fetch;
    this.render=resource(()=>({projection:u(),streaming:t.streaming??!1}),async ${arg}=>{
      let y=${arg}.key;return Promise.all(${arg}.projection.blocks.map(async(${item},${index})=>{let x$=y?\`\${y}:\${${index}}:\${${item}.mode}\`:void 0,${key}=XFe(s,${arg}.key,${index},${item}.mode);if(${item}.mode==="code")return "code";return "parse"}))});`;
  const layered = (source) => JSON.parse(execFileSync("python3", ["-c", python, layer, source, "stream_updates"], { encoding: "utf8", stdio: "pipe" })).result;
  for (const names of [["b", "v", "k", "C"], ["$e", "n$", "x", "k"]]) {
    const ctx = vm.createContext({ performance: { now: () => 0 }, document: { addEventListener() {} } });
    vm.runInContext(layered(renderer(...names)), ctx);
    const old = { key: "owner:one:0:full", mode: "full", raw: "done" };
    const render = async (block) => (await ctx.render({ key: "one", projection: { blocks: [block] } }, { value: { blocks: [old] } }))[0];
    assert.equal(await render({ ...old }), old);
    assert.equal(await render({ ...old, raw: "changed" }), "parse");
    assert.equal(await render({ ...old, mode: "code" }), "code");
  }
  // A renderer that reads another value than the one this resource was given is not the one that was looked at.
  assert.throws(() => layered(renderer("b", "v", "k", "C").replace("b.projection.blocks.map", "c.projection.blocks.map")), /STOP: expected one streaming Markdown block renderer, found 0/);
  assert.throws(() => layered(renderer("b", "v", "k", "C").replace("async b=>{", "async(b)=>{")), /STOP: expected one streaming Markdown resource, found 0/);
});
