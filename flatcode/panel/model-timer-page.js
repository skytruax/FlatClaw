// Loaded by the Display bootstrap in each webview, including the standalone Settings editor.
(vscode) => {
  "use strict";
  const post = (action, data) => vscode.postMessage({ type: "flatcodeTimer", action, ...data });
  // Agent Manager nests a second session provider for its sub-agent inspector.
  // Only the first provider reports the open chat. The inspector would report
  // "no chat", which ends the to-do check and hides the chat from the timer.
  let bound = false;
  globalThis.flatcodeSessionTimer = (session, effect, cleanup) => {
    if (bound) return;
    bound = true;
    let previous;
    effect(() => {
      const chat = session.currentSession();
      const id = chat && !chat.parentID ? chat.id : undefined;
      const model = id && session.selected(id);
      const reason = id && session.closeReason();
      const last = id && session.messages().at(-1);
      const next = { id, title: chat?.title, providerID: model?.providerID, modelID: model?.modelID,
        agent: id && session.selectedAgent(id), reply: last?.role === "assistant" ? last.id : undefined,
        stop: reason === "interrupted" || reason === "error" || (chat?.goal != null && chat.goal.status !== "complete") || !!chat?.revert,
        ready: reason === "completed" && !session.loading() && !session.submitting() && session.status() === "idle"
          && !session.inUseFor(id) && !session.scopedSuggestions(id).length && last?.role === "assistant" };
      // Do not forward message contents or every streaming delta to the scheduler.
      if (previous && Object.keys(next).every((key) => previous[key] === next[key])) return;
      previous = next;
      post("focus", next);
    });
    const pick = ({ data }) => {
      if (data?.type !== "flatcodeTimerPick" || session.currentSessionID() !== data.id) return;
      session.setSessionModel(data.id, data.providerID, data.modelID);
    };
    addEventListener("message", pick);
    cleanup(() => { bound = false; removeEventListener("message", pick); post("focus"); });
  };

  let section;
  function controls() {
    const root = document.createElement("section");
    root.dataset.flatcodeTimer = "";
    root.innerHTML = `
      <style>
        [data-flatcode-timer]{margin:0 0 20px;padding:14px;border:1px solid var(--vscode-panel-border);border-radius:6px;font-size:var(--kilo-font-size-13,13px);color:var(--vscode-foreground)}
        [data-flatcode-timer] h3{margin:0 0 6px;font-size:var(--kilo-font-size-15,15px)}
        [data-flatcode-timer] p{margin:4px 0;line-height:1.45;color:var(--vscode-descriptionForeground);overflow-wrap:anywhere}
        [data-flatcode-timer] .timer-row{display:flex;flex-wrap:wrap;gap:10px;margin:12px 0;align-items:end}
        [data-flatcode-timer] .timer-row label{flex:1 1 180px;min-width:0}
        [data-flatcode-timer] :is(select,input:not([type=checkbox])){display:block;width:100%;height:30px;box-sizing:border-box;margin-top:5px;padding:4px 6px;border:1px solid var(--vscode-dropdown-border,transparent);border-radius:3px;background:var(--vscode-dropdown-background);color:var(--vscode-dropdown-foreground);font:inherit}
        [data-flatcode-timer] button{padding:6px 12px;border:0;border-radius:3px;cursor:pointer;background:var(--vscode-button-background);color:var(--vscode-button-foreground);font:inherit}
        [data-flatcode-timer] button:hover{background:var(--vscode-button-hoverBackground)}
        [data-flatcode-timer] button[type=button]{color:var(--vscode-button-secondaryForeground);background:var(--vscode-button-secondaryBackground)}
        [data-flatcode-timer] :disabled{opacity:.55;cursor:default}
        [data-flatcode-timer] :focus-visible{outline:1px solid var(--vscode-focusBorder);outline-offset:2px}
        [data-flatcode-timer] [role=status]{color:var(--vscode-foreground)}
        [data-flatcode-timer] [role=alert]{color:var(--vscode-errorForeground)}
        [data-flatcode-timer] [hidden]{display:none!important}
      </style>
      <h3>Session model timer</h3>
      <p data-help>Loading open sessions...</p>
      <form hidden>
        <div class="timer-row">
          <label>Session<select name="chat"></select></label>
        </div>
        <p data-current></p>
        <label><input name="watch" type="checkbox"> Continue unfinished to-dos</label>
        <p>Waits for a checklist and a finished reply. Checks every 15 seconds for up to an hour. Up to three reminders can use model credits. Stops when the list clears or progress stalls. Stop, closing the chat or changing models cancels the watch. No model switch required.</p>
        <div class="timer-row">
          <label>Switch to<select name="target" required></select></label>
          <label>When<select name="mode"><option value="after">After a delay</option><option value="at">At a local time</option></select></label>
          <label>Minutes<input name="minutes" type="number" min="1" step="1" value="30" required></label>
          <label hidden>Local date and time<input name="time" type="datetime-local" step="1" disabled required></label>
        </div>
        <label><input name="handoff" type="checkbox"> Continue a running task</label>
        <p data-note></p>
        <div class="timer-row"><button type="submit">Set timer</button><button type="button" hidden>Cancel timer</button></div>
        <p role="status"></p><p role="alert"></p>
      </form>`;
    const find = (selector) => root.querySelector(selector);
    const form = find("form"), { chat, target, mode, minutes, time, handoff, watch } = form.elements;
    const set = find("[type=submit]"), cancel = find("[type=button]"), error = find("[role=alert]");
    let chats = [], models = [];
    const current = () => chats.find((item) => item.id === chat.value);
    const selected = () => models.find((item) => key(item) === target.value);
    const key = (item) => JSON.stringify([item.providerID, item.modelID]);
    function update() {
      const active = current(), option = selected();
      set.disabled = !option || key(active) === key(option);
      handoff.disabled = !option?.tools;
      if (handoff.disabled) handoff.checked = false;
      find("[data-note]").textContent = option && !option.tools
        ? "This model has no coding tools. It can answer your next message but cannot take over a running task."
        : "If busy, queue one follow-up after the current step. This can use credits and share conversation history with the new provider. Idle chats and active goals only change the next message.";
    }
    function render() {
      const active = current();
      renderHelp(active);
      if (!active) return;
      const { timer } = active;
      const model = models.find((item) => key(item) === key(active));
      watch.checked = active.watching;
      watch.disabled = !active.watching && !model?.tools;
      find("[data-current]").textContent = `Current model: ${model?.name ?? (active.modelID ? `${active.providerID} / ${active.modelID}` : "Not selected")}`;
      set.textContent = timer ? "Replace timer" : "Set timer";
      cancel.hidden = !timer;
      find("[role=status]").textContent = timer ? `Scheduled: ${timer.name} at ${new Date(timer.at).toLocaleString()}${timer.handoff ? " (continue if busy)" : ""}.` : "";
      update();
    }
    function renderHelp(active) {
      form.hidden = !active;
      find("[data-help]").textContent = active
        ? "Switch once in this session only. Keep this VS Code window open. Closing or reloading it cancels timers."
        : "Open a chat and send a message to schedule a model switch.";
    }
    function load() {
      error.textContent = "";
      models = [];
      target.replaceChildren(new Option("Loading models...", ""));
      handoff.checked = false;
      render();
      if (chat.value) post("models", { id: chat.value });
    }
    chat.onchange = load;
    watch.onchange = () => post("watch", { id: chat.value, enabled: watch.checked });
    target.onchange = () => { error.textContent = ""; handoff.checked = false; update(); };
    mode.onchange = () => {
      minutes.parentElement.hidden = minutes.disabled = mode.value === "at";
      time.parentElement.hidden = time.disabled = !minutes.disabled;
      if (!time.value) {
        const date = new Date(Date.now() + 30 * 60_000);
        time.value = new Date(+date - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
      }
    };
    form.onsubmit = (event) => {
      event.preventDefault();
      const option = selected();
      if (!option || set.disabled) return;
      const at = mode.value === "at" ? Date.parse(time.value) : Date.now() + minutes.valueAsNumber * 60_000;
      if (!(at > Date.now())) { error.textContent = "Choose a time in the future."; return; }
      error.textContent = "";
      post("set", { id: chat.value, at, providerID: option.providerID, modelID: option.modelID, handoff: handoff.checked });
    };
    cancel.onclick = () => { error.textContent = ""; post("cancel", { id: chat.value }); };
    addEventListener("message", ({ data }) => {
      if (!root.isConnected) return;
      if (data?.type === "flatcodeTimerState") {
        const id = chat.value;
        chats = data.chats;
        chat.replaceChildren(...chats.map((item) => new Option(`${item.title || "Chat"} (${item.id.slice(-6)})`, item.id)));
        if (chats.some((item) => item.id === id)) chat.value = id;
        if (chat.value !== id) load(); else render();
      } else if (data?.id === chat.value && data.type === "flatcodeTimerModels") {
        models = data.choices.sort((a, b) => a.name.localeCompare(b.name));
        target.replaceChildren(new Option(models.length ? "Choose a model" : "No connected models", ""),
          ...models.map((item) => new Option(item.name, key(item))));
        render();
      } else if (data?.id === chat.value && data.type === "flatcodeTimerError") error.textContent = data.message;
    });
    return { root, open() { chat.value = ""; post("list"); } };
  }
  return () => {
    const tab = document.querySelector('[role="tab"][data-key="models"]:is([aria-selected="true"],[data-selected])');
    if (!tab) { section?.root.remove(); return; }
    const title = [...document.querySelectorAll("h1,h2,h3")].find((h) => h.textContent.trim() === tab.textContent.trim());
    if (!title?.parentElement || section?.root.previousElementSibling === title) return;
    section ??= controls();
    title.after(section.root);
    section.open();
  };
}
