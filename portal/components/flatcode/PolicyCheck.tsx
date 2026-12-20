import { useState } from "react";
import { Ban, CheckCircle2 } from "lucide-react";
import { PRIVATE_PROVIDER_ID } from "@/lib/settings/inference-config";
import { modelGroups, modelSource } from "@/lib/flatcode/model-groups";
import type { GatewayData } from "./AccessCard";
import { keyExpired } from "./DeviceKeys";

// Explain the saved assignments only. No device credential or tool call is needed.
export function checkAssignment(data: GatewayData, keyId: string, target: string) {
  const { access, models, used } = data;
  const key = data.keys.find(k => k.id === keyId);
  const passed: string[] = [];
  const blocked = (reason: string) => ({ status: "Blocked", reason, passed });
  if (!access.enabled) return blocked("FlatClaw Gateway is disabled for this user.");
  passed.push("Gateway enabled for this user");
  if (!key) return blocked("Create a device key for this installation.");
  if (key.revokedAt) return blocked("This device key was revoked.");
  if (keyExpired(key)) return blocked("This device key expired.");
  passed.push("Device key active");
  const [kind, id] = target.split(":");
  if (kind === "folder") {
    if (!access.workspaceIds.includes(id)) return blocked("This user is not a member of this shared folder.");
    if (!data.spaces.some(s => s.id === id)) return blocked("This folder is no longer in the catalog.");
    passed.push("Shared folder assigned");
    return { status: "Member", passed, reason: "Members can browse uploaded files. Opening the folder does not send its contents to a model." };
  }
  if (!data.hasAgent) return blocked("Provision an OpenClaw agent to start an app session.");
  if (kind === "service") {
    if (!access.services.includes(id)) return blocked("This connection is not assigned to the user.");
    passed.push("Company connection assigned");
    if (!data.services.some(s => s.id === id)) return blocked("Check the tenant service and the user's connection.");
    passed.push("Service enabled and account connected");
    return { status: "Assigned", passed, reason: "OpenClaw tool permissions still apply. The connector may require approval before an action runs." };
  }
  if (!access.modelIds.includes(id)) return blocked("This model is not assigned to the user.");
  passed.push("Model assigned");
  if (data.modelProblem) return blocked(data.modelProblem);
  if (data.unavailable.some(m => m.id === id && m.denied)) return blocked("The OpenClaw agent policy denies this model.");
  const model = models.find(m => m.id === id);
  if (!model) return blocked("This model is unavailable. The Gateway does not substitute another model.");
  passed.push("OpenClaw agent allows this model");
  if (access.weeklyTokenLimit !== null && used >= access.weeklyTokenLimit) return blocked("Weekly limit reached. Usage resets Monday at 00:00 UTC.");
  passed.push(access.weeklyTokenLimit === null ? "No weekly limit" : `${(access.weeklyTokenLimit - used).toLocaleString("en-US")} tokens remaining this week`);
  if (model.synthetic) return { status: "Eligible", passed, reason: "The Gateway sends this request to Synthetic. The provider key stays on the server." };
  return { status: "Eligible", passed, reason: model.provider === PRIVATE_PROVIDER_ID
    ? "This model uses the private endpoint. If it goes offline, the request stops without switching to a hosted provider."
    : "This model uses the primary endpoint." };
}

export function PolicyCheck({ data }: { data: GatewayData }) {
  const active = data.keys.find(key => !key.revokedAt && !keyExpired(key));
  const [keyId, setKeyId] = useState(active?.id ?? data.keys[0]?.id ?? "");
  const groups = [
    { kind: "model", label: "Unavailable models", options: data.unavailable, assigned: data.access.modelIds.filter(id => !data.models.some(m => m.id === id)) },
    { kind: "service", label: "Company connections", options: [...data.services, ...data.setup], assigned: data.access.services },
    { kind: "folder", label: "Shared folders", options: data.spaces, assigned: data.access.workspaceIds },
  ].map(({ kind, label, options, assigned }) => ({ kind, label, options: [
    ...options, ...assigned.filter(id => !options.some(o => o.id === id)).map(id => ({ id, name: id })),
  ] }));
  const [target, setTarget] = useState(data.access.defaultModelId ? `model:${data.access.defaultModelId}` : "");
  const { status, reason, passed } = checkAssignment(data, keyId, target);
  const canStart = data.hasAgent && !data.modelProblem && data.models.some(m => m.id === data.access.defaultModelId);
  const labels = new Set<string>();
  const repeated = new Set<string>();
  for (const key of data.keys) {
    if (labels.has(key.label)) repeated.add(key.label);
    labels.add(key.label);
  }
  const blocked = status === "Blocked";
  const Icon = blocked ? Ban : CheckCircle2;
  return (
    <>
      <label className="block font-medium">Device key
        <select className="fc-input mt-1" value={keyId} disabled={!data.keys.length} onChange={e => setKeyId(e.target.value)}>
          {!data.keys.length && <option value="">No keys</option>}
          {data.keys.map(key => <option key={key.id} value={key.id}>{key.label}{repeated.has(key.label) && ` (${key.id})`}{key.revokedAt ? " - revoked" : keyExpired(key) ? " - expired" : ""}</option>)}
        </select>
      </label>
      <label className="block font-medium">Request
        <select className="fc-input mt-1" value={target} onChange={e => setTarget(e.target.value)}>
          {!target && <option value="">Choose a request</option>}
          {modelGroups(data.models, modelSource).map(([label, models]) => <optgroup key={label} label={label}>
            {models.map(m => <option key={m.id} value={`model:${m.id}`}>{m.name}</option>)}
          </optgroup>)}
          {groups.map(({ kind, label, options }) => options.length > 0 && <optgroup key={kind} label={label}>
            {options.map(o => <option key={o.id} value={`${kind}:${o.id}`}>{o.name}</option>)}
          </optgroup>)}
        </select>
      </label>
      <div role="status" aria-atomic="true" className="space-y-3">
        {passed.length > 0 && <ul className="space-y-1.5">
          {passed.map(step => <li className="flex items-center gap-2" key={step}>
            <CheckCircle2 className="shrink-0 text-emerald-700" size={16} aria-hidden />{step}
          </li>)}
        </ul>}
        <div className={`space-y-1 rounded-lg border-l-4 p-4 ${blocked ? "border-rose-600 bg-rose-50 text-rose-950" : "border-emerald-600 bg-emerald-50 text-emerald-950"}`}>
          <strong className="flex items-center gap-2"><Icon size={17} aria-hidden />{status}</strong>
          <p>{reason}</p>
        </div>
        {!blocked && !canStart && <p className="rounded-lg bg-amber-50 p-3 text-amber-950">New app sessions cannot start. Check the OpenClaw agent and its assigned default model.</p>}
      </div>
      <p className="text-xs leading-relaxed text-[hsl(var(--fc-fg-secondary))]">This check uses saved settings. It does not contact models or run tools. Reopen it after changes. The Gateway checks each request when it arrives.</p>
    </>
  );
}
