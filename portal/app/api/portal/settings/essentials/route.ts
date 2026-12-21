import { z } from "zod";
import { admin, json } from "@/lib/flatcode/admin";
import { readJson } from "@/lib/flatcode/completion";
import { enabledEssentials, essentialTool, setEssential } from "@/lib/flatcode/essentials-settings";
import { publicOrigin } from "@/lib/http/public-origin";

export const runtime = "nodejs";

const change = z.strictObject({ tool: essentialTool, enabled: z.boolean() });

async function handle(req: Request) {
  const actor = await admin(req);
  if (actor instanceof Response) return actor;
  const { headers } = req;
  if ((headers.has("sec-fetch-site") && headers.get("sec-fetch-site") !== "same-origin") ||
      (headers.has("origin") && headers.get("origin") !== publicOrigin(req))) {
    return json({ error: "Use the Portal to manage built-in tools." }, 403);
  }
  if (req.method === "GET") return json({ enabled: enabledEssentials() });
  let body: unknown;
  try {
    body = await readJson(req, 1024);
  } catch (error) {
    return json({ error: "Send one built-in tool setting as JSON." }, error instanceof RangeError ? 413 : 400);
  }
  const input = change.safeParse(body);
  if (!input.success) return json({ error: "Choose a built-in tool and set enabled to true or false." }, 400);
  const enabled = setEssential(actor, input.data.tool, input.data.enabled);
  return enabled ? json({ enabled }) : json({ error: "Administrator access required." }, 403);
}

export { handle as GET, handle as PATCH };
