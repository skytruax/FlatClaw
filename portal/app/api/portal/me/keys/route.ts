import { auth } from "@/lib/auth/config";
import { memberKeys } from "@/lib/flatcode/member-keys";

async function handle(req: Request) {
  return memberKeys(req, (await auth())?.user?.id);
}

export { handle as GET, handle as POST, handle as DELETE };
