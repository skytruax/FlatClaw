import { workspaceResponse } from "@/lib/flatcode/workspaces";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(req: Request) {
  return workspaceResponse(req);
}
