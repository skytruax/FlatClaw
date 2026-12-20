import { auth } from "@/lib/auth/config";
import { memberFiles } from "@/lib/flatcode/member-files";

async function handle(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return memberFiles(req, (await auth())?.user?.id, id);
}

export { handle as GET, handle as POST };
