import { auth } from "@/lib/auth/config";
import { changeAddon } from "@/lib/flatcode/addons";

export async function POST(req: Request) {
  return changeAddon(req, (await auth())?.user);
}
