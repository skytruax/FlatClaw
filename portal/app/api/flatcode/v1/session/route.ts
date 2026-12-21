import { authorize } from "@/lib/flatcode/access";
import { sessionResponse } from "@/lib/flatcode/panel-config";
import { sessionPolicy } from "@/lib/flatcode/session";

export async function GET(req: Request) {
  const user = authorize(req);
  if (user instanceof Response) return user;
  const policy = await sessionPolicy(req, user, () => authorize(req));
  return policy instanceof Response ? policy : sessionResponse(req, policy.panel);
}
