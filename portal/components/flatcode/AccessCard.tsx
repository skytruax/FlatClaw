"use client";

import { useState, type ReactNode } from "react";
import {
  ArrowUpRight, Boxes, Check, FolderClosed, Gauge, Plug, RefreshCw, Star, TextAlignStart,
  type LucideIcon,
} from "lucide-react";
import type { Access } from "@/lib/flatcode/access";
import type { Effort } from "@/lib/flatcode/reasoning";
import type { ServiceSetup } from "@/lib/flatcode/connections";
import { modelGroups, modelSource } from "@/lib/flatcode/model-groups";
import { ErrorMessage, GatewayHeader, GatewayLoad, Heading, request, type Option } from "./GatewayUI";
import DeviceKeys, { keyExpired, type DeviceKey } from "./DeviceKeys";

export interface GatewayData {
  access: Access;
  used: number;
  models: (Option & { provider: string; synthetic?: boolean; levels?: Effort[] })[];
  modelProblem: string | null;
  replacesPrimary?: boolean;
  unavailable: (Option & { denied: boolean })[];
  hasAgent: boolean;
  services: Option[];
  setup: ServiceSetup[];
  spaces: Option[];
  keys: DeviceKey[];
}

const catalogLink = {
  href: "/admin/settings#gateway-catalog",
  target: "_blank",
  rel: "noopener noreferrer",
  title: "Open the FlatClaw Gateway catalog in a new tab",
};
const link = "font-medium text-[hsl(var(--brand-accent-deep))] underline-offset-2 hover:underline";

function ServiceSetupList({ data }: { data: GatewayData }) {
  if (!data.hasAgent) return null;
  if (!data.setup.length) return null;
  const steps = {
    show: <a {...catalogLink} className={link} href="/admin/settings#service-visibility" title="Open service visibility in Settings">Show in Settings</a>,
    oauth: <a {...catalogLink} className={link} href="/admin/settings/oauth-apps" title="Open OAuth apps">Configure OAuth</a>,
    enable: <a className={link} href="#service-connections">Enable for tenant</a>,
    connect: <a className={link} href="#service-connections">Connect this user</a>,
    unavailable: "Status unavailable. Refresh to retry.",
  };
  return (
    <details className="mt-2 text-xs" open={!data.services.length}>
      <summary className="cursor-pointer font-medium">Services needing setup ({data.setup.length})</summary>
      <ul className="mt-2 max-h-52 space-y-2 overflow-y-auto">
        {data.setup.map((entry) => (
          <li key={entry.id} className="wrap-anywhere">
            <div>{entry.name}</div>
            {entry.steps.map((step, i) => <span key={step}>{i > 0 && ", "}{steps[step]}</span>)}
          </li>
        ))}
      </ul>
    </details>
  );
}

function unavailableChoices(selected: string[], options: Option[]) {
  return selected.filter((id) => !options.some((option) => option.id === id));
}

function Choices({ icon, title, hint, options, groups, selected, onChange, defaultId, onDefault, detail }: {
  icon: LucideIcon;
  title: string;
  hint: ReactNode;
  options: Option[];
  groups?: [string, Option[]][];
  selected: string[];
  onChange: (ids: string[]) => void;
  defaultId?: string;
  onDefault?: (id: string) => void;
  detail?: (item: Option) => ReactNode;
}) {
  // A service may have been disconnected since the last save. Keep the
  // assignment visible so it can be removed without reconnecting first.
  const unavailable = unavailableChoices(selected, options);
  const sections: [string, Option[]][] = groups ?? [["", options]];
  function choice({ id, name }: Option) {
    const checked = selected.includes(id);
    const preferred = id === defaultId;
    return (
      <div key={id} className={"flex flex-wrap items-center rounded-lg border transition-colors " + (checked
        ? "border-[hsl(var(--brand-accent)/.3)] bg-[hsl(var(--brand-accent)/.055)]"
        : "border-[hsl(var(--fc-bg-tertiary))] hover:bg-[hsl(var(--fc-bg-soft))]")}>
        <label className="flex min-h-10 min-w-0 flex-1 cursor-pointer items-center gap-2.5 px-3 py-2 text-sm font-medium wrap-anywhere">
          <input type="checkbox" className="peer sr-only" checked={checked}
            onChange={() => onChange(checked ? selected.filter((v) => id !== v) : [...selected, id])} />
          <span className="flex size-4 shrink-0 items-center justify-center rounded-[5px] border border-[hsl(var(--fc-fg-muted))] text-transparent peer-checked:border-[hsl(var(--brand-accent))] peer-checked:bg-[hsl(var(--brand-accent))] peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[hsl(var(--brand-accent))]">
            <Check size={13} strokeWidth={3} aria-hidden />
          </span>
          {name}
        </label>
        {onDefault && checked && (
          <button type="button" onClick={() => onDefault(id)} aria-pressed={preferred}
            aria-label={`Set ${name} as default`} title={preferred ? "Default model" : "Make default"}
            className="flex shrink-0 cursor-pointer items-center gap-1 px-3 py-2 text-xs font-semibold text-[hsl(var(--fc-fg-secondary))] hover:text-[hsl(var(--brand-accent-deep))] aria-pressed:text-[hsl(var(--brand-accent-deep))]">
            <Star aria-hidden size={15} fill={preferred ? "currentColor" : "none"} />
            {preferred && <span>Default</span>}
          </button>
        )}
        {checked && detail?.({ id, name })}
      </div>
    );
  }
  return (
    <fieldset className="min-w-0">
      <legend><Heading icon={icon}>{title}</Heading></legend>
      <p className="mt-1 mb-3 text-xs text-[hsl(var(--fc-fg-secondary))]">{hint}</p>
      <div className={groups ? "space-y-4" : "space-y-2"}>
        {unavailable.map((id) => (
          <label key={id} className="flex cursor-pointer items-center gap-2 rounded-md bg-amber-50 p-2 text-xs text-amber-900 wrap-anywhere">
            <input type="checkbox" checked onChange={() => onChange(selected.filter((v) => id !== v))} />
            {groups && id === "default" ? "Previous primary model" : id} is unavailable. Uncheck to remove.
          </label>
        ))}
        {sections.map(([label, items]) => (
          <div key={label} role={label ? "group" : undefined} aria-label={label || undefined}>
            {label && <div className="mb-2 flex items-center justify-between gap-2 text-xs font-semibold">
              <span>{label}</span>
              <span className="text-[hsl(var(--fc-fg-secondary))] tabular-nums">{items.filter(m => selected.includes(m.id)).length} of {items.length}</span>
            </div>}
            <div className="max-h-64 space-y-2 overflow-y-auto">{items.map(choice)}</div>
          </div>
        ))}
      </div>
    </fieldset>
  );
}

export type Assignment = Pick<Access, "modelIds" | "defaultModelId" | "reasoning">;

const effortName = { none: "None", low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };

export function ModelChoices({ data, draft, edit }: { data: GatewayData; draft: Assignment; edit: (value: Assignment) => void }) {
  const { modelIds, defaultModelId, reasoning = {} } = draft;
  function change(ids: string[]) {
    edit({ modelIds: ids, defaultModelId: ids.includes(defaultModelId) ? defaultModelId : ids[0] ?? "",
      reasoning: Object.fromEntries(Object.entries(reasoning).filter(([id]) => ids.includes(id))) });
  }
  function reasoningControls({ id, name }: Option) {
    const levels = data.models.find(m => m.id === id)?.levels;
    const rule = reasoning[id];
    if (!levels?.length && !rule) return null;
    function set(level: Effort | undefined, locked = false) {
      const rules = { ...reasoning };
      if (level) rules[id] = { level, locked };
      else delete rules[id];
      edit({ modelIds, defaultModelId, reasoning: rules });
    }
    return <div className="flex w-full flex-wrap items-center gap-2 border-t border-[hsl(var(--brand-accent)/.16)] px-3 py-2 text-xs">
      <label className="flex min-w-0 flex-1 basis-44 items-center gap-2">Reasoning
        <select className="min-w-0 flex-1 rounded-md border border-[hsl(var(--fc-bg-tertiary))] bg-white px-2 py-1.5"
          aria-label={`Reasoning for ${name}`} value={rule?.level ?? ""}
          onChange={e => set(levels?.find(level => level === e.target.value), rule?.locked)}>
          <option value="">Provider default</option>
          {levels?.map(level => <option key={level} value={level}>{effortName[level]}</option>)}
          {rule && !levels?.includes(rule.level) && <option disabled value={rule.level}>Unavailable</option>}
        </select>
      </label>
      <label className="flex items-center gap-1.5 py-1"><input type="checkbox" aria-label={`Lock reasoning for ${name}`}
        disabled={!rule} checked={rule?.locked ?? false} onChange={e => set(rule?.level, e.target.checked)} />Lock</label>
    </div>;
  }
  const synthetic = data.models.filter(m => m.synthetic && m.id !== "default").map(m => m.id);
  return (
    <div className="min-w-0 space-y-2">
      <Choices icon={Boxes} title="Allowed models" hint={<>Select available models and star the starting model. Lock a reasoning level to prevent changes.
        {synthetic.length > 1 && <button type="button" className={`${link} mt-1 block underline`}
          onClick={() => change([...new Set([...modelIds, ...synthetic])])}>Select all Synthetic models</button>}</>}
        options={data.models} groups={modelGroups(data.models, modelSource)}
        selected={modelIds} defaultId={defaultModelId} onDefault={(id) => edit({ modelIds, defaultModelId: id, reasoning })}
        detail={reasoningControls} onChange={change} />
      {data.replacesPrimary && <p className="text-xs">Saving will replace the previous primary assignment with the checked models.</p>}
      {data.models.some(m => m.id === "default") && <p className="text-xs">The previous primary assignment follows the agent until you replace it with a catalog model.</p>}
      {!data.modelProblem && !data.models.some(m => m.id !== "default") && <p className="text-xs text-[hsl(var(--fc-fg-secondary))]">
        <a {...catalogLink} className={`${link} underline`}>Add or import models in the catalog</a> to offer more choices.
      </p>}
      {data.modelProblem && <ErrorMessage>{data.modelProblem}</ErrorMessage>}
      {data.unavailable.map(m => <p key={m.id} className="text-xs wrap-anywhere">{m.name}: {m.denied
        ? "blocked by the OpenClaw agent policy." : "not available. Check Inference and refresh."}</p>)}
    </div>
  );
}

export default function AccessCard({ userId, hasTools }: { userId: string; hasTools: boolean }) {
  const url = `/api/portal/users/${encodeURIComponent(userId)}/gateway`;
  return (
    <section id="gateway-access" aria-label="FlatClaw Gateway" className="fc-card @container">
      <GatewayLoad<GatewayData> key={userId} url={url}>
        {(initial) => <AccessForm url={url} initial={initial} hasTools={hasTools} />}
      </GatewayLoad>
    </section>
  );
}

export function AccessForm({ initial, url, hasTools }: {
  initial: GatewayData;
  url: string;
  hasTools: boolean;
}) {
  const [data, setData] = useState(initial);
  const [draft, setDraft] = useState(initial.access);
  const [pending, setPending] = useState<"save" | "refresh" | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const { enabled, modelIds, defaultModelId, weeklyTokenLimit: limit } = draft;
  const dirty = JSON.stringify(draft) !== JSON.stringify(data.access);
  const percent = limit && limit > 0 ? Math.min(100, data.used / limit * 100) : 0;

  function setupHint() {
    if (!data.hasAgent) return <><a href="#agent-setup" className={link}>Provision an OpenClaw agent</a> before enabling FlatClaw Gateway.</>;
    if (!enabled && data.access.enabled) return "Save access to disable FlatClaw Gateway on all devices.";
    if (data.modelProblem || !data.models.length) return <>Check the OpenClaw agent and <a {...catalogLink} className={link}>model settings</a>, then refresh.</>;
    if (!enabled) return "Choose a default model, enable FlatClaw Gateway and save access. Connections and folders are optional.";
    if (!modelIds.includes(defaultModelId) || !data.models.some(m => m.id === defaultModelId)) {
      return "Select an available model and star it as the default. Apps need an available default to connect.";
    }
    if (unavailableChoices(modelIds, data.models).length || unavailableChoices(draft.services, data.services).length ||
        unavailableChoices(draft.workspaceIds, data.spaces).length) {
      return "Review unavailable selections. Restore them and refresh, or uncheck them before saving.";
    }
    if (dirty) return "Save access to apply your changes. Devices still use the saved settings.";
    if (percent >= 100) return "Weekly limit reached. New model requests are blocked until the limit increases or resets.";
    const active = data.keys.filter(key => !key.revokedAt && !keyExpired(key)).length;
    if (!active) return <>No active device keys. <a className={link} href="#device-keys">Create a key</a> for each installation.</>;
    return <>Configured with <a href="#device-keys" className={link}>{active} active device {active === 1 ? "key" : "keys"}</a>. Use the Portal address and a separate key for each installation.</>;
  }

  function edit(change: Partial<Access>) {
    setDraft({ ...draft, ...change });
    setError("");
    setStatus("");
  }

  async function refresh() {
    const fresh = await request<GatewayData>(url);
    setData(fresh);
    if (!dirty) setDraft(fresh.access);
  }

  async function update(action: "save" | "refresh") {
    if (action === "save" && enabled && !modelIds.includes(defaultModelId)) {
      setError("Choose at least one model and star the default.");
      return;
    }
    setPending(action);
    setError("");
    setStatus("");
    try {
      if (action === "save") {
        const access = { ...draft, instructions: draft.instructions.trim() };
        await request(url, "PUT", access);
        setData({ ...data, access, replacesPrimary: false, models: data.models.filter(m => m.id !== "default" || access.modelIds.includes(m.id)) });
        setDraft(access);
        setStatus("FlatClaw Gateway access saved");
      } else {
        await refresh();
        setStatus("FlatClaw Gateway refreshed");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update FlatClaw Gateway.");
    } finally {
      setPending(null);
    }
  }

  return (
    <>
      <form onSubmit={(e) => { e.preventDefault(); void update("save"); }}>
        <fieldset disabled={!!pending} className="min-w-0">
          <GatewayHeader title="FlatClaw Gateway">
            <button type="button" role="switch" aria-label="FlatClaw Gateway access" aria-checked={enabled}
              className="group flex cursor-pointer items-center gap-3 rounded-md py-1 text-sm font-semibold"
              onClick={() => edit({ enabled: !enabled })}>
              {enabled ? "Enabled" : "Disabled"}
              <span className="w-11 rounded-full bg-white/30 p-[3px] group-aria-checked:bg-[hsl(var(--brand-accent))]">
                <span className="block size-[18px] rounded-full bg-white shadow-sm transition-transform group-aria-checked:translate-x-5" />
              </span>
            </button>
          </GatewayHeader>
          <p role="status" className="bg-[hsl(var(--fc-bg-soft))] px-4 py-3 text-[13px] @xl:px-6">
            <strong>Setup:</strong> {setupHint()}
          </p>
          <div className="grid gap-6 p-4 @xl:p-6 @3xl:grid-cols-3">
            <ModelChoices data={data} draft={draft} edit={edit} />
            <div className="min-w-0">
              <Choices icon={Plug} title="Company connections" options={data.services} selected={draft.services}
                onChange={(services) => edit({ services })}
                hint={<>Set up <a className={link} href="#service-connections">service connections</a>, then refresh. OpenClaw {hasTools
                  ? <a className={link} href="#tool-access" onClick={() => {
                    const tools = document.querySelector<HTMLDetailsElement>("#tool-access details");
                    if (tools) tools.open = true;
                  }}>tool access</a> : "tool access"} still applies.</>} />
              <ServiceSetupList data={data} />
              {draft.services.length > 0 && <p className="mt-2 text-xs text-[hsl(var(--fc-fg-secondary))]">
                Reviewers see flagged actions in their own <a href="/me/approvals" className={link} target="_blank" rel="noopener noreferrer"
                  title="Open your own approvals in a new tab">Approvals</a> inbox.
              </p>}
            </div>
            <Choices icon={FolderClosed} title="Shared folders" options={data.spaces} selected={draft.workspaceIds}
              onChange={(workspaceIds) => edit({ workspaceIds })}
              hint={data.spaces.length ? "Members see all uploads. In FlatCoworker, users choose which files to attach." : <a className={link} {...catalogLink}>Add shared folders in Settings.</a>} />
            <div>
              <label>
                <Heading icon={Gauge}>Weekly token limit</Heading>
                <input type="number" min={1} step={1} max={Number.MAX_SAFE_INTEGER} placeholder="Unlimited" title="Leave blank for unlimited use" value={limit ?? ""}
                  className="fc-input mt-2.5 tabular-nums" onChange={(e) => edit({ weeklyTokenLimit: e.target.value === "" ? null : e.target.valueAsNumber })} />
              </label>
              <div className="mt-2 flex flex-wrap justify-between gap-x-2 text-xs text-[hsl(var(--fc-fg-secondary))] tabular-nums">
                <span>{data.used.toLocaleString()} used this week{limit !== null && limit > 0 && ` (${Math.floor(percent)}%)`}</span>
                {limit !== null && limit > 0 && <span className="font-semibold">{Math.max(0, limit - data.used).toLocaleString()} remaining</span>}
              </div>
              {limit !== null && limit > 0 && <div role="meter" aria-label="Weekly tokens used" aria-valuenow={Math.floor(percent)} aria-valuemin={0} aria-valuemax={100}
                className="mt-2 h-1.5 overflow-hidden rounded-full bg-[hsl(var(--fc-bg-tertiary))]">
                <div className={"h-full rounded-full " + (percent >= 100 ? "bg-amber-500" : "bg-[hsl(var(--brand-accent))]")} style={{ width: `${percent}%` }} />
              </div>}
              <p className="mt-2 text-xs text-[hsl(var(--fc-fg-secondary))]">
                Counts uncached input and output across all devices. Resets Monday at 00:00 UTC. Leave blank for unlimited use.
              </p>
            </div>
            <label className="min-w-0 @3xl:col-span-2">
              <Heading icon={TextAlignStart}>Instructions</Heading>
              <textarea rows={3} maxLength={4000} placeholder="Guidance for both apps. Do not include secrets."
                className="fc-input mt-2.5 block resize-y" value={draft.instructions} onChange={(e) => edit({ instructions: e.target.value })} />
            </label>
          </div>
          {error && <div className="px-4 pb-4 @xl:px-6"><ErrorMessage>{error}</ErrorMessage></div>}
          <div className="flex flex-wrap items-center justify-between gap-3 border-y border-[hsl(var(--fc-bg-tertiary))] bg-[hsl(var(--fc-bg-primary))] px-4 py-3 @xl:px-6">
            <div className="flex flex-wrap items-center gap-4 text-[13px]">
              <a {...catalogLink} className={`${link} flex items-center gap-1`}>Models and folders <ArrowUpRight size={14} aria-hidden /></a>
              <a className={`${link} flex items-center gap-1`} href="/admin/audit?filter=gateway" target="_blank" rel="noopener noreferrer">
                Gateway audit log <ArrowUpRight size={14} aria-hidden />
              </a>
              <button className="flex cursor-pointer items-center gap-1.5 text-[hsl(var(--fc-fg-secondary))] hover:underline" type="button" onClick={() => update("refresh")}>
                <RefreshCw size={13} aria-hidden /> {pending === "refresh" ? "Refreshing..." : "Refresh"}
              </button>
            </div>
            <div className="ml-auto flex w-full flex-wrap items-center justify-end gap-3 @xl:w-auto">
              <span role="status" className="text-xs text-[hsl(var(--fc-fg-secondary))]">{dirty ? "Unsaved changes" : status}</span>
              <button className="fc-btn fc-btn-primary w-full @xl:w-auto" type="submit">{pending === "save" ? "Saving..." : "Save access"}</button>
            </div>
          </div>
        </fieldset>
      </form>
      <DeviceKeys keys={data.keys} enabled={data.hasAgent && data.access.enabled && enabled} url={url} busy={!!pending} refresh={refresh} />
    </>
  );
}
