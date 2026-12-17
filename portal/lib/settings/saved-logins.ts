/**
 * The portal's own key is the only one a gateway may send to the model endpoint.
 *
 * OpenClaw tries a login saved in its own store (an "auth profile") before the
 * key in the config, and a saved login outlives a change of endpoint. After a
 * switch, the first request of every chat then carries the previous provider's
 * key to the new address. The new provider refuses it, OpenClaw marks the
 * provider as having an auth issue, and the chats after that get no reply
 * (seen 2026-12-16). No config key prevents this: an explicit `auth.order`
 * that leaves the login out still falls back to it, and an empty one disables
 * the provider (both tried on 2026.12.1). So the logins are removed, through
 * the running gateway, before a new endpoint is written.
 *
 * Removing a login also clears the key in the provider entry. The caller has
 * to write the inference settings afterwards.
 */
import { INFERENCE_PROVIDER_ID } from "./inference-config";

interface GatewayCaller {
  call(method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<unknown>;
}

async function savedLogins(client: GatewayCaller, agentId: string): Promise<string[]> {
  const r = (await client.call("models.authStatus", { agentId })) as {
    providers?: Array<{ provider?: string; profiles?: Array<{ profileId?: string }> }>;
  };
  return (r.providers ?? [])
    .filter((p) => p.provider === INFERENCE_PROVIDER_ID)
    .flatMap((p) => p.profiles ?? [])
    .flatMap((p) => (p.profileId ? [p.profileId] : []));
}

/**
 * Remove every saved login for the portal's provider id. Every agent is asked:
 * a login can be shared or belong to one agent. Returns the ids removed.
 * Throws when one is still there afterwards, so that no caller goes on to
 * point the gateway at a new address.
 */
export async function removeSavedLogins(client: GatewayCaller): Promise<string[]> {
  const { agents = [] } = (await client.call("agents.list", {})) as { agents?: Array<{ id?: string }> };
  const agentIds = agents.flatMap((a) => (a.id ? [a.id] : []));
  const removed = new Set<string>();
  for (const agentId of agentIds) {
    const profileIds = await savedLogins(client, agentId);
    if (!profileIds.length) continue;
    await client.call("models.authLogout", { agentId, provider: INFERENCE_PROVIDER_ID, profileIds }, 60_000);
    for (const id of profileIds) removed.add(id);
  }
  if (!removed.size) return [];
  for (const agentId of agentIds) {
    const left = await savedLogins(client, agentId);
    if (left.length) throw new Error(`the gateway still holds saved logins for ${agentId}: ${left.join(", ")}`);
  }
  return [...removed];
}
