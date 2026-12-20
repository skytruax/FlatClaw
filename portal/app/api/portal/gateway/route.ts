import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { admin, json } from "@/lib/flatcode/admin";
import { catalog, catalogInput, saveCatalog, spaces } from "@/lib/flatcode/catalog";
import { syntheticModels } from "@/lib/flatcode/synthetic";
import { pushInferenceSettings } from "@/lib/settings/push-inference";
import { PRIVATE_PROVIDER_ID, readInferenceSettings, syntheticReady } from "@/lib/settings/inference";

async function syntheticChoices() {
  const settings = readInferenceSettings();
  if (!syntheticReady(settings)) return json({ error: "Configure Synthetic with Chat completions and a key in Inference first." }, 409);
  try {
    const directory = await syntheticModels(settings);
    const registered = catalog();
    const models = directory.filter(m => !registered.some(r => r.passthrough && r.upstream === m.upstream));
    const taken = new Set(registered.map(m => m.id));
    for (const model of models) {
      const base = model.id;
      for (let i = 2; taken.has(model.id); i++) model.id = `${base.slice(0, 35)}-${i}`;
      taken.add(model.id);
    }
    return { models, remaining: 64 - registered.length };
  } catch {
    return json({ error: "Could not load the Synthetic model list. Retry or use the presets in Models and folders." }, 502);
  }
}

export async function GET(req: Request) {
  const actor = await admin(req);
  if (actor instanceof Response) return actor;
  if (new URL(req.url).searchParams.get("provider") === "synthetic") {
    const choices = await syntheticChoices();
    return choices instanceof Response ? choices : json(choices);
  }
  return json({ models: catalog(), spaces: spaces() });
}

// Append selected upstream IDs to the latest catalog without replacing folders or granting access.
export async function POST(req: Request) {
  const actor = await admin(req);
  if (actor instanceof Response) return actor;
  const parsed = z.strictObject({ synthetic: z.array(z.string().max(128)).min(1).max(64) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "Select Synthetic models to import." }, 400);
  const choices = await syntheticChoices();
  if (choices instanceof Response) return choices;
  const additions = choices.models.filter(m => parsed.data.synthetic.includes(m.upstream));
  if (additions.length !== parsed.data.synthetic.length || additions.length > choices.remaining) {
    return json({ error: "The model list changed or the catalog is full. Reopen the importer." }, 409);
  }
  return publish(actor, { models: [...catalog(), ...additions], spaces: spaces() });
}

export async function PUT(req: Request) {
  const actor = await admin(req);
  if (actor instanceof Response) return actor;
  return publish(actor, await req.json().catch(() => null));
}

async function publish(actor: string, body: unknown) {
  const input = catalogInput.safeParse(body);
  if (!input.success) return json({ error: "Check IDs, names, model limits and parallel request counts. IDs must be unique." }, 400);
  const previous = catalog().filter(m => m.provider !== PRIVATE_PROVIDER_ID);
  const error = saveCatalog(actor, input.data);
  if (error) return json({ error }, 409);
  if (!isDeepStrictEqual(previous, input.data.models.filter(m => m.provider !== PRIVATE_PROVIDER_ID))) {
    const warning = "Saved. OpenClaw did not confirm every update. Check the gateways and save Inference again to sync models.";
    try {
      const result = await pushInferenceSettings({ previousAppModels: previous.map(m => m.upstream) });
      if (result.failed.length) return json({ ok: true, warning });
    } catch {
      return json({ ok: true, warning });
    }
  }
  return json({ ok: true });
}
