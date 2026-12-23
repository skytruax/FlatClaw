import { auth } from "@/lib/auth/config";
import { refused } from "@/lib/flatcode/access";
import { browserGateway } from "@/lib/flatcode/browser";
import { reportFailure } from "@/lib/http/failure";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    const session = await auth();
    return await browserGateway(req, session?.user?.id, (await params).path);
  } catch (error) {
    // Provider and parser diagnostics can include credentials or chat text, so
    // the caller gets one sentence and the log gets the type of the failure.
    // A closed tab ends its own request and is not a failure.
    if (!req.signal.aborted) reportFailure("Browser Gateway request could not be completed", error);
    return refused(502, "upstream_error", "The Gateway could not complete this request. Please try again.");
  }
}

export { handle as GET, handle as POST };
