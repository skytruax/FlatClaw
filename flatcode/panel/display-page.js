// Runs inside Kilo's webview. display.js injects this function before Kilo's scripts and passes the saved settings.
(initial, timer, profile) => {
  "use strict";
  // VS Code permits one acquisition per webview. Share the same API object with Kilo, whose scripts run after this one.
  const api = acquireVsCodeApi();
  globalThis.flatcodeProfile = profile;
  // Recreated panels may carry the previous profile's drafts and session IDs across window reloads.
  const vscode = { ...api,
    getState() {
      const saved = api.getState();
      if ((saved?.flatcodeProfile ?? "") !== profile) return undefined;
      return profile ? saved?.value : saved;
    },
    setState(value) { api.setState(profile ? { flatcodeProfile: profile, value } : value); return value; },
  };
  globalThis.acquireVsCodeApi = () => vscode;
  const mountTimer = timer(vscode);
  const colors = document.createElement("style"), reasoning = document.createElement("style");
  colors.dataset.flatcodeColors = "";
  reasoning.dataset.flatcodeReasoning = "";
  let state = { ...initial }, section;
  const selectors = {
    text: '[data-slot="text-part-body"] > [data-component="markdown"],[data-slot="text-part-body"] > [data-component="markdown"] :is(h1,h2,h3,h4,h5,h6,strong,b,th),[data-component="user-message"] [data-slot="user-message-text"]',
    secondary: '[data-component="reasoning-part"] [data-component="markdown"],[data-component="reasoning-part"] [data-component="markdown"] :is(strong,b)',
  };
  const apply = () => {
    // Scope colors to prose and reasoning. Global VS Code tokens would also recolor settings, tools and code.
    const colorCss = Object.entries(selectors).map(([key, selector]) => state[key] ? `${selector}{color:${state[key]} !important;}` : "").join("");
    // Assigning even identical text creates DOM mutations. Do not feed the observer below an endless stream of them.
    if (colors.textContent !== colorCss) colors.textContent = colorCss;
    let reasoningCss = "";
    if (state.reasoning) {
      const size = state.reasoning === "none" ? "none" : `${state.reasoning}px`;
      const mask = state.reasoning === "none" ? "mask-image:none !important;-webkit-mask-image:none !important;" : "";
      reasoningCss = `[data-slot="reasoning-content"]{max-height:${size} !important;overflow-y:auto !important;${mask}}`;
    }
    if (reasoning.textContent !== reasoningCss) reasoning.textContent = reasoningCss;
  };
  const attachStyles = () => {
    if (!colors.isConnected) document.head.append(colors, reasoning);
    apply();
  };

  const valid = (s) => s && ["text", "secondary"].every((key) => s[key] === "" || /^#[0-9a-f]{6}$/i.test(s[key])) && ["", "360", "600", "none"].includes(s.reasoning);
  const post = () => {
    if (!valid(state)) throw new Error("FlatCode refused an invalid display setting.");
    attachStyles();
    syncControls();
    vscode.postMessage({ type: "flatcodeDisplayUpdate", colors: state });
  };
  const hex = (value) => {
    if (/^#[0-9a-f]{6}$/i.test(value.trim())) return value.trim();
    const channels = value.match(/[\d.]+/g)?.slice(0, 3).map(Number);
    return channels?.length === 3 ? `#${channels.map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")}` : "#cccccc";
  };
  const defaultColor = (key) => {
    const styles = getComputedStyle(document.documentElement);
    return hex(styles.getPropertyValue(key === "text" ? "--text-strong" : "--text-weak") || getComputedStyle(document.body).color);
  };

  section = document.createElement("section");
  section.dataset.flatcodeDisplay = "";
  section.innerHTML = `
    <style>
      [data-flatcode-display]{padding:0 0 16px;margin:0 0 16px;border-bottom:1px solid var(--vscode-panel-border);color:var(--vscode-foreground)}
      [data-flatcode-display] h3{margin:0 0 12px;font-size:var(--kilo-font-size-15,15px)}
      [data-flatcode-display] .flatcode-row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:8px 0}
      [data-flatcode-display] .flatcode-label{flex:1;font-size:var(--kilo-font-size-13,13px)}
      [data-flatcode-display] small{display:block;margin-top:4px;color:var(--vscode-descriptionForeground);font-size:var(--kilo-font-size-12,12px)}
      [data-flatcode-display] .flatcode-control{display:flex;align-items:center;gap:8px;font-size:var(--kilo-font-size-12,12px)}
      [data-flatcode-display] input[type=color]{width:42px;height:28px;padding:2px;border:1px solid var(--vscode-input-border);background:var(--vscode-input-background)}
      [data-flatcode-display] select{max-width:180px;padding:5px;color:var(--vscode-dropdown-foreground);background:var(--vscode-dropdown-background);border:1px solid var(--vscode-dropdown-border)}
      [data-flatcode-display] [role=status]{margin:6px 0 0;color:var(--vscode-errorForeground)}
    </style>
    <h3>FlatCode appearance</h3>
    <div class="flatcode-row"><div class="flatcode-label">Chat text color<small>Assistant and user messages. Links and code keep their colors.</small></div><div class="flatcode-control"><input type="color" aria-label="Chat text color" data-color="text"><label><input type="checkbox" data-default="text"> Theme default</label></div></div>
    <div class="flatcode-row"><div class="flatcode-label">Reasoning text color<small>Muted text inside reasoning windows.</small></div><div class="flatcode-control"><input type="color" aria-label="Reasoning text color" data-color="secondary"><label><input type="checkbox" data-default="secondary"> Theme default</label></div></div>
    <div class="flatcode-row"><div class="flatcode-label">Reasoning window height<small>Automatic Preview windows are 120 px tall by default; expanded reasoning is normally uncapped.</small></div><div class="flatcode-control"><select aria-label="Reasoning window height" data-reasoning><option value="">Default height</option><option value="360">Tall (360 px)</option><option value="600">Extra tall (600 px)</option><option value="none">Full height</option></select></div></div>
    <p role="status"></p>`;
  const error = section.querySelector("[role=status]");
  function syncControls() {
    if (!section.isConnected) return;
    for (const key of ["text", "secondary"]) {
      const picker = section.querySelector(`[data-color="${key}"]`), automatic = section.querySelector(`[data-default="${key}"]`);
      automatic.checked = state[key] === "";
      picker.disabled = automatic.checked;
      picker.value = state[key] || defaultColor(key);
    }
    section.querySelector("[data-reasoning]").value = state.reasoning;
  }
  for (const key of ["text", "secondary"]) {
    const picker = section.querySelector(`[data-color="${key}"]`), automatic = section.querySelector(`[data-default="${key}"]`);
    automatic.addEventListener("change", () => { error.textContent = ""; state = { ...state, [key]: automatic.checked ? "" : picker.value }; post(); });
    picker.addEventListener("change", () => { error.textContent = ""; state = { ...state, [key]: picker.value }; post(); });
  }
  section.querySelector("[data-reasoning]").addEventListener("change", (event) => { error.textContent = ""; state = { ...state, reasoning: event.currentTarget.value }; post(); });

  const mount = () => {
    attachStyles();
    mountTimer();
    const tab = document.querySelector('[role="tab"][data-key="display"][aria-selected="true"],[role="tab"][data-key="display"][data-selected]');
    if (!tab) {
      // Display lives in a separate webview. Chat needs only the styles and message listener, not a document-wide observer.
      if (document.querySelector("textarea.prompt-input")) observer.disconnect();
      section.remove();
      return;
    }
    const label = (tab.textContent ?? "").trim();
    const title = [...document.querySelectorAll("h1,h2,h3")].find((h) => h !== section.querySelector("h3") && (h.textContent ?? "").trim() === label);
    if (!title?.parentElement) return;
    if (section.parentElement !== title.parentElement || section.previousElementSibling !== title) title.after(section);
    syncControls();
  };
  addEventListener("message", ({ data }) => {
    if (data?.type === "flatcodeDisplayChanged" && valid(data.colors)) { state = { ...data.colors }; attachStyles(); syncControls(); }
    if (data?.type === "flatcodeDisplayError") { error.textContent = data.message; }
  });
  const observer = new MutationObserver(mount);
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-selected", "data-selected"] });
  mount();
}
