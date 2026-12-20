import { auth } from "@/lib/auth/config";
import { memberPairing } from "@/lib/openclaw/services/figma-canvas/http";

export const runtime = "nodejs";

export async function POST(req: Request) {
  return memberPairing(req, (await auth())?.user?.id);
}
