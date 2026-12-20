import { z } from "zod";

export const effort = z.enum(["none", "low", "medium", "high", "xhigh", "max"]);
export type Effort = z.infer<typeof effort>;
export const reasoningRules = z.record(z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/).refine(id => id !== "constructor" && id !== "default"),
  z.strictObject({ level: effort, locked: z.boolean() }));
export type ReasoningRules = z.infer<typeof reasoningRules>;

// Synthetic's public reasoning_parameters.efforts, verified 2026-12-19.
// Exact upstream IDs only: similarly named or private deployments can differ.
const capabilities = new Map<string, Effort[]>();
for (const [ids, levels] of [
  [["hf:Amazon-FMR/Ergo"], ["low", "medium", "high", "xhigh", "max"]],
  [["infinite:small:vision", "syn:large:text", "hf:deepseek-ai/DeepSeek-V4.1-Flash-1214"], ["none", "low", "high", "xhigh", "max"]],
  [["syn:small:text", "hf:openai/gpt-oss-120b", "hf:zai-org/GLM-4.7-Flash"], ["none", "low", "medium", "high"]],
  [["syn:large:vision", "hf:zai-org/GLM-5.3", "hf:zai-org/GLM-5.3-Flash", "hf:moonshotai/Kimi-K3.1-Pro"], ["low", "high", "max"]],
  [["syn:small:vision", "hf:Qwen/Qwen3.8-27B", "hf:thinkingmachines/Inkling-2-Mini"], ["low", "medium", "xhigh"]],
] as const) for (const id of ids) capabilities.set(id, [...levels]);

export function levelsFor(upstream: string, synthetic: boolean): Effort[] {
  return synthetic ? capabilities.get(upstream) ?? [] : [];
}

export function reasoningFor(levels: Effort[], rule?: ReasoningRules[string]) {
  if (!levels.length || (rule && !levels.includes(rule.level))) return null;
  return { levels: rule?.locked ? [rule.level] : levels, default: rule?.level ?? null, locked: !!rule?.locked };
}
