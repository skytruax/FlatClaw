/**
 * Where the gateways send model requests: the stored values.
 *
 * Until 2026-10 this was the Northflank secret PROD_INFERENCE_URL (plus
 * PROD_MODEL_ID), reconciled into the one gateway's config by
 * infra/control/start-control.sh at every boot: changing it meant editing the
 * service environment and redeploying. Now the portal holds it, an admin
 * edits it on the Settings page, and lib/settings/push-inference.ts writes
 * it into every gateway's config. The environment variables remain the
 * default while nothing has been saved, so a first boot still comes up wired.
 */
import { z } from "zod";
import { getSetting, setSetting } from "./store";
import { decrypt, encrypt } from "@/lib/crypto/aes-gcm";
import {
  DEFAULT_CONTEXT_WINDOW, DEFAULT_INFERENCE_API, DEFAULT_MAX_OUTPUT_TOKENS, DEFAULT_MODEL_ID, INFERENCE_APIS,
  INFERENCE_PROVIDER_ID, PRIVATE_PROVIDER_ID, SYNTHETIC_URL, modelRefFor, normalizeInferenceUrl, syntheticReady,
  type InferenceApi, type InferenceSettings,
} from "./inference-config";

export * from "./inference-config";

const KEY_URL = "inference.url";
const KEY_MODEL = "inference.modelId";
const KEY_CONTEXT = "inference.contextWindow";
const KEY_MAX_OUTPUT = "inference.maxOutputTokens";
const KEY_IMAGE_MODEL = "inference.imageModelId";
const KEY_API = "inference.api";
/** Sealed with the portal's vault key, like every other credential the portal stores. */
const KEY_API_KEY = "inference.apiKey";
const API_KEY_AAD = "portal-setting:inference.apiKey";

// Keep the existing setting. OpenClaw only needs the model definitions, not
// device grants, workspace memberships or credentials from the apps.
export const APP_CATALOG_SETTING = "flatcode.catalog";
export const appModel = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/).refine(s => s !== "constructor" && s !== "default"),
  name: z.string().trim().min(1).max(80),
  provider: z.enum([INFERENCE_PROVIDER_ID, PRIVATE_PROVIDER_ID]).optional(),
  passthrough: z.literal("synthetic").optional(),
  upstream: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/),
  context: z.int().min(1024).max(16_777_216), output: z.int().positive(),
  images: z.boolean(), places: z.int().min(1).max(256),
}).refine(m => m.output < m.context && !(m.passthrough && m.provider === PRIVATE_PROVIDER_ID));

export function openClawInferenceSettings(): InferenceSettings {
  const value = getSetting(APP_CATALOG_SETTING);
  const aliases = value ? z.array(appModel).max(64).parse(JSON.parse(value).models) : [];
  const settings = readInferenceSettings();
  const additionalModels = aliases.filter(m => m.provider !== PRIVATE_PROVIDER_ID && (!m.passthrough || syntheticReady(settings)))
    .map(({ upstream, context, output, images }) => ({ id: upstream, context, output, images }));
  return { ...settings, privateProvider: privateInferenceProvider(), additionalModels };
}

function apiOf(raw: string | null | undefined): InferenceApi {
  const v = (raw ?? "").trim();
  return (INFERENCE_APIS as readonly string[]).includes(v) ? (v as InferenceApi) : DEFAULT_INFERENCE_API;
}
function readSealedApiKey(): string | null {
  const raw = getSetting(KEY_API_KEY);
  if (!raw) return null;
  return decrypt(JSON.parse(raw), API_KEY_AAD);
}

// A saved endpoint must not inherit a different provider's deployment key.
function environmentKey(url: string | null) {
  const envUrl = process.env.PROD_INFERENCE_URL?.trim().replace(/\/+$/, "") || null;
  if (url !== envUrl && (url === SYNTHETIC_URL || envUrl === SYNTHETIC_URL)) return null;
  return process.env.PROD_INFERENCE_API_KEY?.trim() || null;
}

/** This provider is configured at deployment and never returned by the admin settings API. */
export function privateInferenceProvider(): InferenceSettings["privateProvider"] {
  let url;
  try {
    url = normalizeInferenceUrl(process.env.FLATCLAW_PRIVATE_INFERENCE_URL);
  } catch {
    throw new Error("Check FLATCLAW_PRIVATE_INFERENCE_URL. Expected an HTTP or HTTPS base URL.");
  }
  const modelId = process.env.FLATCLAW_PRIVATE_MODEL_ID?.trim();
  if (!url && !modelId) return undefined;
  if (!url || !modelId || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(modelId)) {
    throw new Error("Set both FLATCLAW_PRIVATE_INFERENCE_URL and FLATCLAW_PRIVATE_MODEL_ID for private inference.");
  }
  const base = new URL(url);
  if (base.username || base.password || base.search || base.hash) throw new Error("Use a private base URL without credentials, query or fragment.");
  const contextWindow = Number(process.env.FLATCLAW_PRIVATE_CONTEXT_WINDOW || DEFAULT_CONTEXT_WINDOW);
  const maxOutputTokens = Number(process.env.FLATCLAW_PRIVATE_MAX_OUTPUT_TOKENS || DEFAULT_MAX_OUTPUT_TOKENS);
  if (!Number.isSafeInteger(contextWindow) || contextWindow < 1024 || contextWindow > 16_777_216 || !Number.isSafeInteger(maxOutputTokens) ||
      maxOutputTokens < 1 || maxOutputTokens >= contextWindow) throw new Error("Invalid private inference token limits.");
  return {
    url, modelId, contextWindow, maxOutputTokens, apiKey: process.env.FLATCLAW_PRIVATE_INFERENCE_API_KEY?.trim() || null,
  };
}

export function readInferenceSettings(): InferenceSettings {
  const savedUrl = getSetting(KEY_URL);
  const savedModel = getSetting(KEY_MODEL);
  const savedContext = getSetting(KEY_CONTEXT);
  if (savedUrl !== null || savedModel !== null) {
    const ctx = Number(savedContext);
    const url = normalizeInferenceUrl(savedUrl);
    return {
      url,
      modelId: (savedModel ?? "").trim() || process.env.PROD_MODEL_ID?.trim() || DEFAULT_MODEL_ID,
      contextWindow: Number.isInteger(ctx) && ctx > 0 ? ctx : DEFAULT_CONTEXT_WINDOW,
      maxOutputTokens: Number(getSetting(KEY_MAX_OUTPUT)) || null,
      imageModelId: getSetting(KEY_IMAGE_MODEL) || null,
      apiKey: readSealedApiKey() ?? environmentKey(url),
      api: apiOf(getSetting(KEY_API) ?? process.env.PROD_INFERENCE_API),
      source: "portal",
    };
  }
  const envUrl = normalizeInferenceUrl(process.env.PROD_INFERENCE_URL);
  return {
    url: envUrl,
    modelId: process.env.PROD_MODEL_ID?.trim() || DEFAULT_MODEL_ID,
    contextWindow: DEFAULT_CONTEXT_WINDOW,
    apiKey: process.env.PROD_INFERENCE_API_KEY?.trim() || null,
    api: apiOf(process.env.PROD_INFERENCE_API),
    source: envUrl ? "env" : "none",
  };
}

/**
 * Persist the settings. Does not touch any gateway; see push-inference.ts.
 * `apiKey`: undefined = leave the stored key as it is, null = remove it,
 * a string = replace it. `maxOutputTokens` and `imageModelId` belong to the
 * model being saved, so leaving one out sets it back to its default.
 */
export function saveInferenceSettings(input: {
  url: string | null; modelId?: string; contextWindow?: number; maxOutputTokens?: number | null; imageModelId?: string | null;
  api?: string | null; apiKey?: string | null;
}): InferenceSettings {
  const url = normalizeInferenceUrl(input.url);
  const previous = normalizeInferenceUrl(getSetting(KEY_URL) ?? process.env.PROD_INFERENCE_URL);
  const switchProvider = url !== previous && (url === SYNTHETIC_URL || previous === SYNTHETIC_URL);
  if (url === SYNTHETIC_URL && (!input.apiKey?.trim() && !(input.apiKey === undefined && !switchProvider && getSetting(KEY_API_KEY)) && !environmentKey(url))) {
    throw new Error("Enter the Synthetic API key for this endpoint.");
  }
  if (url === SYNTHETIC_URL && apiOf(input.api) !== "openai-completions") {
    throw new Error("Select Chat completions for Synthetic passthrough.");
  }
  const modelId = (input.modelId ?? "").trim() || DEFAULT_MODEL_ID;
  const imageModelId = (input.imageModelId ?? "").trim() || null;
  for (const id of [modelId, imageModelId]) {
    if (id && !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(id)) {
      throw new Error(`model id has characters a provider would not accept: ${JSON.stringify(id)}`);
    }
  }
  const contextWindow =
    Number.isInteger(input.contextWindow) && (input.contextWindow as number) > 0 ? (input.contextWindow as number) : DEFAULT_CONTEXT_WINDOW;
  const maxOutputTokens = input.maxOutputTokens ?? null;
  if (maxOutputTokens !== null && !(Number.isInteger(maxOutputTokens) && maxOutputTokens >= 256 && maxOutputTokens < contextWindow)) {
    throw new Error(`the longest answer must be a whole number of tokens, from 256 up to less than the context window (${contextWindow})`);
  }
  setSetting(KEY_URL, url ?? "");
  setSetting(KEY_MODEL, modelId);
  setSetting(KEY_CONTEXT, String(contextWindow));
  setSetting(KEY_MAX_OUTPUT, maxOutputTokens === null ? null : String(maxOutputTokens));
  setSetting(KEY_IMAGE_MODEL, imageModelId);
  setSetting(KEY_API, apiOf(input.api));
  if (input.apiKey?.trim()) setSetting(KEY_API_KEY, JSON.stringify(encrypt(input.apiKey.trim(), API_KEY_AAD)));
  else if (input.apiKey === null || switchProvider) setSetting(KEY_API_KEY, null);
  return readInferenceSettings();
}

/** Forget the saved values; the environment variables apply again. */
export function clearInferenceSettings(): void {
  setSetting(KEY_URL, null);
  setSetting(KEY_MODEL, null);
  setSetting(KEY_CONTEXT, null);
  setSetting(KEY_MAX_OUTPUT, null);
  setSetting(KEY_IMAGE_MODEL, null);
  setSetting(KEY_API, null);
  setSetting(KEY_API_KEY, null);
}

export function inferenceModelRef(s: InferenceSettings = readInferenceSettings()): string | null {
  return modelRefFor(s);
}
