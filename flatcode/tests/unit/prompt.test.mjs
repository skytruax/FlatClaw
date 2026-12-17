import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { test } from "node:test";

const layer = fileURLToPath(new URL("../../layer/apply.py", import.meta.url));
const python = `import ast, json, re, sys
module = ast.parse(open(sys.argv[1], encoding="utf8").read())
function = next(node for node in module.body if isinstance(node, ast.FunctionDef) and node.name == "prompt_fast_path")
scope = {"re": re, "found": {"prompt fast path": 0, "prompt sizing": 0}}
exec(compile(ast.Module(body=[function], type_ignores=[]), "<layer-test>", "exec"), scope)
result = scope["prompt_fast_path"](sys.argv[2])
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
