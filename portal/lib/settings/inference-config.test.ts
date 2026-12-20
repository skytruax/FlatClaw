import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyAppModels, applyInferenceSettings, inferenceProviderEntry, normalizeInferenceUrl, type InferenceSettings } from "./inference-config";

const on: InferenceSettings = { url: "http://inference:8000/v1", modelId: "gemma-4-31b-it", contextWindow: 262144, source: "portal" };
const off: InferenceSettings = { url: null, modelId: "gemma-4-31b-it", contextWindow: 262144, source: "none" };

describe("inference settings", () => {
  it("normalizes the URL and rejects what is not one", () => {
    assert.equal(normalizeInferenceUrl(" http://inference:8000/v1/ "), "http://inference:8000/v1");
    assert.equal(normalizeInferenceUrl(""), null);
    assert.throws(() => normalizeInferenceUrl("not a url"), /not a URL/);
    assert.throws(() => normalizeInferenceUrl("inference:8000"), /http or https/);
    assert.throws(() => normalizeInferenceUrl("ftp://x"), /http or https/);
  });

  it("writes the provider and the default model, and is idempotent", () => {
    const cfg: Record<string, unknown> = {};
    assert.deepEqual(applyInferenceSettings(cfg, on), ["models.providers.openai", "agents.defaults.model"]);
    assert.deepEqual(applyInferenceSettings(cfg, on), []);
    const c = cfg as { models: { providers: { openai: { baseUrl: string; models: { id: string; contextWindow: number }[] } } }; agents: { defaults: { model: string } } };
    assert.equal(c.models.providers.openai.baseUrl, "http://inference:8000/v1");
    assert.equal(c.models.providers.openai.models[0].contextWindow, 262144);
    assert.equal(c.agents.defaults.model, "openai/gemma-4-31b-it");
  });

  it("writes a hosted endpoint with its key and the Responses API", () => {
    const hosted: InferenceSettings = { url: "https://api.openai.com/v1", modelId: "gpt-6-astra", contextWindow: 262144, apiKey: "sk-test", api: "openai-responses", source: "portal" };
    const cfg: Record<string, unknown> = {};
    applyInferenceSettings(cfg, hosted);
    const c = cfg as { models: { providers: { openai: { apiKey: string; api: string; models: { id: string; api: string; name: string }[] } } }; agents: { defaults: { model: string } } };
    assert.equal(c.models.providers.openai.apiKey, "sk-test");
    assert.equal(c.models.providers.openai.api, "openai-responses");
    assert.equal(c.models.providers.openai.models[0].api, "openai-responses");
    assert.equal(c.models.providers.openai.models[0].name, "gpt-6-astra (FlatClaw)");
    assert.equal(c.agents.defaults.model, "openai/gpt-6-astra");
    // the self-hosted shape is unchanged
    const cfg2: Record<string, unknown> = {};
    applyInferenceSettings(cfg2, on);
    const c2 = cfg2 as { models: { providers: { openai: { apiKey: string; api: string } } } };
    assert.equal(c2.models.providers.openai.apiKey, "no-auth-needed");
    assert.equal(c2.models.providers.openai.api, "openai-completions");
  });

  it("registers app models and a separate private provider without replacing the agent's policy or default", () => {
    const agent = { model: "flatclaw-private/local", modelPolicy: { allow: ["flatclaw-private/local"] } };
    const cfg = { agents: { entries: { office: agent }, defaults: { model: "openai/gemma-4-31b-it" } }, models: { providers: {} } };
    const privateProvider = { url: "http://second:8000/v1", modelId: "local", contextWindow: 8192, maxOutputTokens: 512 };
    const extra = { id: "editor", context: 32768, output: 16384, images: true };
    const settings = { ...on, privateProvider, additionalModels: [extra, extra] };
    applyInferenceSettings(cfg, settings);
    assert.deepEqual(applyInferenceSettings(cfg, settings), []);
    assert.deepEqual(modelsOf(cfg), [[on.modelId, 8192, "text"], ["editor", 8192, "text+image"]]);
    assert.equal(cfg.agents.defaults.model, "openai/gemma-4-31b-it");
    assert.equal(cfg.agents.entries.office.model, "flatclaw-private/local");
    assert.deepEqual(agent.modelPolicy.allow, ["flatclaw-private/local"]);
    assert.ok(Object.hasOwn(cfg.models.providers, "flatclaw-private"));
    applyInferenceSettings(cfg, on);
    assert.deepEqual(Object.keys(cfg.models.providers), ["openai"]);
  });

  type Written = { models: { providers: { openai: { models: { id: string; maxTokens: number; input: string[] }[] } } }; agents: { defaults: { model: string; imageModel?: unknown } } };
  const modelsOf = (cfg: unknown) => (cfg as Written).models.providers.openai.models.map((m) => [m.id, m.maxTokens, m.input.join("+")]);

  it("updates app registrations without replacing the gateway's native models, defaults or key", () => {
    const provider = inferenceProviderEntry(on)!;
    provider.apiKey = "__OPENCLAW_REDACTED__";
    provider.models.push({ ...provider.models[0], id: "native", name: "Native" });
    const cfg = { models: { providers: { openai: provider } }, agents: { defaults: { model: "openai/native" } } };
    const entry = { id: "editor", context: 8192, output: 4096, images: false };
    applyAppModels(cfg, { ...on, additionalModels: [entry] }, []);
    assert.deepEqual(provider.models.map(m => m.id), [on.modelId, "native", "editor"]);
    applyAppModels(cfg, on, ["editor", on.modelId]);
    assert.deepEqual(provider.models.map(m => m.id), [on.modelId, "native"]);
    assert.equal(cfg.agents.defaults.model, "openai/native");
    assert.equal(provider.apiKey, "__OPENCLAW_REDACTED__");
    assert.throws(() => applyAppModels(cfg, { ...on, url: "http://elsewhere/v1" }, []), /provider/);
  });

  it("keeps the longest answer at 8,192 tokens unless one is set for the model", () => {
    const cfg: Record<string, unknown> = {};
    applyInferenceSettings(cfg, on);
    assert.deepEqual(modelsOf(cfg), [["gemma-4-31b-it", 8192, "text"]]);
    assert.deepEqual(applyInferenceSettings(cfg, { ...on, maxOutputTokens: 32768 }), ["models.providers.openai"]);
    assert.deepEqual(modelsOf(cfg), [["gemma-4-31b-it", 32768, "text"]]);
  });

  it("adds a second model for images, and takes it away again", () => {
    const cfg: Record<string, unknown> = {};
    const both = { ...on, modelId: "text-model", imageModelId: "org/vision-model", maxOutputTokens: 32768 };
    assert.deepEqual(applyInferenceSettings(cfg, both), ["models.providers.openai", "agents.defaults.model", "agents.defaults.imageModel"]);
    assert.deepEqual(applyInferenceSettings(cfg, both), []);
    assert.deepEqual(modelsOf(cfg), [["text-model", 32768, "text"], ["org/vision-model", 8192, "text+image"]]);
    assert.equal((cfg as Written).agents.defaults.model, "openai/text-model");
    assert.equal((cfg as Written).agents.defaults.imageModel, "openai/org/vision-model");
    applyInferenceSettings(cfg, { ...both, imageModelId: null });
    assert.deepEqual(modelsOf(cfg), [["text-model", 32768, "text"]]);
    assert.equal("imageModel" in (cfg as Written).agents.defaults, false);
  });

  it("registers one model that reads images itself when both ids are the same", () => {
    const cfg: Record<string, unknown> = {};
    applyInferenceSettings(cfg, { ...on, modelId: "vision-model", imageModelId: "vision-model" });
    assert.deepEqual(modelsOf(cfg), [["vision-model", 8192, "text+image"]]);
    assert.equal("imageModel" in (cfg as Written).agents.defaults, false);
  });

  it("leaves an image model on another provider alone", () => {
    const cfg: Record<string, unknown> = { agents: { defaults: { imageModel: "google/some-vision-model" } } };
    applyInferenceSettings(cfg, on);
    applyInferenceSettings(cfg, off);
    assert.equal((cfg as Written).agents.defaults.imageModel, "google/some-vision-model");
  });

  it("removes the provider and the default model when there is no endpoint", () => {
    const cfg: Record<string, unknown> = {};
    applyInferenceSettings(cfg, on);
    assert.deepEqual(applyInferenceSettings(cfg, off), ["models.providers.openai", "agents.defaults.model"]);
    const c = cfg as { models: { providers: Record<string, unknown> }; agents: { defaults: { model?: string } } };
    assert.deepEqual(c.models.providers, {});
    assert.equal(c.agents.defaults.model, undefined);
  });

  it("leaves a default model from another provider alone", () => {
    const cfg: Record<string, unknown> = { agents: { defaults: { model: "anthropic/claude-opus-4-8" } } };
    applyInferenceSettings(cfg, off);
    assert.equal((cfg as { agents: { defaults: { model: string } } }).agents.defaults.model, "anthropic/claude-opus-4-8");
  });
});

describe("inference settings against a config read from a running gateway", () => {
  it("treats the redacted apiKey as unchanged, so an identical save writes nothing", () => {
    const cfg: Record<string, unknown> = {};
    applyInferenceSettings(cfg, on);
    // What config.get hands back: the stored key replaced by the sentinel.
    (cfg as { models: { providers: { openai: { apiKey: string } } } }).models.providers.openai.apiKey = "__OPENCLAW_REDACTED__";
    assert.deepEqual(applyInferenceSettings(cfg, on), []);
    assert.equal((cfg as { models: { providers: { openai: { apiKey: string } } } }).models.providers.openai.apiKey, "__OPENCLAW_REDACTED__");
  });

  it("writes a replaced key, which looks the same because the gateway masks the old one", () => {
    const hosted: InferenceSettings = { ...on, apiKey: "old-key" };
    const cfg: Record<string, unknown> = {};
    applyInferenceSettings(cfg, hosted);
    const provider = () => (cfg as { models: { providers: { openai: { apiKey: string } } } }).models.providers.openai;
    provider().apiKey = "__OPENCLAW_REDACTED__";
    assert.deepEqual(applyInferenceSettings(cfg, { ...hosted, apiKey: "new-key" }, { keyReplaced: true }), ["models.providers.openai"]);
    assert.equal(provider().apiKey, "new-key");
  });

  it("still writes when something other than the key differs", () => {
    const cfg: Record<string, unknown> = {};
    applyInferenceSettings(cfg, on);
    (cfg as { models: { providers: { openai: { apiKey: string } } } }).models.providers.openai.apiKey = "__OPENCLAW_REDACTED__";
    assert.deepEqual(applyInferenceSettings(cfg, { ...on, url: "http://other:8000/v1" }), ["models.providers.openai"]);
  });
});
