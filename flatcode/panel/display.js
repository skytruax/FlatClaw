"use strict";
// FlatCode's additions to Kilo's Display page. The same webview seam as provider.js carries these small messages; no
// provider, model or FlatClaw server is involved. Kilo's own settings and storage are not changed.
const fs = require("fs");
const path = require("path");
const PAGE = fs.readFileSync(path.join(__dirname, "display-page.js"), "utf8");
const TIMER = fs.readFileSync(path.join(__dirname, "model-timer-page.js"), "utf8");
const KEY = "display", UPDATE = "flatcodeDisplayUpdate", CHANGED = "flatcodeDisplayChanged", ERROR = "flatcodeDisplayError";
const EMPTY = { text: "", secondary: "", reasoning: "" };

function clean(value) {
  if (!value || typeof value !== "object") return null;
  const next = {
    text: value.text,
    secondary: value.secondary,
    reasoning: value.reasoning,
  };
  if (!["text", "secondary"].every((key) => typeof next[key] === "string" && (next[key] === "" || /^#[0-9a-f]{6}$/i.test(next[key])))) return null;
  if (typeof next.reasoning !== "string" || !["", "360", "600", "none"].includes(next.reasoning)) return null;
  return next;
}
function saved(store) { return clean(store.get(KEY)) ?? { ...EMPTY }; }
function json(value) { return JSON.stringify(value).replaceAll("<", "\\u003c").replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029"); }

/** Adds our script ahead of Kilo's, using the nonce already present in Kilo's Content Security Policy. */
function html(source, colors, profile = "") {
  if (source.includes("data-flatcode-display-bootstrap")) return source;
  const nonce = /\bscript-src\s+[^;\"]*'nonce-([^']+)'/.exec(source)?.[1];
  if (!nonce || !source.includes("<head>")) throw new Error("Kilo's webview HTML has no recognizable script nonce and head element.");
  const script = `<script data-flatcode-display-bootstrap nonce="${nonce}">(${PAGE}\n)(${json(colors)}, ${TIMER}\n, ${json(profile)});</script>`;
  return source.replace("<head>", () => `<head>${script}`); // a function: in a text, "$&" and its like would be read as patterns
}

function descriptor(webview) {
  for (let object = webview; object; object = Object.getPrototypeOf(object)) {
    const found = Object.getOwnPropertyDescriptor(object, "html");
    if (found) return found;
  }
  throw new Error("Kilo's webview no longer has an html property.");
}

/**
 * @param {import("vscode").Memento} store
 * @param {(text: string) => void} say
 * @returns {(webview: import("vscode").Webview, owner: import("vscode").WebviewView | import("vscode").WebviewPanel) => void}
 */
exports.create = (store, say, profile) => {
  const pages = new Set();
  const fail = (webview, error) => {
    const message = `FlatCode could not save the Display settings: ${error.message}`;
    console.error("[FlatCode] Display settings:", error);
    say(message);
    void webview.postMessage({ type: ERROR, message });
  };
  function fromPage(webview, message) {
    if (message?.type !== UPDATE) return false;
    const next = clean(message.colors);
    if (!next) { fail(webview, new Error("the page sent an invalid value")); return true; }
    void store.update(KEY, next).then(() => {
      for (const page of pages) void page.postMessage({ type: CHANGED, colors: next });
    }).catch((error) => fail(webview, error));
    return true;
  }
  return (webview, owner) => {
    try {
      const original = descriptor(webview);
      if (!original.get || !original.set) throw new Error("Kilo's webview html property is not an accessor.");
      Object.defineProperty(webview, "html", {
        configurable: true,
        enumerable: original.enumerable,
        get() { return original.get.call(webview); },
        set(source) {
          let enhanced = source;
          try { enhanced = html(source, saved(store), profile); }
          catch (error) { console.error("[FlatCode] Display settings were not added:", error); say(`FlatCode could not add its Display settings: ${error.message}`); }
          original.set.call(webview, enhanced);
        },
      });
      const listen = webview.onDidReceiveMessage;
      webview.onDidReceiveMessage = (listener, self, disposables) => listen.call(webview, (message) => { if (!fromPage(webview, message)) listener.call(self, message); }, self, disposables);
      pages.add(webview);
      owner?.onDidDispose?.(() => pages.delete(webview));
    } catch (error) {
      console.error("[FlatCode] Display settings could not be installed:", error);
      say(`FlatCode could not install its Display settings: ${error.message}`);
    }
  };
};

// Exported only for the unit tests; production uses create above.
exports._ = { clean, html };
