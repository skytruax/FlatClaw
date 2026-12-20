import { authorize, refused } from "@/lib/flatcode/access";
import { modelRoutes, modelSelection } from "@/lib/flatcode/model-policy";
import { SYNTHETIC_URL } from "@/lib/settings/inference-config";
import { connectedServices } from "@/lib/flatcode/connections";
import { panelConfig, sessionResponse } from "@/lib/flatcode/panel-config";
import { publicUrl } from "@/lib/http/public-origin";
import { isDeepStrictEqual } from "node:util";

export async function GET(req: Request) {
  const user = authorize(req);
  if (user instanceof Response) return user;
  const result = await modelRoutes(user, user.access.modelIds);
  const { routes, access } = modelSelection(user.access, result.routes);
  const models = routes.map(r => ({ ...r.model, synthetic: r.url === SYNTHETIC_URL }));
  if (!models.some((m) => m.id === access.defaultModelId)) {
    return refused(503, "inference_unavailable", result.problem ?? "Ask your administrator to check your default model.");
  }
  const services = user.agentId && access.services.length ? await connectedServices(user.userId, user.crateId) : [];
  const live = authorize(req);
  if (live instanceof Response) return live;
  if (!isDeepStrictEqual(user, live)) return refused(409, "access_changed", "Your assignments changed. Refresh this workspace.");
  return sessionResponse(req, panelConfig({ ...user, access }, models, services, publicUrl("/me/approvals", req).href));
}
