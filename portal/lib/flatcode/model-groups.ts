import { PRIVATE_PROVIDER_ID } from "@/lib/settings/inference-config";

export const sourceLabels = {
  synthetic: "Synthetic passthrough",
  sglang: "Private SGLang endpoint",
  primary: "SGLang or compatible endpoint",
};

export function modelSource(model: { provider?: string; synthetic?: boolean; passthrough?: string }, syntheticPrimary = false) {
  if (model.provider === PRIVATE_PROVIDER_ID) return "sglang";
  return syntheticPrimary || model.synthetic || model.passthrough === "synthetic" ? "synthetic" : "primary";
}

export function modelGroups<T>(models: T[], source: (m: T) => keyof typeof sourceLabels) {
  const groups = new Map<string, T[]>();
  for (const model of models) {
    const label = sourceLabels[source(model)];
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label)!.push(model);
  }
  return [...groups];
}
