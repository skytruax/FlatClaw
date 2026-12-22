import { authorize, deviceUser, refused } from "@/lib/flatcode/access";
import { scheduledTasks } from "@/lib/scheduler/tasks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const user = authorize(req);
  if (user instanceof Response) return user;
  if (req.headers.has("x-flatclaw-workspace")) return refused(400, "account_only", "Scheduled tasks belong to your account.");
  if (!user.agentId) return refused(403, "no_agent", "Scheduled tasks require a personal agent.");
  return scheduledTasks(req, {
    id: user.userId, admin: false,
    deviceValid(agentId) {
      const current = deviceUser(user.keyId);
      return current?.userId === user.userId && current.agentId === agentId && agentId === user.agentId;
    },
  }, (await params).path ?? []);
}

export { GET as POST, GET as PATCH, GET as DELETE };
