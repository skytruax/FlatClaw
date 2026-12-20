import { authorize, refused } from "@/lib/flatcode/access";
import { upstreamError } from "@/lib/flatcode/completion";
import { chatCompletion, listModels } from "@/lib/flatcode/models";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    const user = authorize(req);
    if (user instanceof Response) return user;
    const { path } = await params;
    if (req.method === "GET" && path.length === 1 && path[0] === "models") return await listModels(user);
    if (req.method === "POST" && path.length === 2 && path[0] === "chat" && path[1] === "completions") {
      return await chatCompletion(req, user);
    }
    return refused(404, "not_found", "That route is not available.");
  } catch {
    // Fetch, JSON parser and settings errors can contain private data.
    return Response.json(upstreamError, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE, handle as HEAD, handle as OPTIONS };
