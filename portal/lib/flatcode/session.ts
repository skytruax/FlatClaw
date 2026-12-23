import { isDeepStrictEqual } from "node:util";
import { publicUrl } from "@/lib/http/public-origin";
import { SYNTHETIC_URL } from "@/lib/settings/inference-config";
import { refused, type GatewayUser } from "./access";
import { serviceInventory } from "./connections";
import { enabledEssentials } from "./essentials-settings";
import { modelRoutes, modelSelection } from "./model-policy";
import { panelConfig } from "./panel-config";
import { approvalTools } from "./write-policy";

export async function sessionPolicy(req: Request, user: GatewayUser, recheck: () => GatewayUser | Response,
  includeEssentials = req.headers.get("x-flatclaw-essentials") === "1") {
  const result = await modelRoutes(user, user.access.modelIds);
  const { routes, access } = modelSelection(user.access, result.routes);
  const models = routes.map(r => ({ ...r.model, synthetic: r.url === SYNTHETIC_URL }));
  if (!models.some(m => m.id === access.defaultModelId)) {
    return refused(503, "inference_unavailable", result.problem ?? "Ask your administrator to check your default model.");
  }
  const { services, details } = await serviceInventory(user.userId, {
    crateId: user.crateId, requested: user.agentId ? access.services : [],
  });
  const live = recheck();
  if (live instanceof Response) return live;
  if (!isDeepStrictEqual(user, live)) return refused(409, "access_changed", "Your assignments changed. Refresh this workspace.");
  const essentials = includeEssentials && user.agentId ? enabledEssentials() : [];
  // Invalidate cached tool consent independently of the connection's credential revision.
  const tools = services.map(s => ({ ...s, reviews: approvalTools(user.crateId, s.id) }));
  const config = panelConfig({ ...user, access }, models, tools, publicUrl("/me/approvals", req).href, essentials);
  const panel = includeEssentials ? { ...config, builtInTools: essentials, ...details } : config;
  return { panel, services, routes, essentials };
}
