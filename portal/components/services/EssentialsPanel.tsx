"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import type { EssentialTool } from "@/lib/flatcode/essentials-settings";
import Switch from "./Switch";

const tools: Record<EssentialTool, [string, string]> = {
  create_pdf: ["Create a PDF", "Prepare a text report for local saving after confirmation. No upload to a workspace or FlatCrate."],
  run_python: ["Calculate with Python", "Run short calculations in an isolated environment without files, network access or installed software."],
  count_text: ["Count text", "Count words, characters, lines and bytes in supplied text."],
  summarize_numbers: ["Summarize numbers", "Calculate the count, sum, mean, median, minimum and maximum of a list."],
  web_search: ["Search the web", "Find public sources and return titles, links and short excerpts. Searches go to Exa by default or to your configured search provider."],
  web_fetch: ["Read public web pages", "Read text from a public HTTP or HTTPS page without signing in or running scripts. The Gateway follows up to three redirects."],
};

export default function EssentialsPanel({ initial }: { initial: EssentialTool[] }) {
  const [enabled, setEnabled] = useState(initial);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState(false);

  function change(tool: EssentialTool, value: boolean) {
    setError(false);
    startTransition(async () => {
      try {
        const response = await fetch("/api/portal/settings/essentials", {
          method: "PATCH", redirect: "error", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tool, enabled: value }),
        });
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (!Array.isArray(result.enabled) || result.enabled.includes(tool) !== value) throw new Error();
        setEnabled(result.enabled);
      } catch {
        setError(true);
      }
    });
  }

  return (
    <section id="built-in-tools" className="fc-card scroll-mt-4 space-y-3 p-4" aria-busy={pending}>
      <div>
        <h2 className="fc-card-title">Built-in tools</h2>
        <p className="mt-1 text-xs text-[hsl(var(--fc-fg-muted))]">
          These tools are on by default for FlatClaw Gateway members with an active agent, in personal projects and FlatCrates.
          No service sign-in is needed. Each switch takes effect on the next call for everyone.
        </p>
        <p className="mt-2 text-xs text-[hsl(var(--fc-fg-secondary))]">
          <strong>Web data sharing:</strong> Searches send queries outside your organization. Reading a page sends its URL,
          including query parameters, to the requested site. Sites and search providers can see the Gateway&apos;s IP address.
          Keep private data and credentials out of both tools. Turn off both switches to prevent these requests.
        </p>
        <p className="mt-2 text-xs text-[hsl(var(--fc-fg-secondary))]">
          <Link className="underline" href="/admin/gateway">Set up member access</Link> and assign a default model.
          Members can use <Link className="underline" href="/me/chat">browser chat</Link> or connect FlatCoworker with
          a <Link className="underline" href="/me/flatcrates#device-keys">device key</Link>.
        </p>
      </div>
      <div className="divide-y divide-[hsl(var(--fc-bg-tertiary))]">
        {(Object.keys(tools) as EssentialTool[]).map(tool => {
          const [label, description] = tools[tool];
          return (
            <div key={tool} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0 flex-[1_1_15rem]">
                <h3 className="text-sm font-medium">{label}</h3>
                <p className="mt-0.5 text-xs text-[hsl(var(--fc-fg-muted))]">{description}</p>
              </div>
              <Switch checked={enabled.includes(tool)} onChange={next => change(tool, next)} disabled={pending} size="md"
                label={<><span className="sr-only">{label} </span>Enabled</>} />
            </div>
          );
        })}
      </div>
      {error && <p role="alert" className="text-xs text-red-700">Could not verify the change. Reload to check the current settings.</p>}
    </section>
  );
}
