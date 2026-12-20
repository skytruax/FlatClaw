import { workspaceResponse } from "@/lib/flatcode/workspaces";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return workspaceResponse(req, (await params).id);
}

export const POST = GET;
