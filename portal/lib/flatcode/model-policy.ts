import { assertAgentId, gatewayMode } from "@/lib/gateways/paths";
import { clientForRecord, gatewayRecord } from "@/lib/gateways/registry";
import { getGatewayClient } from "@/lib/openclaw/adapter";
import { findAgentEntry, type ConfigBlob } from "@/lib/openclaw/agent-roster";
import { readGatewayConfig } from "@/lib/openclaw/gateway-config";
import {
  DEFAULT_MAX_OUTPUT_TOKENS, INFERENCE_PROVIDER_ID, PRIVATE_PROVIDER_ID, privateInferenceProvider,
  readInferenceSettings, syntheticReady, SYNTHETIC_URL, type inferenceProviderEntry,
} from "@/lib/settings/inference";
import type { Access, GatewayUser } from "./access";
import { catalog, modelPresets, modelRef, type Model } from "./catalog";
import { levelsFor, type ReasoningRules } from "./reasoning";

type Provider = NonNullable<ReturnType<typeof inferenceProviderEntry>>;
type Inventory = ConfigBlob & { models?: { providers?: Record<string, Provider> } };
type Choice = { provider: string; id: string; manualSelectionAllowed?: boolean; available?: boolean };
type Route = { model: Model; url: string; apiKey?: string | null };

export function validReasoning(routes: Route[], rules: ReasoningRules = {}) {
  return Object.entries(rules).every(([id, rule]) => routes.some(({ model, url }) =>
    id === model.id && levelsFor(model.upstream, url === SYNTHETIC_URL).includes(rule.level)));
}

/** The Portal may narrow an agent's choices, never grant one OpenClaw denied.
 * config.get redacts credentials: use the matching provider's settings, not the
 * returned key, and never send those credentials to a different destination. */
export async function modelRoutes({ userId, agentId }: Pick<GatewayUser, "userId" | "agentId">, ids?: string[]) {
  const routes: Route[] = [];
  const denied = new Set<string>();
  if (!agentId) return { routes, denied, problem: "Provision an OpenClaw agent first." };
  try {
    assertAgentId(agentId);
    let client;
    if (gatewayMode() === "per-user") {
      const record = await gatewayRecord(agentId);
      if (!record || record.userId !== userId) return { routes, denied, problem: "Check this agent's gateway assignment." };
      client = clientForRecord(record);
    } else {
      client = getGatewayClient();
    }
    const [{ blob }, { models }] = await Promise.all([
      readGatewayConfig<Inventory>(client),
      client.call<{ models: Choice[] }>("models.list", { agentId, view: "provider-config" }),
    ]);
    const agent = findAgentEntry(blob, agentId);
    if (!agent) return { routes, denied, problem: "Repair the missing OpenClaw agent before enabling access." };
    const primary = agent.model ?? blob.agents?.defaults?.model;
    const defaultRef = typeof primary === "string" ? primary : (primary as { primary?: string } | null)?.primary;
    const settings = readInferenceSettings();
    const aliases = catalog();
    // Older device profiles could follow an agent's primary model. Keep that ID
    // working, but never offer the gateway itself as a new grant.
    if (ids?.includes("default") && defaultRef) {
      const named = aliases.find(m => modelRef(m) === defaultRef && (!m.passthrough || syntheticReady(settings)))
        ?? modelPresets(settings).find(m => modelRef(m) === defaultRef);
      aliases.push({ id: "default", name: named?.name ?? "Primary model", upstream: settings.modelId,
        context: settings.contextWindow, output: settings.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
        images: false, places: 3 });
    }
    for (const alias of aliases) {
      if (ids && !ids.includes(alias.id)) continue;
      if (alias.passthrough && !syntheticReady(settings)) continue;
      const inherited = alias.id === "default";
      const ref = inherited ? defaultRef : modelRef(alias);
      const choice = models.find(m => `${m.provider}/${m.id}` === ref);
      if (!choice || choice.manualSelectionAllowed !== true) {
        if (choice) denied.add(alias.id);
        continue;
      }
      const { provider, id } = choice;
      if (provider !== INFERENCE_PROVIDER_ID && provider !== PRIVATE_PROVIDER_ID) continue;
      if (provider === INFERENCE_PROVIDER_ID && settings.url === SYNTHETIC_URL && !syntheticReady(settings)) continue;
      const source = provider === PRIVATE_PROVIDER_ID ? privateInferenceProvider() : settings;
      const live = blob.models?.providers?.[provider];
      const entry = live?.models.find(m => m.id === id);
      if (!source?.url || !live || !entry || choice.available === false || live.baseUrl !== source.url ||
          live.api !== "openai-completions" || entry.api !== "openai-completions" ||
          (provider === PRIVATE_PROVIDER_ID ? source.modelId !== id : settings.api === "openai-responses")) continue;
      const context = Math.min(source.contextWindow, entry.contextWindow, inherited ? Infinity : alias.context);
      const output = Math.min(source.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS, entry.maxTokens, context - 1, inherited ? Infinity : alias.output);
      if (!Number.isSafeInteger(context) || !Number.isSafeInteger(output) || output < 1) continue;
      const images = entry.input.includes("image") && (inherited || alias.images);
      routes.push({ model: { ...alias, provider, upstream: id, context, output, images }, url: source.url, apiKey: source.apiKey });
    }
    return { routes, denied, problem: null };
  } catch {
    // RPC errors may include configuration. Return no partial inventory.
    return { routes: [], denied, problem: "Could not verify OpenClaw model access. Check the gateway and refresh." };
  }
}

// Device discovery can collapse only routes the user already holds. The admin
// editor can also offer a matching named grant, persisted only on explicit save.
export function modelSelection(access: Access, routes: Route[]) {
  const inherited = routes.find(r => r.model.id === "default");
  if (!inherited) return { access, routes };
  const matches = routes.filter(r => r !== inherited && modelRef(r.model) === modelRef(inherited.model));
  const named = matches.find(r => access.modelIds.includes(r.model.id)) ?? matches[0];
  if (!named) return { access, routes };
  const replace = (id: string) => id === "default" ? named.model.id : id;
  return {
    access: { ...access, modelIds: [...new Set(access.modelIds.map(replace))], defaultModelId: replace(access.defaultModelId) },
    routes: routes.filter(r => r !== inherited),
  };
}

export async function userModelChoices(owner: Pick<GatewayUser, "userId" | "agentId">, saved: Access) {
  const registered = catalog();
  const ids = registered.map(m => m.id);
  if (saved.modelIds.includes("default")) ids.push("default");
  const result = await modelRoutes(owner, ids);
  const { access, routes } = modelSelection(saved, result.routes);
  return {
    access,
    replacesPrimary: saved.modelIds.includes("default") && !access.modelIds.includes("default"),
    models: routes.map(({ model: { id, name, provider, upstream }, url }) => ({ id, name, provider, synthetic: url === SYNTHETIC_URL,
      levels: id === "default" ? [] : levelsFor(upstream, url === SYNTHETIC_URL) })),
    modelProblem: result.problem,
    unavailable: result.problem ? [] : registered.filter(m => !routes.some(r => r.model.id === m.id))
      .map(({ id, name }) => ({ id, name, denied: result.denied.has(id) })),
  };
}
