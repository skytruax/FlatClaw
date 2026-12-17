import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { ProductArt } from "@/components/AppPreview";
import { Hero } from "@/components/Hero";
import { Section } from "@/components/Section";
import { FeatureGrid } from "@/components/FeatureGrid";
import { ArchitectureDiagram } from "@/components/ArchitectureDiagram";
import { Roadmap } from "@/components/Roadmap";
import { CloudGrid } from "@/components/CloudGrid";
import { PlatformCapabilities } from "@/components/PlatformCapabilities";
import { EstimatingDeepDive } from "@/components/EstimatingDeepDive";
import { desktop, extension } from "@/lib/downloads";
import { GITHUB_URL, GHCR_INFERENCE_URL, SCHEDULE_DEMO_URL } from "@/lib/site";

const apps = [
  {
    href: "/flatcode/#download",
    screen: "work",
    status: "VS Code extension · Standalone preview",
    name: `FlatCode ${extension.version}`,
    body: "A thin layer on Kilo Code. Review edits and run tests using your own provider today. With managed access, choose FlatClaw once for your company’s models and MCP tools.",
    action: "Download VSIX for Windows, macOS or Linux",
  },
  {
    href: desktop ? "/flatcoworker/#download" : "/flatcoworker/",
    screen: "coworker",
    status: desktop?.unsigned ? "Desktop app · Unsigned preview" : "Desktop app · Preview",
    name: desktop ? `FlatCoworker ${desktop.version}` : "FlatCoworker",
    body: "Start a blank chat and attach your own files. Connect to Synthetic, OpenAI or another compatible provider, or choose FlatClaw for shared workspaces.",
    action: desktop ? "Download for Windows or macOS" : "Explore FlatCoworker",
  },
] as const;

export default function HomePage() {
  return (
    <>
      <Hero />

      <Section
        id="apps"
        eyebrow="FlatClaw apps"
        title="In VS Code or on your desktop"
        lede="Use your own model provider in either app. For managed access, your administrator chooses the models, workspaces and tools each person can use."
        variant="soft"
      >
        <div className="grid gap-6 md:grid-cols-2">
          {apps.map(({ href, screen, status, name, body, action }) => (
            <Link
              key={href}
              href={href}
              className="group flex flex-col rounded-2xl overflow-hidden bg-[hsl(var(--fc-bg-surface))] ring-1 ring-[hsl(var(--fc-bg-tertiary))] shadow-sm hover:ring-[hsl(var(--brand-accent))/0.6] transition"
            >
              <ProductArt screen={screen} thumbnail />
              <div className="flex flex-1 flex-col p-5 sm:p-7">
                <div className="text-[11px] font-semibold uppercase tracking-widest text-[hsl(var(--brand-accent-deep))]">{status}</div>
                <h3 className="mt-2 text-2xl font-bold tracking-tight">{name}</h3>
                <p className="mt-3 mb-6 leading-relaxed text-[hsl(var(--fc-fg-secondary))]">{body}</p>
                <span className="mt-auto flex items-center gap-2 text-sm font-semibold text-[hsl(var(--brand-accent-deep))]">
                  {action}
                  <ArrowRight className="h-4 w-4 shrink-0 group-hover:translate-x-1 transition-transform" aria-hidden="true" />
                </span>
              </div>
            </Link>
          ))}
        </div>
        <p className="mt-6 text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
          <Link href="/gateway/" className="font-semibold text-[hsl(var(--brand-accent-deep))] underline underline-offset-4">
            FlatClaw Gateway
          </Link>{" "}
          is required for connected workspaces. The public server does not yet include it.
        </p>
      </Section>

      <Section
        id="platform"
        eyebrow="One platform, every kind of work"
        title="Built for the work your data can't leave the building for."
        lede="Voice on your phone lines, documents in your drop folders, reporting over your ERPs, search inside your files, actions in your systems. FlatClaw is one platform for all of it, and every family below is backed by a real engagement: a deployment, a demo or a signed proposal, anonymized."
      >
        <PlatformCapabilities />
      </Section>

      <Section
        id="estimating"
        eyebrow="Estimating, in depth"
        title="Estimating and quoting from drawings, specifications and job history."
        lede="Bids are the most expensive documents a company produces and the most data-starved. FlatClaw reads the drawings, the specifications and the job history, counts what is actually on the page, prices it on your own rules, and shows every source, inside your tenancy, because a bid is the last thing that should leave the building."
        variant="soft"
      >
        <EstimatingDeepDive />
      </Section>

      <Section
        id="why"
        eyebrow="Why it exists"
        title="A platform you deploy, not a service you rent."
        lede={
          <>
            The frontier labs have shown what AI can do inside an organization:
            agents with a task inbox, scheduled work, document memory, direct
            access to files and connected apps. <strong>Claude Cowork</strong>,{" "}
            <strong>Gemini Enterprise Agent</strong> and{" "}
            <strong>GPT‑6 + Atlas</strong> all deliver it the same way: as a
            service, on their servers, with your data sent over on every
            request.
          </>
        }
      >
        <div className="grid md:grid-cols-2 gap-6">
          <div className="bg-[hsl(var(--fc-bg-surface))] rounded-xl p-6 ring-1 ring-[hsl(var(--fc-bg-tertiary))]">
            <h3 className="font-semibold text-lg mb-2">The problem</h3>
            <p className="text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
              For a large part of the economy that is a non-starter. Law firms,
              healthcare, banks, collections, manufacturers with confidential
              financials, anyone with a contract that says the data stays put:
              the most capable AI on the market is the AI they are not allowed
              to use. The usual fallback is a narrow point solution per
              problem, each with its own vendor and its own copy of the data.
            </p>
          </div>
          <div className="bg-[hsl(var(--brand-accent))/0.08] rounded-xl p-6 ring-1 ring-[hsl(var(--brand-accent))/0.35]">
            <h3 className="font-semibold text-lg mb-2 text-[hsl(var(--brand-accent-deep))]">
              The answer
            </h3>
            <p className="text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
              FlatClaw is the whole platform, deployed into a tenancy you own:
              inference on your own GPU, agents, voice, retrieval, connectors,
              approvals, scheduling and memory, with role-based access at every
              tool call and an audit trail under all of it. Build every use
              case on the same foundation instead of buying a vendor per
              problem. Open source, Apache 2.0, every line yours to read.
            </p>
          </div>
        </div>
      </Section>

      <Section
        id="clouds"
        eyebrow="Cloud partners"
        title="Runs on the cloud you already trust."
        lede="FlatClaw is a set of containers and one GPU node. It deploys into a tenancy the customer owns on any of these, with the same image, the same control plane, and the same privacy proof."
      >
        <CloudGrid compact />
      </Section>

      <Section
        id="what"
        eyebrow="What's in the box"
        title="Everything a Private AI Platform needs, pre-integrated."
        lede="Eight components, one image, one tenancy. Every use case above runs on the same eight. Each one is replaceable and auditable on its own."
      >
        <FeatureGrid />
      </Section>

      <Section
        id="architecture"
        eyebrow="Architecture"
        title="Single-tenant. Customer-owned. End-to-end."
        lede={
          <>
            This diagram shows a browser session with a FlatClaw agent and a model
            running in your own tenancy. For FlatCode and FlatCoworker, the{" "}
            <Link href="/gateway/#data" className="text-[hsl(var(--brand-accent-deep))] underline underline-offset-4">
              managed access preview
            </Link>{" "}
            takes a different path: the Portal sends model requests directly to
            SGLang or your configured Chat Completions endpoint, not through OpenClaw chat.
          </>
        }
      >
        <ArchitectureDiagram />
      </Section>

      <Section
        id="cost"
        eyebrow="Token Economics"
        title="Four model classes, each on its own GPU footprint."
        lede="FlatClaw has four model classes: small, mid, flagship and frontier. Each model runs on the GPU footprint of its class in the customer's own cloud account, and the customer pays the cloud provider directly for that footprint, at the provider's published rates. Nothing is metered by the token or by the seat. Kirk's fee is the Managed Service Subscription: one annual fee per model under management, set by its class."
      >
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
          <div className="bg-[hsl(var(--fc-bg-surface))] rounded-xl ring-1 ring-[hsl(var(--fc-bg-tertiary))] p-4 sm:p-6 shadow-sm">
            <h3 className="font-semibold text-base mb-4 text-[hsl(var(--fc-fg-primary))]">
              The GPU footprint of each class, per month on the reference lane
            </h3>
            <table className="w-full text-sm">
              <tbody className="divide-y divide-[hsl(var(--fc-bg-tertiary))]">
                {[
                  ["Small", "Gemma 4 E4B · one L4-class GPU, 24 GB", "~$584"],
                  ["Mid", "Gemma 3 12B · one L40S-class GPU, 48 GB (the lane's nearest: one A100 40 GB)", "~$1,037"],
                  ["Flagship", "Gemma 4 31B · one H100-class GPU, 80 GB, to itself · 256K context", "~$2,000"],
                  ["Frontier", "Amazon Ergo · eight H200-class or B200-class GPUs as one service · 1M context", "~$18,300 · ~$34,300"],
                ].map(([k, d, v]) => (
                  <tr key={k}>
                    <td className="py-2 pr-3 align-top font-semibold text-[hsl(var(--fc-fg-primary))]">
                      {k}
                    </td>
                    <td className="py-2 pr-3 text-[hsl(var(--fc-fg-secondary))]">
                      {d}
                    </td>
                    <td className="py-2 text-right align-top font-mono text-[hsl(var(--fc-fg-primary))] sm:whitespace-nowrap">
                      {v}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-4 text-xs text-[hsl(var(--fc-fg-muted))] leading-relaxed">
              GPU list prices on our reference lane, Northflank, read December 3,
              2026, with the GPU held warm all month. Each tenant also has a
              control plane (about $144 a month, $288 for the frontier class)
              and a weights volume. Other clouds price the same footprint
              differently: at the on-demand list price of Azure or AWS one
              H100 is about $5,000 a month. The Builds page carries dated
              estimates for each class, with instance names and commitment
              prices, and the machine a customer buys to run the same
              checkpoint. The flagship class runs on tenants today; the other
              three are built per deployment.
            </p>
          </div>

          <div className="space-y-3">
            <h3 className="font-semibold text-base text-[hsl(var(--fc-fg-primary))]">
              How a node carries a tenant, and how it scales
            </h3>
            {[
              {
                k: "The people using it at the same moment set the load, not headcount.",
                v: "A card serves the sessions that are active at the same moment, not the tenant's total user count: people read a result, edit a document, take a call, then ask a follow-up. The cloud bill does not move with the number of seats.",
              },
              {
                k: "One flagship card serves a team.",
                v: "The Managed Service Subscription sizes one flagship card for a team of twenty to thirty daily users, with about eight to twelve of them streaming an answer at the same moment.",
              },
              {
                k: "Most user actions do not touch the model at all.",
                v: "Memory recall, retrieval, file reads and tool calls run in the gateway or in a skill. The model is called for chat turns and for planning tool calls. A typical session is a handful of model calls, not hundreds.",
              },
              {
                k: "Four classes, one platform.",
                v: "Small and mid-size models are specialists: one model for one job. The flagship, Gemma 4 31B at FP8 on one card with a 256K context, is the generalist a whole team shares. The frontier class is Amazon Ergo across eight GPUs with a 1M-token context, for the hardest work. Same platform, same agents, same front door.",
              },
              {
                k: "Tenants add a card or move up a class. The architecture stays.",
                v: "When a team outgrows its card, the same model goes on a second card. When the work outgrows the model, it moves up a class. Either way it is the same cloud, the same tenancy and the same architecture.",
              },
            ].map(({ k, v }) => (
              <div
                key={k}
                className="bg-[hsl(var(--fc-bg-surface))] rounded-lg ring-1 ring-[hsl(var(--fc-bg-tertiary))] p-4"
              >
                <div className="font-semibold text-sm text-[hsl(var(--fc-fg-primary))]">
                  {k}
                </div>
                <p className="mt-1 text-sm text-[hsl(var(--fc-fg-secondary))] leading-relaxed">
                  {v}
                </p>
              </div>
            ))}
          </div>
        </div>
      </Section>

      <Section
        id="privacy"
        eyebrow="Private LLM"
        title="Check where your model requests go."
        lede="For the browser deployment above, you can verify that inference stays inside your tenancy. External providers and connected services receive the requests you route to them."
        variant="soft"
      >
        <ol className="space-y-3">
          {[
            "Provision a tenant in your own cloud tenancy — Azure, AWS, Google Cloud, Northflank, or your own hardware.",
            "Exercise the shipped features end-to-end (chat, memory, MCP services with approval-gated actions, scheduled-task fire, GPU cold-boot). As features land, each is added to this test loop.",
            "Run tcpdump on the tenancy's egress for the full session.",
            "With local inference, check that no requests go to a third-party inference endpoint. Account separately for traffic to services you connected, such as Jira or Google Workspace.",
          ].map((step, i) => (
            <li key={i} className="flex gap-4 items-start">
              <span className="shrink-0 w-7 h-7 rounded-full bg-[hsl(var(--brand-accent))] text-[hsl(var(--brand-accent-fg))] font-bold text-sm flex items-center justify-center">
                {i + 1}
              </span>
              <span className="text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))] pt-0.5">
                {step}
              </span>
            </li>
          ))}
        </ol>
      </Section>

      <Section
        id="stack"
        eyebrow="Technology"
        title="Best-in-class open-source, end to end."
        lede="Every code dependency is MIT, Apache or BSD compatible, and each model carries its own license. Nothing here locks you to a vendor, the cloud included."
      >
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {[
            ["Inference", "Patched SGLang · four model classes: small, mid, flagship (Gemma 4 31B) and frontier (Amazon Ergo)"],
            ["Silicon", "One L4, L40S or H100-class card by class, or eight H200 / B200 for the frontier class"],
            ["Substrate", "Your cloud — Azure, AWS, Google Cloud, Northflank, or bare metal — one tenancy per customer"],
            ["Context", "256K on the flagship class · 1M on the frontier class · RadixAttention prefix cache"],
            ["Agent harness", "Built on the minimal open Pi agent core — RBAC at every tool call · per-agent memory built in · gateway layer swappable behind the session API"],
            ["Frontend", "Next.js 16 + React 19 + TypeScript + SQLite"],
            ["Auth", "Auth.js sign-in with Portal roles · per-device keys for managed apps in the development preview"],
            ["Memory", "Harness-native per-agent SQLite — keyword search, seeded per agent"],
            ["Connectors", "One MCP server per service, per user · capability tokens · approval gates"],
            ["Channels", "Storefront chat widget · email · Slack / Teams", "v0.5"],
            ["Voice agents", "On your own lines, same rule books and case records", "v0.6"],
            ["Knowledge search", "Cited answers over your documents, with access walls", "v0.6"],
          ].map(([k, v, when]) => (
            <div
              key={k}
              className="bg-[hsl(var(--fc-bg-surface))] ring-1 ring-[hsl(var(--fc-bg-tertiary))] rounded-md px-4 py-3.5"
            >
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[hsl(var(--fc-fg-muted))]">
                  {k}
                </span>
                {when ? (
                  <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide bg-[hsl(var(--brand-accent))/0.12] text-[hsl(var(--brand-primary))]">
                    {when}
                  </span>
                ) : null}
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-[hsl(var(--fc-fg-primary))]">
                {v}
              </p>
            </div>
          ))}
        </div>
      </Section>

      <Section
        id="roadmap"
        eyebrow="Roadmap"
        title="Shipping in the open."
        lede="What's working today vs. what's coming next is honest, enumerated, and verifiable."
        variant="soft"
      >
        <Roadmap />
      </Section>

      <Section
        id="cta"
        eyebrow="Get started"
        title="Pull it. Audit it. Run it."
        lede="Apache 2.0 with an explicit patent grant. Bring your own cloud, or your own hardware. Or bring a workload and see the platform run it."
        variant="dark"
      >
        <div className="flex flex-wrap gap-3">
          <a
            href={SCHEDULE_DEMO_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center rounded-md bg-[hsl(var(--brand-accent))] text-[hsl(var(--brand-accent-fg))] px-5 py-2.5 font-semibold hover:brightness-110 transition"
          >
            Schedule a demo
          </a>
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center rounded-md ring-1 ring-[hsl(var(--brand-accent-fg))/0.3] px-5 py-2.5 font-medium hover:bg-[hsl(var(--brand-accent-fg))/0.08] transition"
          >
            github.com/skytruax/FlatClaw
          </a>
          <a
            href={GHCR_INFERENCE_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center rounded-md ring-1 ring-[hsl(var(--brand-accent-fg))/0.3] px-5 py-2.5 font-medium hover:bg-[hsl(var(--brand-accent-fg))/0.08] transition"
          >
            Inspect the inference image
          </a>
        </div>
      </Section>
    </>
  );
}
