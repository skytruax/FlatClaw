import { eq } from "drizzle-orm";
import { auth } from "@/lib/auth/config";
import { db, schema } from "@/lib/db/client";
import { cratesFor } from "@/lib/flatcode/crates";
import { personalServices } from "@/lib/flatcode/addon-access";
import { json } from "@/lib/flatcode/admin";
import { publicOrigin } from "@/lib/http/public-origin";
import { isServiceEnabled, isServiceHidden, type ManagedMcpService } from "@/lib/openclaw/managed-mcp";

export function memberService(svc: ManagedMcpService) {
  return svc.crateOnly || svc.service === "google" || svc.service === "jira";
}

export function assignedServices(userId: string) {
  return new Set([...personalServices(userId), ...cratesFor(userId).flatMap((crate) => crate.services.map((item) => item.id))]);
}

// The member query flag can only narrow access. A missing flag never turns
// a member into an admin, and a stale JWT cannot grant admin privileges.
export async function serviceActor(req: Request, userId: string, member = new URL(req.url).searchParams.has("member")) {
  const session = await auth();
  return liveServiceActor(req, userId, member, session?.user);
}

export function liveServiceActor(req: Request, userId: string, member: boolean, user?: { id: string; role: string }) {
  const actorId = user?.id;
  if (!actorId) return json({ error: "Sign in to the Portal." }, 401);
  const { users } = schema;
  const actor = db.select({ role: users.role }).from(users).where(eq(users.id, actorId)).get();
  const isAdmin = !member && actor?.role === "admin" && user.role === "admin";
  if (!actor || (!isAdmin && actorId !== userId)) return json({ error: "Forbidden." }, 403);
  if (actorId !== userId && !db.select({ id: users.id }).from(users).where(eq(users.id, userId)).get()) {
    return json({ error: "Unknown user." }, 404);
  }
  if (req.method !== "GET") {
    if (req.headers.get("origin") !== publicOrigin(req)) return json({ error: "Use the Portal to make this change." }, 403);
    if (req.method !== "DELETE" && req.headers.get("content-type")?.split(";")[0] !== "application/json") {
      return json({ error: "JSON required." }, 415);
    }
  }
  return { actorId, isAdmin };
}

export async function canConnect(actor: { actorId: string; isAdmin: boolean }, userId: string, svc: ManagedMcpService) {
  if (svc.bundle?.accountless) return false;
  if (!memberService(svc)) return actor.isAdmin;
  if (userId !== actor.actorId) return false;
  if (actor.isAdmin && !svc.crateOnly) return true;
  return assignedServices(userId).has(svc.service) && await isServiceEnabled(svc.service) && !await isServiceHidden(svc.service);
}
