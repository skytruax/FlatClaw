import { z } from "zod";
import { appModel, DEFAULT_MAX_OUTPUT_TOKENS, SYNTHETIC_URL, syntheticReady, type InferenceSettings } from "@/lib/settings/inference";
import { modelPresets, type Model } from "./catalog";
import { readJson } from "./completion";

const entry = z.object({
  id: z.string(), display_name: z.string(), context_length: z.int().positive(), max_output_length: z.int().positive(),
  input_modalities: z.array(z.string()), output_modalities: z.array(z.string()), supported_features: z.array(z.string()),
});

// This directory is public. Never send the tenant key or forward provider metadata to the browser.
export async function syntheticModels(settings: InferenceSettings): Promise<Model[]> {
  if (!syntheticReady(settings)) throw new Error("Synthetic is not configured.");
  const res = await fetch(`${SYNTHETIC_URL}/models`, {
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Synthetic catalog returned HTTP ${res.status}`);
  const { data } = z.object({ data: z.array(z.unknown()).max(1024) }).parse(await readJson(res));
  const presets = modelPresets(settings);
  const choices: Model[] = [];
  for (const row of data) {
    const result = entry.safeParse(row);
    if (!result.success) continue;
    const item = result.data;
    if (!item.input_modalities.includes("text") || !item.output_modalities.includes("text") || !item.supported_features.includes("tools")) continue;
    const preset = presets.find(m => m.upstream === item.id);
    const id = preset?.id ?? `syn-${item.id.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`.slice(0, 40);
    const context = Math.min(item.context_length, settings.contextWindow);
    const model = appModel.safeParse({
      id, name: preset?.name ?? item.display_name, upstream: item.id, passthrough: "synthetic",
      context, output: Math.min(item.max_output_length, settings.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS, context - 1),
      images: item.input_modalities.includes("image"), places: 3,
    });
    if (model.success && !choices.some(m => m.upstream === model.data.upstream)) choices.push(model.data);
  }
  if (!choices.length) throw new Error("No compatible models in Synthetic catalog.");
  return choices;
}
