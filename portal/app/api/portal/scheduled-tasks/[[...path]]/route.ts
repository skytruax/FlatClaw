import { auth } from "@/lib/auth/config";
import { json } from "@/lib/flatcode/admin";
import { publicOrigin } from "@/lib/http/public-origin";
import { scheduledTasks } from "@/lib/scheduler/tasks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const user = (await auth())?.user;
  if (!user?.id) return json({ error: "unauthorized" }, 401);
  if (req.method !== "GET") {
    const site = req.headers.get("sec-fetch-site");
    if ((site && site !== "same-origin") || req.headers.get("origin") !== publicOrigin(req)) {
      return json({ error: "Use the Portal to make this change." }, 403);
    }
  }
  return scheduledTasks(req, { id: user.id, admin: user.role === "admin" }, (await params).path ?? []);
}

export { GET as POST, GET as PATCH, GET as DELETE };
