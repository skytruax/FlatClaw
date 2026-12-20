"use strict";

const LEVELS = ["none", "low", "medium", "high", "xhigh", "max"];

// The store belongs to one authenticated account and workspace. A saved choice is never an entitlement.
exports.create = (store, session) => {
  const key = (id) => `reasoning.${id}`;
  const configured = () => session()?.managed?.providers === true && session().reasoning != null;
  function models() {
    const choices = [];
    if (!configured()) return choices;
    const { config, reasoning } = session();
    for (const [id, model] of Object.entries(config.provider.flatclaw.models)) {
      if (!Object.hasOwn(reasoning, id)) continue;
      const rule = reasoning[id];
      if (!Array.isArray(rule?.levels) || typeof rule.locked !== "boolean") continue;
      const levels = LEVELS.filter((level) => rule.levels.includes(level));
      if (!levels.length || (rule.locked && levels.length !== 1)) continue;
      const saved = store.get(key(id));
      const effort = !rule.locked && levels.includes(saved) ? saved : undefined;
      const fallback = levels.includes(rule.default) ? `Gateway default (${rule.default})` : "Gateway default";
      const current = rule.locked ? `Locked: ${levels[0]}` : effort ?? fallback;
      const label = model.name && model.name !== id ? `${model.name} (${id})` : id;
      choices.push({ id, label, description: current, levels, locked: rule.locked, effort, fallback });
    }
    return choices;
  }

  async function choose(window) {
    const policy = session(), items = models();
    if (!items.length) return;
    const model = items.length === 1 ? items[0] : await window.showQuickPick(items, { title: "FlatClaw reasoning", placeHolder: "Choose a model" });
    if (!model || session() !== policy) return;
    if (model.locked) {
      void window.showInformationMessage(`${model.label}: your administrator locked reasoning at ${model.levels[0]}.`);
      return;
    }
    const choices = [undefined, ...model.levels].map((value) => ({
      value, label: value ?? model.fallback, description: value === model.effort ? "Current" : "",
    }));
    const pick = await window.showQuickPick(choices, {
      title: `Reasoning: ${model.label}`, placeHolder: "Applies to new requests for this model in this FlatClaw workspace",
    });
    if (!pick) return;
    if (session() !== policy) throw new Error("FlatClaw settings changed. Choose the reasoning level again.");
    await store.update(key(model.id), pick.value);
    void window.showInformationMessage(`${model.label} reasoning: ${pick.label}.`);
  }

  return { choose, configured, available: () => models().length > 0, effort: (id) => models().find((model) => model.id === id)?.effort };
};
