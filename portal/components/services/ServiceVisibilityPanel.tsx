"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import Switch from "./Switch";

interface SvcVisibility {
  service: string;
  label: string;
  emoji: string | null;
  description: string;
  hidden: boolean;
  enabled: boolean;
}

export default function ServiceVisibilityPanel({
  initial,
}: {
  initial: SvcVisibility[];
}) {
  const [services, setServices] = useState<SvcVisibility[]>(initial);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<{ service: string; message: string } | null>(null);

  function change(service: string, field: "hidden" | "enabled", value: boolean) {
    setError(null);
    startTransition(async () => {
      const endpoint = `/api/portal/services/${encodeURIComponent(service)}`;
      try {
        const res = await fetch(endpoint, {
          method: "PATCH", redirect: "error",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ [field]: value }),
        });
        // A sync error can occur after the tenant flag was saved.
        const check = await fetch(endpoint, { cache: "no-store", redirect: "error" });
        if (!check.ok) throw new Error("Service settings unavailable");
        const { hidden, enabled } = await check.json();
        if (typeof hidden !== "boolean" || typeof enabled !== "boolean") throw new Error("Invalid service state");
        const current = { hidden, enabled };
        setServices(prev => prev.map(s => s.service === service ? { ...s, ...current } : s));
        if (!res.ok || current[field] !== value) {
          setError({ service, message: "The update did not finish. Check the current service settings before retrying." });
        }
      } catch {
        setError({ service, message: "Could not verify the change. Reload to see the current service settings." });
      }
    });
  }

  const hiddenCount = services.filter((s) => s.hidden).length;

  return (
    <div className="space-y-3">
      {services.map((s) => {
        const visible = !s.hidden;
        return (
          <div
            key={s.service}
            id={`service-${s.service}`}
            className="scroll-mt-4 rounded-lg bg-[hsl(var(--fc-bg-surface))] ring-1 ring-[hsl(var(--fc-bg-tertiary))] p-4"
          >
            <div className="flex flex-wrap items-start gap-3">
              <div className="w-8 h-8 rounded-full bg-[hsl(var(--fc-bg-tertiary))] flex items-center justify-center text-base shrink-0">
                {s.emoji ?? "🔌"}
              </div>
              <div className="min-w-0 flex-[1_1_13rem] wrap-anywhere">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-sm font-medium">{s.label}</h3>
                  <span className="text-[10px] font-mono text-[hsl(var(--fc-fg-muted))]">
                    {s.service}
                  </span>
                </div>
                <p className="text-xs text-[hsl(var(--fc-fg-muted))] mt-0.5 line-clamp-2">
                  {s.description}
                </p>
                {s.service === "google" && <Link href="/admin/settings/oauth-apps#oauth-google" className="text-xs underline">
                  Configure Google sign-in and check the callback
                </Link>}
              </div>
              <div className="flex flex-wrap gap-x-5 gap-y-3 sm:flex-col" role="group" aria-label={s.label}>
                <Switch
                  checked={visible}
                  label={<><span className="sr-only">{s.label} </span>Visible</>}
                  onChange={(next) => change(s.service, "hidden", !next)}
                  disabled={pending}
                  size="md"
                />
                <Switch
                  checked={s.enabled}
                  label={<><span className="sr-only">{s.label} </span>Enabled</>}
                  onChange={(next) => change(s.service, "enabled", next)}
                  disabled={pending}
                  size="md"
                />
              </div>
            </div>
            {visible && !s.enabled && <p className="mt-2 text-xs font-medium text-amber-800">Members can see this service but cannot use it until you turn on Enabled.</p>}
            {error?.service === s.service && <div role="alert" className="mt-2 rounded bg-red-50 text-red-700 text-xs px-3 py-2">
              {error.message}
            </div>}
          </div>
        );
      })}
      <p className="text-[11px] text-[hsl(var(--fc-fg-muted))] pt-1">
        {hiddenCount === 0
          ? "All services visible on the connections panel."
          : `${hiddenCount} service${hiddenCount === 1 ? "" : "s"} hidden from the connections panel.`}
      </p>
    </div>
  );
}
