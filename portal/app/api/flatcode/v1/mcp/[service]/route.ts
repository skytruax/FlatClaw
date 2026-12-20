import { authorize } from "@/lib/flatcode/access";
import { handleMcp } from "@/lib/flatcode/connections";

export const runtime = "nodejs";

export async function POST(req: Request, { params }: { params: Promise<{ service: string }> }) {
  const user = authorize(req);
  if (user instanceof Response) return user;
  return handleMcp(req, user, (await params).service);
}

// A stateless endpoint offers neither a standing SSE stream nor a session to delete.
export { POST as GET, POST as DELETE };
