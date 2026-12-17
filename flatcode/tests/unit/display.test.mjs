import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { test } from "node:test";
const require = createRequire(import.meta.url);
const display = require("../../panel/display.js");
const tick = () => new Promise((resolve) => setImmediate(resolve));
const html = '<html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'nonce-test\' \'wasm-unsafe-eval\';"></head><body></body></html>';

test("display values are restricted to theme defaults, colors and known reasoning sizes", () => {
  assert.deepEqual(display._.clean({ text: "#a1B2c3", secondary: "", reasoning: "600" }), { text: "#a1B2c3", secondary: "", reasoning: "600" });
  for (const bad of [null, {}, { text: "red", secondary: "", reasoning: "" }, { text: "", secondary: "#123456", reasoning: "1000000" }, { text: "", secondary: "", reasoning: "120px" }]) assert.equal(display._.clean(bad), null);
  assert.deepEqual(display._.clean({ text: "", secondary: "", reasoning: "none" }).reasoning, "none");
});

test("the FlatCode page is injected under Kilo's CSP without unsafe string interpolation", () => {
  const made = display._.html(html, { text: "</script><script>bad()</script>", secondary: "", reasoning: "" });
  assert.match(made, /data-flatcode-display-bootstrap nonce="test"/);
  assert.ok(made.indexOf("data-flatcode-display-bootstrap") < made.indexOf("<body>"));
  assert.ok(!made.includes("</script><script>bad()</script>"));
  assert.ok(made.includes(readFileSync(require.resolve("../../panel/display-page.js"), "utf8")), "our script arrives as it was written");
  assert.equal(display._.html(made, {}), made, "setting the same enhanced HTML twice adds no duplicate script");
  assert.throws(() => display._.html("<html><head></head>", {}), /script nonce/);
});

test("display choices persist, reach every page, and other Kilo messages are untouched", async () => {
  const state = new Map(), errors = [], received = [], heard = [];
  const store = { get: (key) => state.get(key), update: async (key, value) => void state.set(key, value) };
  let hear, disposed;
  const webview = {
    get html() { return this.written; },
    set html(value) { this.written = value; },
    postMessage: (message) => { received.push(message); },
    onDidReceiveMessage: (listener) => { hear = listener; return { dispose() {} }; },
  };
  display.create(store, (text) => errors.push(text))(webview, { onDidDispose: (fn) => { disposed = fn; } });
  webview.html = html;
  assert.match(webview.written, /data-flatcode-display-bootstrap/);
  webview.onDidReceiveMessage((message) => heard.push(message));
  hear({ type: "flatcodeDisplayUpdate", colors: { text: "#112233", secondary: "#abcdef", reasoning: "360" } });
  await tick();
  assert.deepEqual(state.get("display"), { text: "#112233", secondary: "#abcdef", reasoning: "360" });
  assert.deepEqual(received.at(-1), { type: "flatcodeDisplayChanged", colors: state.get("display") });
  hear({ type: "updateConfig", config: {} });
  assert.deepEqual(heard, [{ type: "updateConfig", config: {} }]);
  hear({ type: "flatcodeDisplayUpdate", colors: { text: "url(evil)", secondary: "", reasoning: "" } });
  assert.equal(state.get("display").text, "#112233");
  assert.match(errors.at(-1), /invalid value/);
  disposed();
  hear({ type: "flatcodeDisplayUpdate", colors: { text: "", secondary: "", reasoning: "none" } });
  await tick();
  assert.equal(received.at(-1).type, "flatcodeDisplayError", "a disposed page receives no further broadcasts");
});
