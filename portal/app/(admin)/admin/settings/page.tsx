import { requireAdmin } from "@/lib/auth/guards";
import { db, schema } from "@/lib/db/client";
import "@/lib/openclaw/services"; // registers plugins
import {
  listManagedMcpServices,
  isServiceEnabled,
  getHiddenServices,
} from "@/lib/openclaw/managed-mcp";
import ServiceVisibilityPanel from "@/components/services/ServiceVisibilityPanel";
import EssentialsPanel from "@/components/services/EssentialsPanel";
import GatewayCatalog from "@/components/flatcode/GatewayCatalog";
import { modelPresets } from "@/lib/flatcode/catalog";
import { enabledEssentials } from "@/lib/flatcode/essentials-settings";
import { PendingButton } from "@/components/PendingButton";
import { gatewayMode } from "@/lib/gateways/paths";
import { listGatewayRecords } from "@/lib/gateways/registry";
import {
  DEFAULT_MAX_OUTPUT_TOKENS,
  PRIVATE_PROVIDER_ID,
  SYNTHETIC_URL,
  privateInferenceProvider,
  clearInferenceSettings,
  readInferenceSettings,
  saveInferenceSettings,
} from "@/lib/settings/inference";
import { pushInferenceSettings } from "@/lib/settings/push-inference";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/shell/PageHeader";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Save the inference endpoint and write it into every gateway. Replaces
 * editing PROD_INFERENCE_URL on the Northflank service and redeploying.
 */
async function saveInference(formData: FormData) {
  "use server";
  await requireAdmin();
  let status: "ok" | "fail" = "ok";
  let msg = "";
  try {
    const url = String(formData.get("url") ?? "").trim();
    const modelId = String(formData.get("modelId") ?? "").trim();
    const contextWindow = Number(String(formData.get("contextWindow") ?? "").trim());
    const maxOutputTokens = Number(String(formData.get("maxOutputTokens") ?? "").trim()) || null;
    const imageModelId = String(formData.get("imageModelId") ?? "").trim() || null;
    const api = String(formData.get("api") ?? "").trim() || null;
    const typedKey = String(formData.get("apiKey") ?? "").trim();
    // empty field = keep the stored key; the checkbox removes it
    const apiKey = formData.get("clearApiKey") ? null : typedKey || undefined;
    saveInferenceSettings({ url: url || null, modelId, contextWindow, maxOutputTokens, imageModelId, api, apiKey });
    const pushed = await pushInferenceSettings({ keyReplaced: apiKey !== undefined });
    msg = `${pushed.updated.length} gateway config(s) updated`;
    if (pushed.failed.length) {
      status = "fail";
      msg += `; ${pushed.failed.length} not reached: ${pushed.failed.map((f) => `${f.agentId ?? "shared"}: ${f.error}`).join("; ")}`;
    }
  } catch (err) {
    console.error("[settings/inference] save failed:", err);
    status = "fail";
    msg = err instanceof Error ? err.message : String(err);
  }
  revalidatePath("/admin/settings");
  const params = new URLSearchParams({ op: "inference", status });
  if (msg) params.set("msg", msg.slice(0, 300));
  redirect(`/admin/settings?${params.toString()}`);
}

/** Forget the saved endpoint; PROD_INFERENCE_URL / PROD_MODEL_ID apply again. */
async function resetInference() {
  "use server";
  await requireAdmin();
  let status: "ok" | "fail" = "ok";
  let msg = "";
  try {
    clearInferenceSettings();
    const pushed = await pushInferenceSettings({ keyReplaced: true });
    msg = `back to the environment values; ${pushed.updated.length} gateway config(s) updated`;
    if (pushed.failed.length) status = "fail";
  } catch (err) {
    status = "fail";
    msg = err instanceof Error ? err.message : String(err);
  }
  revalidatePath("/admin/settings");
  const params = new URLSearchParams({ op: "inference", status });
  if (msg) params.set("msg", msg.slice(0, 300));
  redirect(`/admin/settings?${params.toString()}`);
}

export default async function SettingsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAdmin();
  const sp = (await searchParams) ?? {};
  const op = typeof sp.op === "string" ? sp.op : undefined;
  const status = typeof sp.status === "string" ? sp.status : undefined;
  const msg = typeof sp.msg === "string" ? sp.msg : undefined;

  const hidden = await getHiddenServices();
  const svcs = listManagedMcpServices();
  const initial = await Promise.all(
    svcs.map(async (s) => ({
      service: s.service,
      label: s.label,
      emoji: s.emoji ?? null,
      description: s.description,
      hidden: hidden.has(s.service),
      enabled: await isServiceEnabled(s.service),
    })),
  );
  const inference = readInferenceSettings();
  const users = db.select({ id: schema.users.id, email: schema.users.email }).from(schema.users).orderBy(schema.users.email).all();
  const setupSynthetic = sp.provider === "synthetic";
  const switching = setupSynthetic && inference.url !== SYNTHETIC_URL;
  const presets = modelPresets(inference);
  if (!presets.length && inference.url && inference.api !== "openai-responses" && inference.url !== SYNTHETIC_URL) {
    presets.push({ id: "primary", name: "Primary model", upstream: inference.modelId, context: inference.contextWindow,
      output: Math.min(inference.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS, inference.contextWindow - 1),
      images: inference.imageModelId === inference.modelId, places: 3 });
  }
  let privateProblem = false;
  try {
    const local = privateInferenceProvider();
    if (local) presets.push({
      id: "private", name: "Private SGLang", provider: PRIVATE_PROVIDER_ID, upstream: local.modelId,
      context: local.contextWindow, output: local.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS, images: false, places: 1,
    });
  } catch {
    privateProblem = true;
  }
  const perUser = gatewayMode() === "per-user";
  const gatewayCount = perUser ? (await listGatewayRecords()).length : 1;
  const inputClass =
    "fc-input w-full";

  return (
    <>
      <PageHeader
        eyebrow="Admin"
        title="Settings"
        description={<>Manage inference, the <a className="underline" href="#gateway-catalog">FlatClaw Gateway catalog</a>,{" "}
          <a className="underline" href="#built-in-tools">built-in tools</a> and <a className="underline" href="#service-visibility">service connections</a>.</>}
      />
      <div className="mx-auto max-w-4xl p-6 space-y-6">

      {op && status && (
        <div
          className={
            "rounded text-xs px-3 py-2 " +
            (status === "ok"
              ? "bg-[hsl(var(--brand-accent))/0.18] text-[hsl(var(--brand-accent))]"
              : "bg-red-50 text-red-700")
          }
        >
          {status === "ok" ? "✓ " : "⚠ "}
          {op === "inference" ? "Inference settings" : op}
          {status === "ok" ? " saved." : " failed."}
          {msg && <div className="mt-0.5 font-mono break-words">{msg}</div>}
        </div>
      )}

      <section id="inference" className="space-y-3 fc-card p-4" key={setupSynthetic ? "synthetic" : "current"}>
        <div>
          <h2 className="fc-card-title">Inference</h2>
          <p className="text-xs text-[hsl(var(--fc-fg-muted))] mt-1">
            OpenClaw&apos;s primary provider and default chat model. Use your own SGLang server or an
            OpenAI-compatible endpoint. Saving
            writes the provider into{" "}
            {perUser ? `all ${gatewayCount} per-user gateway configs` : "the gateway config"} at once,
            no redeploy. Changing the address moves unpinned primary models in FlatClaw Gateway.
            Private and imported Synthetic models never switch providers.
          </p>
          <p className="text-[11px] text-[hsl(var(--fc-fg-muted))] mt-1">
            Current source:{" "}
            <span className="font-medium text-[hsl(var(--fc-fg-secondary))]">
              {inference.source === "portal"
                ? "saved here"
                : inference.source === "env"
                  ? "the PROD_INFERENCE_URL environment variable"
                  : "none (no endpoint set anywhere)"}
            </span>
          </p>
        </div>
        {setupSynthetic && <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
          <strong>Set up Synthetic passthrough.</strong> Saving changes the primary endpoint for the entire tenant, including Portal chat.
          Synthetic receives prompts and attachments sent to its models. Review the defaults and save only when no sessions are running.
          {switching && " Enter a Synthetic key. The current provider's saved key will not carry over."}{" "}
          <a className="underline" href="/admin/gateway">Cancel</a>
        </div>}
        <form action={saveInference} className="grid grid-cols-1 gap-3 text-sm items-end sm:grid-cols-2">
          <label className="col-span-2 block">
            <span className="text-xs text-[hsl(var(--fc-fg-muted))]">Endpoint URL</span>
            <input name="url" type="url" readOnly={setupSynthetic} defaultValue={setupSynthetic ? SYNTHETIC_URL : inference.url ?? ""} placeholder="http://inference:8000/v1" className={inputClass} />
          </label>
          <label className="block">
            <span className="text-xs text-[hsl(var(--fc-fg-muted))]">Model id (as the server names it)</span>
            <input name="modelId" type="text" defaultValue={switching ? "hf:Amazon-FMR/Ergo" : inference.modelId} className={inputClass} />
          </label>
          <label className="block">
            <span className="text-xs text-[hsl(var(--fc-fg-muted))]">Context window (tokens)</span>
            <input name="contextWindow" type="number" min={1024} step={1024} defaultValue={switching ? 524288 : inference.contextWindow} className={inputClass} />
          </label>
          <label className="block">
            <span className="text-xs text-[hsl(var(--fc-fg-muted))]">Model for images (optional; same endpoint, used when the model above cannot read them)</span>
            <input name="imageModelId" type="text" defaultValue={switching ? "" : inference.imageModelId ?? ""} placeholder="none" className={inputClass} />
          </label>
          <label className="block">
            <span className="text-xs text-[hsl(var(--fc-fg-muted))]">Longest answer (tokens)</span>
            <input name="maxOutputTokens" type="number" min={256} step={1} defaultValue={switching ? 65536 : inference.maxOutputTokens ?? ""} placeholder={String(DEFAULT_MAX_OUTPUT_TOKENS)} className={inputClass} />
          </label>
          <label className="block">
            <span className="text-xs text-[hsl(var(--fc-fg-muted))]">Wire protocol (self-hosted: chat completions; OpenAI hosted reasoning models: Responses)</span>
            <select name="api" defaultValue={setupSynthetic ? "openai-completions" : inference.api ?? "openai-completions"} className={inputClass}>
              <option value="openai-completions">Chat completions</option>
              <option value="openai-responses">Responses API</option>
            </select>
          </label>
          <label className="block">
            <span className="text-xs text-[hsl(var(--fc-fg-muted))]">API key ({switching ? "Synthetic" : inference.apiKey ? "set; leave empty to keep it" : "none set"})</span>
            <input name="apiKey" type="password" autoComplete="off" required={switching} placeholder={switching ? "Synthetic API key" : inference.apiKey ? "unchanged" : "only for a hosted endpoint"} className={inputClass} />
          </label>
          {inference.apiKey && !switching && (
            <label className="col-span-2 flex items-center gap-2 text-xs text-[hsl(var(--fc-fg-muted))]">
              <input name="clearApiKey" type="checkbox" value="1" /> Remove the stored API key
            </label>
          )}
          <div className="col-span-2 flex items-center justify-end gap-3">
            <PendingButton
              pendingLabel="Saving…"
              className="fc-btn fc-btn-primary disabled:opacity-70"
            >
              Save and apply
            </PendingButton>
          </div>
        </form>
        {inference.source === "portal" && (
          <form action={resetInference} className="flex justify-end">
            <PendingButton pendingLabel="Resetting…" className="text-xs text-[hsl(var(--fc-fg-muted))] hover:underline">
              Forget the saved values and use the environment again
            </PendingButton>
          </form>
        )}
      </section>

      {privateProblem && <p role="alert">Check the private OpenClaw provider settings on the control server before syncing models.</p>}
      <GatewayCatalog presets={presets} users={users}
        primary={!inference.url ? "missing" : inference.api === "openai-responses" ? "responses" : "chat"}
        key={JSON.stringify([inference.modelId, inference.contextWindow, inference.maxOutputTokens, inference.imageModelId])} />

      <EssentialsPanel initial={enabledEssentials()} />

      <section id="service-visibility" className="space-y-3">
        <div>
          <h2 className="fc-card-title">
            Service connections
          </h2>
          <p className="text-xs text-[hsl(var(--fc-fg-muted))] mt-1">
            <strong>Visible</strong> shows the connection card. <strong>Enabled</strong> lets assigned members use the service.
            Hiding the card does not disable existing connections. Turning off the service affects the entire Portal.
          </p>
        </div>
        <ServiceVisibilityPanel initial={initial} />
      </section>
      </div>
    </>
  );
}
