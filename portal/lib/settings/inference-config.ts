/**
 * The inference wiring as a pure value and the function that writes it into
 * a gateway config. No database here: the gateway config template and the
 * unit tests use this; lib/settings/inference.ts adds the stored values.
 *
 * The provider id stays `openai` (an OpenAI-compatible server) so that
 * existing agents, which inherit `agents.defaults.model`, keep working.
 */
import type { ConfigBlob } from "@/lib/openclaw/agent-roster";

export const INFERENCE_PROVIDER_ID = "openai";
export const PRIVATE_PROVIDER_ID = "flatclaw-private";
export const SYNTHETIC_URL = "https://api.synthetic.new/openai/v1";
export const DEFAULT_MODEL_ID = "gemma-4-31b-it";
export const DEFAULT_CONTEXT_WINDOW = 262144;
/** The longest single answer, reasoning included. Providers refuse a request above their
 *  model's own maximum, so a higher value is set per model and never assumed. */
export const DEFAULT_MAX_OUTPUT_TOKENS = 8192;
/** The wire protocol the gateway speaks to the endpoint. SGLang serves chat
 *  completions; OpenAI's hosted reasoning models only take function tools
 *  through the Responses API. */
export type InferenceApi = "openai-completions" | "openai-responses";
export const INFERENCE_APIS: readonly InferenceApi[] = ["openai-completions", "openai-responses"];
export const DEFAULT_INFERENCE_API: InferenceApi = "openai-completions";
/** The placeholder a self-hosted endpoint gets (OpenClaw requires a key field). */
export const NO_AUTH_KEY = "no-auth-needed";

export interface InferenceSettings {
  /** OpenAI-compatible base URL, e.g. http://inference:8000/v1. Null = no model server. */
  url: string | null;
  modelId: string;
  contextWindow: number;
  /** The longest single answer in tokens; absent or null = DEFAULT_MAX_OUTPUT_TOKENS. */
  maxOutputTokens?: number | null;
  /** A model on the same endpoint that reads images, for when `modelId` cannot. The gateway
   *  sends it the picture and gives `modelId` its description. The same id as `modelId` says
   *  that the main model reads images itself. Absent or null = text only. */
  imageModelId?: string | null;
  /** Bearer key for a hosted endpoint; null = none (self-hosted). */
  apiKey?: string | null;
  api?: InferenceApi;
  /** Where the values came from. */
  source: "portal" | "env" | "none";
  /** Optional second OpenClaw provider, provisioned by the deployment. */
  privateProvider?: Pick<InferenceSettings, "modelId" | "url" | "contextWindow" | "maxOutputTokens" | "apiKey">;
  additionalModels?: { id: string; images: boolean; context: number; output: number }[];
}

export function inferenceApiOf(s: Pick<InferenceSettings, "api">): InferenceApi {
  return s.api && (INFERENCE_APIS as readonly string[]).includes(s.api) ? s.api : DEFAULT_INFERENCE_API;
}

export function syntheticReady(s: InferenceSettings): boolean {
  return s.url === SYNTHETIC_URL && inferenceApiOf(s) === "openai-completions" && !!s.apiKey && s.apiKey !== NO_AUTH_KEY;
}

export function modelDisplayName(modelId: string): string {
  return modelId === DEFAULT_MODEL_ID ? "Gemma 4 31B (FlatClaw)" : `${modelId} (FlatClaw)`;
}

/** Trim, validate (http/https), strip trailing slashes. Empty → null. Throws on garbage. */
export function normalizeInferenceUrl(s: string | null | undefined): string | null {
  const v = (s ?? "").trim();
  if (!v) return null;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new Error(`inference URL is not a URL: ${JSON.stringify(v)}`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("inference URL must be http or https");
  return v.replace(/\/+$/, "");
}

export function modelRefFor(s: InferenceSettings): string | null {
  return s.url ? `${INFERENCE_PROVIDER_ID}/${s.modelId}` : null;
}

/** The separate model that reads images, or null when there is none or the main model does it. */
export function imageModelRefFor(s: Pick<InferenceSettings, "url" | "modelId" | "imageModelId">): string | null {
  return s.url && s.imageModelId && s.imageModelId !== s.modelId ? `${INFERENCE_PROVIDER_ID}/${s.imageModelId}` : null;
}

/** The provider entry a gateway needs for these settings (same shape start-control.sh seeds). */
export function inferenceProviderEntry(s: Omit<InferenceSettings, "source">) {
  if (!s.url) return null;
  const api = inferenceApiOf(s);
  const model = (id: string, maxTokens: number, input: string[]) => ({
    id,
    name: modelDisplayName(id),
    api,
    contextWindow: s.contextWindow,
    maxTokens,
    reasoning: true,
    input,
    compat: { supportsTools: true, supportsReasoningEffort: true },
  });
  const models = [model(s.modelId, s.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS, s.imageModelId === s.modelId ? ["text", "image"] : ["text"])];
  if (imageModelRefFor(s)) models.push(model(s.imageModelId!, DEFAULT_MAX_OUTPUT_TOKENS, ["text", "image"]));
  for (const other of s.additionalModels ?? []) {
    if (models.some(m => m.id === other.id)) continue;
    const contextWindow = Math.min(s.contextWindow, other.context);
    const output = Math.min(s.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS, other.output, contextWindow - 1);
    models.push({ ...model(other.id, output, other.images ? ["text", "image"] : ["text"]), contextWindow });
  }
  return {
    baseUrl: s.url,
    apiKey: s.apiKey || NO_AUTH_KEY,
    api,
    timeoutSeconds: 600,
    models,
  };
}

/** Catalog edits change only the app's registrations on the primary provider.
 * Leave the chat and image defaults, native models, policy and logins alone. */
export function applyAppModels(cfg: ConfigBlob, settings: InferenceSettings, previousIds: string[]) {
  const desired = inferenceProviderEntry(settings);
  const current = (cfg.models as { providers?: Record<string, typeof desired> } | undefined)?.providers?.[INFERENCE_PROVIDER_ID];
  if (!desired || !current || current.baseUrl !== desired.baseUrl || current.api !== desired.api) {
    throw new Error("Save the primary OpenClaw provider in Inference before publishing its models.");
  }
  const isDefault = (id: string) => id === settings.modelId || id === settings.imageModelId;
  const keep = current.models.filter(m => isDefault(m.id) || !previousIds.includes(m.id));
  current.models = [...keep, ...desired.models.filter(m => !isDefault(m.id) && !keep.some(existing => existing.id === m.id))];
}

/**
 * Whether a provider entry already says what we want. A config read from a
 * running gateway has its `apiKey` replaced by a redaction sentinel (the
 * gateway restores the stored value on write), so that field is compared
 * only when the entry carries a real value. Without this every save looked
 * like a change and rewrote, and so reloaded, every gateway.
 */
const REDACTED = "__OPENCLAW_REDACTED__";
function sameProvider(current: unknown, desired: Record<string, unknown>): boolean {
  if (!current || typeof current !== "object") return false;
  const a = { ...(current as Record<string, unknown>) };
  const b = { ...desired };
  if (a.apiKey === REDACTED) {
    delete a.apiKey;
    delete b.apiKey;
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Write the settings into a gateway config document. With no URL the
 * provider is removed and the default model unset (turns then fail with a
 * clear "no model" error instead of reaching a dead endpoint). Returns the
 * keys changed. `keyReplaced` writes the provider even when it looks the same:
 * a running gateway hands its key back masked, so a new key alone cannot be
 * told from the old one.
 */
export function applyInferenceSettings(cfg: ConfigBlob, s: InferenceSettings, opts: { keyReplaced?: boolean; privateKeyReplaced?: boolean } = {}): string[] {
  const changed: string[] = [];
  const blob = cfg as ConfigBlob & { models?: { providers?: Record<string, unknown> } };
  blob.models = blob.models ?? {};
  blob.models.providers = blob.models.providers ?? {};
  blob.agents = blob.agents ?? {};
  blob.agents.defaults = blob.agents.defaults ?? {};
  const defaults = blob.agents.defaults as { imageModel?: unknown };
  const desired = inferenceProviderEntry(s);
  const current = blob.models.providers[INFERENCE_PROVIDER_ID];
  // This reserved provider is independent of the chat default. Removing its
  // deployment settings retires the route rather than sending it elsewhere.
  const privateEntry = s.privateProvider && inferenceProviderEntry(s.privateProvider);
  if (privateEntry) {
    if (opts.privateKeyReplaced || !sameProvider(blob.models.providers[PRIVATE_PROVIDER_ID], privateEntry)) {
      blob.models.providers[PRIVATE_PROVIDER_ID] = privateEntry;
      changed.push(`models.providers.${PRIVATE_PROVIDER_ID}`);
    }
  } else if (blob.models.providers[PRIVATE_PROVIDER_ID] !== undefined) {
    delete blob.models.providers[PRIVATE_PROVIDER_ID];
    changed.push(`models.providers.${PRIVATE_PROVIDER_ID}`);
  }
  if (desired) {
    if (opts.keyReplaced || !sameProvider(current, desired)) {
      blob.models.providers[INFERENCE_PROVIDER_ID] = desired;
      changed.push(`models.providers.${INFERENCE_PROVIDER_ID}`);
    }
    const ref = modelRefFor(s)!;
    if (blob.agents.defaults.model !== ref) {
      blob.agents.defaults.model = ref;
      changed.push("agents.defaults.model");
    }
    const imageRef = imageModelRefFor(s);
    if (imageRef && defaults.imageModel !== imageRef) {
      defaults.imageModel = imageRef;
      changed.push("agents.defaults.imageModel");
    }
    if (!imageRef) dropOurImageModel(defaults, changed);
  } else {
    if (current !== undefined) {
      delete blob.models.providers[INFERENCE_PROVIDER_ID];
      changed.push(`models.providers.${INFERENCE_PROVIDER_ID}`);
    }
    if (typeof blob.agents.defaults.model === "string" && blob.agents.defaults.model.startsWith(`${INFERENCE_PROVIDER_ID}/`)) {
      delete blob.agents.defaults.model;
      changed.push("agents.defaults.model");
    }
    dropOurImageModel(defaults, changed);
  }
  return changed;
}

/** Take away an image model this module set. One on another provider is an operator's choice and stays. */
function dropOurImageModel(defaults: { imageModel?: unknown }, changed: string[]): void {
  if (typeof defaults.imageModel !== "string" || !defaults.imageModel.startsWith(`${INFERENCE_PROVIDER_ID}/`)) return;
  delete defaults.imageModel;
  changed.push("agents.defaults.imageModel");
}
