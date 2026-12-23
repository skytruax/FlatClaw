import { z } from "zod";
import { admin, json } from "@/lib/flatcode/admin";
import { readJson } from "@/lib/flatcode/completion";
import { CrateConflict, CrateForbidden, InvalidToolReview, crateId, crateInput, saveCrate, toolReviews } from "@/lib/flatcode/crates";
import { crateServices, crateSettings } from "@/lib/flatcode/crate-settings";

// An old editor that never loaded review rules cannot silently remove them.
const update = crateInput.extend({ id: z.string().regex(crateId), revision: z.int().positive(), toolReviews })
  .transform(({ id, revision, ...value }) => ({ value, edit: { id, revision } }));
const create = crateInput.extend({ toolReviews: toolReviews.default([]) }).transform(value => ({ value, edit: undefined }));

async function handle(req: Request) {
  const actor = await admin(req);
  if (actor instanceof Response) return actor;
  if (req.method === "GET") return json(crateSettings());
  if (req.headers.has("sec-fetch-site") && req.headers.get("sec-fetch-site") !== "same-origin") {
    return json({ error: "Use the Portal to make this change." }, 403);
  }
  const raw = await readJson(req).catch(() => null);
  const parsed = (req.method === "PUT" ? update : create).safeParse(raw);
  if (!parsed.success) return json({ error: "Check the name, members, service permissions and tool reviews." }, 400);
  const { value, edit } = parsed.data;
  const available = new Map(crateServices().map(s => [s.id, s]));
  if (!value.members.every(m => m.services.every(item => available.get(item.id)?.[item.mode]))) {
    return json({ error: "Select a supported permission for each service." }, 400);
  }
  try {
    saveCrate(actor, value, edit);
    return json(crateSettings(), edit ? 200 : 201);
  } catch (err) {
    if (err instanceof CrateForbidden) return json({ error: "Administrator access required." }, 403);
    if (err instanceof InvalidToolReview) return json({ error: "Select registered tools from services assigned to this team." }, 400);
    if (err instanceof CrateConflict) return json({ error: err.message }, 409);
    console.error("[flatcrates] Workspace provisioning failed", err instanceof Error ? err.name : "unknown");
    return json({ error: "Could not save this FlatCrate. Check the control volume and try again." }, 500);
  }
}

export { handle as GET, handle as POST, handle as PUT };
