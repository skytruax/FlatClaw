import { z } from "zod";
import { db, schema } from "@/lib/db/client";
import { getSetting, setSetting } from "@/lib/settings/store";
import {
  DEFAULT_MAX_OUTPUT_TOKENS, INFERENCE_PROVIDER_ID, PRIVATE_PROVIDER_ID, syntheticReady,
  APP_CATALOG_SETTING, appModel, privateInferenceProvider, readInferenceSettings, type InferenceSettings,
} from "@/lib/settings/inference";
import { audit } from "./access";

const id = z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/).refine((s) => s !== "constructor");
const name = z.string().trim().min(1).max(80);
const space = z.strictObject({ id: id.refine((s) => s !== "personal" && !/^crate-[0-9a-f]{32}$/.test(s)), name });
const unique = (rows: { id: string }[]) => new Set(rows.map((r) => r.id)).size === rows.length;
export const catalogInput = z.strictObject({
  models: z.array(appModel).max(64).refine(unique), spaces: z.array(space).max(128).refine(unique),
});
export type Model = z.infer<typeof appModel>;

// Suggestions only. An admin must save each alias and assign it to a user.
export function modelPresets(settings: InferenceSettings): Model[] {
  if (!syntheticReady(settings)) return [];
  const context = Math.min(settings.contextWindow, 524288);
  if (context < 1024) return [];
  const output = Math.min(settings.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS, 65536, context - 1);
  return [
    { id: "ergo", name: "Amazon Ergo", upstream: "hf:Amazon-FMR/Ergo", passthrough: "synthetic", images: false, context, output, places: 3 },
    { id: "kimi", name: "Kimi K3.1 Pro", upstream: "hf:moonshotai/Kimi-K3.1-Pro", passthrough: "synthetic", images: true, context, output, places: 3 },
  ];
}

function stored() {
  const value = getSetting(APP_CATALOG_SETTING);
  return value ? catalogInput.parse(JSON.parse(value)) : { models: [], spaces: [] };
}

export function spaces() { return stored().spaces; }

export function catalog(): Model[] { return stored().models; }

export function modelRef(m: Model): string {
  return `${m.provider ?? INFERENCE_PROVIDER_ID}/${m.upstream}`;
}

// An id refers to a persistent shared folder. Never silently repurpose it or
// leave dormant memberships behind when an administrator removes an entry.
export function saveCatalog(actorId: string, input: z.infer<typeof catalogInput>): string | null {
  return db.transaction(() => {
    const previous = stored();
    const models = new Set(["default", ...input.models.map((m) => m.id)]);
    const next = new Set(input.spaces.map((s) => s.id));
    const retired = new Set<string>(JSON.parse(getSetting("flatcode.retiredSpaces") ?? "[]"));
    if (input.spaces.some((s) => retired.has(s.id))) return "That workspace ID has been retired. Use a new ID.";
    const rows = db.select().from(schema.flatcodeAccess).all();
    if (rows.some((p) => p.workspaceIds.some((id) => !next.has(id)) || p.modelIds.some((id) => !models.has(id)))) {
      return "Remove the model or workspace from its assigned users before removing it here.";
    }
    for (const m of input.models) {
      const old = previous.models.find((item) => item.id === m.id);
      if (m.passthrough && (!old?.passthrough || m.upstream !== old.upstream) && !syntheticReady(readInferenceSettings())) {
        return "Configure Synthetic in Inference before adding passthrough models.";
      }
      if (m.provider === PRIVATE_PROVIDER_ID && (!old || modelRef(old) !== modelRef(m)) &&
          m.upstream !== privateInferenceProvider()?.modelId) return "Choose the configured private OpenClaw model.";
      if (old && (modelRef(old) !== modelRef(m) || old.passthrough !== m.passthrough) && rows.some((p) => p.modelIds.includes(m.id))) {
        return "Unassign this model before changing its OpenClaw provider or model ID.";
      }
    }
    for (const s of previous.spaces) if (!next.has(s.id)) retired.add(s.id);
    setSetting("flatcode.retiredSpaces", JSON.stringify([...retired]));
    setSetting(APP_CATALOG_SETTING, JSON.stringify(input));
    audit(actorId, "flatcode.catalog", null, { before: previous, after: input });
    return null;
  });
}
