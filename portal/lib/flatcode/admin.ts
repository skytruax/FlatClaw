import { eq } from "drizzle-orm";
import { auth } from "@/lib/auth/config";
import { db, schema } from "@/lib/db/client";
import { publicOrigin } from "@/lib/http/public-origin";

export function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

export async function admin(req: Request) {
  const session = await auth();
  if (!session?.user) return json({ error: "Sign in to the Portal." }, 401);
  const { users } = schema;
  const live = db.select({ role: users.role }).from(users).where(eq(users.id, session.user.id)).get();
  if (live?.role !== "admin" || session.user.role !== "admin") return json({ error: "Administrator access required." }, 403);
  if (req.method !== "GET") {
    if (req.headers.get("origin") !== publicOrigin(req)) return json({ error: "Use the Portal to make this change." }, 403);
    if (req.method !== "DELETE" && req.headers.get("content-type")?.split(";")[0] !== "application/json") {
      return json({ error: "JSON required." }, 415);
    }
  }
  return session.user.id;
}
