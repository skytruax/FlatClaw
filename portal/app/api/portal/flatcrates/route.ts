import { z } from "zod";
import { admin, json } from "@/lib/flatcode/admin";
import { readJson } from "@/lib/flatcode/completion";
import { CrateConflict, crateId, crateInput, saveCrate } from "@/lib/flatcode/crates";
import { crateSettings } from "@/lib/flatcode/crate-settings";

const update = crateInput.extend({ id: z.string().regex(crateId), revision: z.int().positive() });

async function handle(req: Request) {
  const actor = await admin(req);
  if (actor instanceof Response) return actor;
  if (req.method === "GET") return json(crateSettings());
  const raw = await readJson(req).catch(() => null);
  const parsed = (req.method === "PUT" ? update : crateInput).safeParse(raw);
  if (!parsed.success) return json({ error: "Check the name, members and service permissions." }, 400);
  const { name, members, services } = parsed.data;
  const available = crateSettings().services;
  if (!services.every(item => available.some(s => s.id === item.id && s[item.mode]))) {
    return json({ error: "Select a supported permission for each service." }, 400);
  }
  try {
    const edit = req.method === "PUT" ? update.parse(raw) : undefined;
    saveCrate(actor, { name, members, services }, edit);
    return json(crateSettings(), edit ? 200 : 201);
  } catch (err) {
    if (err instanceof CrateConflict) return json({ error: err.message }, 409);
    console.error("[flatcrates] Workspace provisioning failed", err instanceof Error ? err.name : "unknown");
    return json({ error: "Could not save this FlatCrate. Check the control volume and try again." }, 500);
  }
}

export { handle as GET, handle as POST, handle as PUT };
