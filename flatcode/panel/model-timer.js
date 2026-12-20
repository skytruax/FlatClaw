"use strict";

// One scheduler per extension host. Closing Settings or switching chats must not move the deadline.
const same = (a, b) => a.providerID === b.providerID && a.modelID === b.modelID;
const strict = { throwOnError: true };

exports.create = ({ client, managed, notify }) => {
  const pages = new Map(), jobs = new Map(), picks = new Map();

  function sessions() {
    const list = new Map();
    for (const { chat } of pages.values()) if (chat) list.set(chat.id, chat);
    return list;
  }

  function refresh() {
    const chats = sessions();
    for (const [id, job] of jobs) if (!chats.has(id)) chats.set(id, job.chat);
    for (const [page, view] of pages) {
      if (!view.settings) continue;
      void page.postMessage({ type: "flatcodeTimerState", chats: [...chats.values()].map((chat) => {
        const job = jobs.get(chat.id);
        return { ...chat, timer: job && { at: job.at, name: job.target.name, handoff: job.handoff } };
      }) });
    }
  }

  // Resolve the directory from the session, not the currently focused project. Never send SDK
  // provider objects (which can include keys and endpoint options) to a webview.
  async function catalog(id) {
    const sdk = client();
    const { data: session } = await sdk.session.get({ sessionID: id }, strict);
    if (session.id !== id || session.parentID || session.time?.archived) throw new Error("Session unavailable");
    const { data } = await sdk.provider.list({ directory: session.directory }, strict);
    const allowed = managed();
    const choices = [];
    for (const provider of data.all) {
      if (!data.connected.includes(provider.id) || ["kilo", "anaconda-desktop"].includes(provider.id)) continue;
      if (allowed && provider.id !== "flatclaw") continue;
      for (const [modelID, model] of Object.entries(provider.models)) {
        if (allowed && !Object.hasOwn(allowed, modelID)) continue;
        if (model.status === "deprecated" || model.capabilities?.output?.text === false) continue;
        choices.push({ providerID: provider.id, modelID, name: `${provider.name} / ${model.name || modelID}`,
          tools: provider.id !== "claude-code" && model.capabilities?.toolcall !== false });
      }
    }
    return { sdk, session, choices };
  }

  function cancel(id) {
    clearTimeout(jobs.get(id)?.handle);
    jobs.delete(id);
  }

  async function fire(job) {
    const { chat, target, handoff } = job, { id } = chat;
    let sdk, session, status;
    try {
      const result = await catalog(id);
      sdk = result.sdk;
      session = result.session;
      const choice = result.choices.find((item) => same(target, item));
      if (!choice || (handoff && !choice.tools)) throw new Error("Target unavailable");
      if (handoff && !session.metadata?.["kilo.goal"]?.active) {
        status = (await sdk.session.status({ directory: session.directory }, strict)).data[id];
      }
    } catch {
      if (jobs.get(id) !== job) return;
      jobs.delete(id);
      refresh();
      notify(`Model timer: could not verify the session or ${target.name}. No switch made.`, true);
      return;
    }
    // An async lookup can finish after cancellation, replacement or window shutdown.
    if (jobs.get(id) !== job) return;
    jobs.delete(id);
    const model = { providerID: target.providerID, modelID: target.modelID };
    const pick = { type: "flatcodeTimerPick", id, ...model };
    // Keep a pending pick if the user has navigated away. Once acknowledged, subsequent
    // manual choices in this chat must win.
    const active = sessions().get(id);
    if (!active || !same(active, model)) picks.set(id, pick);
    else picks.delete(id);
    for (const [page, view] of pages) if (view.chat?.id === id) void page.postMessage(pick);
    refresh();
    if (status?.type !== "busy" || (session.model?.providerID === target.providerID && session.model.id === target.modelID)) {
      notify(`Model timer: ${target.name} selected for the next message.`);
      return;
    }
    // Use the background queue: it waits for the current step and never answers or
    // dismisses a user's question. Never abort, resume a stopped session or retry a send.
    const { directory, agent } = session;
    try {
      await sdk.session.promptAsync({ sessionID: id, directory, agent, model, parts: [{
        type: "text", synthetic: true, metadata: { background: true },
        text: "Scheduled model switch. Continue the current task from its latest progress, within the original instructions and permissions. If finished, do not start more work.",
      }] }, strict);
      notify(`Model timer: queued a continuation with ${target.name}.`);
    } catch {
      notify(`Model timer: ${target.name} selected, but the continuation could not be confirmed. Check the session.`, true);
    }
  }

  function arm(job) {
    const remaining = job.at - Date.now();
    if (remaining <= 0) return void fire(job);
    job.handle = setTimeout(() => arm(job), Math.min(remaining, 60_000));
  }

  function attach(page, owner) {
    const view = {};
    pages.set(page, view);
    const listener = page.onDidReceiveMessage(async (m) => {
      if (m?.type !== "flatcodeTimer" || !pages.has(page)) return;
      const { action, id } = m;
      if (action === "focus") {
        view.chat = typeof id === "string" && /^ses_[\w-]+$/.test(id)
          ? { id, title: m.title, providerID: m.providerID, modelID: m.modelID } : null;
        if (view.chat && picks.has(id)) {
          const pick = picks.get(id);
          if (same(pick, view.chat)) picks.delete(id);
          else void page.postMessage(pick);
        }
        refresh();
        return;
      }
      if (action === "list") { view.settings = true; refresh(); return; }
      if (!view.settings) return;
      const fail = (message) => page.postMessage({ type: "flatcodeTimerError", id, message });
      if (action === "cancel") { cancel(id); refresh(); return; }
      const chat = sessions().get(id) ?? jobs.get(id)?.chat;
      if (!chat) return fail("Open the session before setting a timer.");
      if (action === "models") {
        view.id = id;
        view.choices = [];
        try {
          const { choices } = await catalog(id);
          if (view.id !== id || !pages.has(page)) return;
          view.choices = choices;
          return page.postMessage({ type: "flatcodeTimerModels", id, choices });
        } catch {
          if (view.id !== id || !pages.has(page)) return;
          return fail("Could not load connected models for this session. Reopen Models to retry.");
        }
      }
      if (action !== "set") return;
      const target = view.id === id && view.choices.find((item) => same(item, m));
      if (!target || same(chat, target) || (m.handoff && !target.tools)) return fail("Choose a different, available model.");
      if (!Number.isSafeInteger(m.at) || m.at <= Date.now() || m.at > 8640000000000000) return fail("Choose a time in the future.");
      cancel(id);
      const job = { chat, target, at: m.at, handoff: m.handoff === true };
      jobs.set(id, job);
      arm(job);
      refresh();
    });
    owner.onDidDispose(() => { listener.dispose(); pages.delete(page); refresh(); });
  }

  return { attach, dispose() { for (const id of jobs.keys()) cancel(id); pages.clear(); picks.clear(); } };
};
