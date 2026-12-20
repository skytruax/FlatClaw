import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { publicOrigin } from "@/lib/http/public-origin";
import { json } from "./admin";

// The session may outlive the account or an agent assignment. Never use a
// request's target user, workspace owner or Chat As identity here.
export function liveMember(sessionId: string | undefined) {
  if (!sessionId) return null;
  const { users } = schema;
  return db.select({ userId: users.id, agentId: users.agentId, name: users.email })
    .from(users).where(eq(users.id, sessionId)).get();
}

export function memberRequest(req: Request, sessionId: string | undefined, contentType: string) {
  const member = liveMember(sessionId);
  if (!member) return json({ error: "Sign in to the Portal." }, 401);
  if (req.method !== "GET" && req.method !== "HEAD") {
    const site = req.headers.get("sec-fetch-site");
    if ((site && site !== "same-origin") || req.headers.get("origin") !== publicOrigin(req)) {
      return json({ error: "Use the Portal to make this change." }, 403);
    }
    if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== contentType) {
      return json({ error: "Unsupported content type." }, 415);
    }
  }
  return member;
}
