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
import { getSetting, setSetting } from "./store";
import { decrypt, encrypt } from "@/lib/crypto/aes-gcm";
import {
  DEFAULT_CONTEXT_WINDOW, DEFAULT_INFERENCE_API, DEFAULT_MODEL_ID, INFERENCE_APIS, modelRefFor, normalizeInferenceUrl,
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

function apiOf(raw: string | null | undefined): InferenceApi {
  const v = (raw ?? "").trim();
  return (INFERENCE_APIS as readonly string[]).includes(v) ? (v as InferenceApi) : DEFAULT_INFERENCE_API;
}
function readSealedApiKey(): string | null {
  const raw = getSetting(KEY_API_KEY);
  if (!raw) return null;
  return decrypt(JSON.parse(raw), API_KEY_AAD);
}

export function readInferenceSettings(): InferenceSettings {
  const savedUrl = getSetting(KEY_URL);
  const savedModel = getSetting(KEY_MODEL);
  const savedContext = getSetting(KEY_CONTEXT);
  if (savedUrl !== null || savedModel !== null) {
    const ctx = Number(savedContext);
    return {
      url: normalizeInferenceUrl(savedUrl),
      modelId: (savedModel ?? "").trim() || process.env.PROD_MODEL_ID?.trim() || DEFAULT_MODEL_ID,
      contextWindow: Number.isInteger(ctx) && ctx > 0 ? ctx : DEFAULT_CONTEXT_WINDOW,
      maxOutputTokens: Number(getSetting(KEY_MAX_OUTPUT)) || null,
      imageModelId: getSetting(KEY_IMAGE_MODEL) || null,
      apiKey: readSealedApiKey() ?? (process.env.PROD_INFERENCE_API_KEY?.trim() || null),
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
  if (input.apiKey === null) setSetting(KEY_API_KEY, null);
  else if (typeof input.apiKey === "string" && input.apiKey.trim()) setSetting(KEY_API_KEY, JSON.stringify(encrypt(input.apiKey.trim(), API_KEY_AAD)));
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
