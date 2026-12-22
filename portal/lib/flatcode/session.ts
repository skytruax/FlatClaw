import { isDeepStrictEqual } from "node:util";
import { publicUrl } from "@/lib/http/public-origin";
import { SYNTHETIC_URL } from "@/lib/settings/inference-config";
import { refused, type GatewayUser } from "./access";
import { connectedServices } from "./connections";
import { serviceModeFor } from "./crates";
import { enabledEssentials } from "./essentials-settings";
import { modelRoutes, modelSelection } from "./model-policy";
import { panelConfig } from "./panel-config";

export async function sessionPolicy(req: Request, user: GatewayUser, recheck: () => GatewayUser | Response,
  includeEssentials = req.headers.get("x-flatclaw-essentials") === "1") {
  const result = await modelRoutes(user, user.access.modelIds);
  const { routes, access } = modelSelection(user.access, result.routes);
  const models = routes.map(r => ({ ...r.model, synthetic: r.url === SYNTHETIC_URL }));
  if (!models.some(m => m.id === access.defaultModelId)) {
    return refused(503, "inference_unavailable", result.problem ?? "Ask your administrator to check your default model.");
  }
  const services = user.agentId && access.services.length ? await connectedServices(user.userId, user.crateId) : [];
  const live = recheck();
  if (live instanceof Response) return live;
  if (!isDeepStrictEqual(user, live)) return refused(409, "access_changed", "Your assignments changed. Refresh this workspace.");
  const essentials = includeEssentials && user.agentId ? enabledEssentials() : [];
  const config = panelConfig({ ...user, access }, models, services, publicUrl("/me/approvals", req).href, essentials);
  const crate = user.crateId;
  const panel = includeEssentials ? {
    ...config, builtInTools: essentials,
    connectionAccess: Object.fromEntries(Object.keys(config.config.mcp).flatMap(id => {
      if (id === "essentials") return [];
      const mode = serviceModeFor(user.userId, crate ?? "personal", id);
      return mode ? [[id, mode]] : [];
    })),
  } : config;
  return { panel, services, routes, essentials };
}
