import { auth } from "@/lib/auth/config";
import { refused } from "@/lib/flatcode/access";
import { browserGateway } from "@/lib/flatcode/browser";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    const session = await auth();
    return await browserGateway(req, session?.user?.id, (await params).path);
  } catch {
    // Provider and parser diagnostics can include credentials or chat text.
    return refused(502, "upstream_error", "The Gateway could not complete this request. Please try again.");
  }
}

export { handle as GET, handle as POST };
