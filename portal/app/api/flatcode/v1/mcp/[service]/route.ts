import { authorize } from "@/lib/flatcode/access";
import { handleMcp } from "@/lib/flatcode/connections";
import { handleEssentials } from "@/lib/flatcode/essentials";

export const runtime = "nodejs";

export async function POST(req: Request, { params }: { params: Promise<{ service: string }> }) {
  const user = authorize(req);
  if (user instanceof Response) return user;
  const { service } = await params;
  return service === "essentials" ? handleEssentials(req, user) : handleMcp(req, user, service);
}

// A stateless endpoint offers neither a standing SSE stream nor a session to delete.
export { POST as GET, POST as DELETE };
