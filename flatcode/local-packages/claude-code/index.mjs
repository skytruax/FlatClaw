import { id, models } from "./turn.mjs";
import { discovery } from "./tools.mjs";

export default {
  id,
  async server({ directory }, { historyChars = 32000, memory = true } = {}) {
    if (!Number.isSafeInteger(historyChars) || historyChars < 0 || historyChars > 128000 || typeof memory !== "boolean") {
      throw new Error("Claude Code requires historyChars between 0 and 128000 and a boolean memory setting.");
    }
    return {
      // The CLI owns sign-in. Do not offer an API key form for this provider in Settings.
      auth: { provider: id, methods: [] },
      tool: discovery,
      async config(config) {
        if (config.disabled_providers?.includes(id) || (config.enabled_providers && !config.enabled_providers.includes(id))) return;
        config.provider ??= {};
        if (config.provider[id]) throw new Error("The claude-code provider is already configured.");
        config.provider[id] = {
          name: "Claude Code",
          npm: new URL("./turn.mjs", import.meta.url).href,
          options: { directory, historyChars, memory },
          models,
        };
      },
      // Background jobs can inherit the chat model. Only run the CLI for the user's own turn.
      async "chat.params"({ model, agent, message, sessionID }, { options }) {
        if (model.providerID !== id) return;
        if (agent === "title") {
          options.turn = "title";
          return;
        }
        const chat = message?.role === "user" && message.sessionID === sessionID && message.agent === agent &&
          message.model.providerID === id && message.model.modelID === model.id && !["compaction", "summary"].includes(agent);
        options.turn = chat ? "chat" : "background";
        if (chat) options.agent = agent;
      },
    };
  },
};
