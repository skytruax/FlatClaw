/**
 * Write the current inference settings into every gateway this portal runs,
 * over RPC (the gateways stay up; a provider change hot-reloads). The
 * supervisor does the same offline before each per-user gateway starts, so a
 * gateway that was down when the admin saved still comes up with the new
 * values.
 *
 * Logins saved in a gateway's own store are removed first (saved-logins.ts).
 * A gateway where that fails keeps its old endpoint and is reported.
 * `keyReplaced`: the caller has just saved or removed an API key.
 */
import { listGatewayHandles } from "@/lib/gateways/registry";
import { updateGatewayConfig } from "@/lib/openclaw/gateway-config";
import { applyAppModels, applyInferenceSettings, openClawInferenceSettings } from "./inference";
import { removeSavedLogins } from "./saved-logins";

export async function pushInferenceSettings(opts: { keyReplaced?: boolean; privateKeyReplaced?: boolean; previousAppModels?: string[] } = {}): Promise<{ updated: Array<string | null>; failed: Array<{ agentId: string | null; error: string }> }> {
  const updated: Array<string | null> = [];
  const failed: Array<{ agentId: string | null; error: string }> = [];
  for (const handle of await listGatewayHandles()) {
    try {
      if (!opts.previousAppModels) {
        const logins = await removeSavedLogins(handle.client);
        if (logins.length) console.log(`[inference] ${handle.agentId ?? "shared gateway"}: removed ${logins.length} saved login(s)`);
      }
      const changed = await updateGatewayConfig(blob => {
        const settings = openClawInferenceSettings();
        if (opts.previousAppModels) applyAppModels(blob, settings, opts.previousAppModels);
        else applyInferenceSettings(blob, settings, opts);
      }, handle.client);
      if (changed) updated.push(handle.agentId);
    } catch (err) {
      failed.push({ agentId: handle.agentId, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { updated, failed };
}
