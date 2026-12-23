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
import { extension, nativeDesktop } from "@/lib/downloads";
import { GITHUB_URL, GHCR_INFERENCE_URL, SCHEDULE_DEMO_URL, SITE_VERSION } from "@/lib/site";

const apps = [
  {
    href: "/flatcode/#download",
    screen: "work",
    status: "VS Code extension · Linux x64 preview",
    name: `FlatCode ${extension.version}`,
    body: "Find a failing test, review the changes and run the fix. Turn on project memory to reuse notes in a new chat. Choose the VSIX for your operating system and processor.",
    action: "Get the VSIX and installation guide",
  },
  {
    href: "/flatcoworker/",
    screen: "coworker",
    status: "Native desktop preview · Source only",
    name: `FlatCoworker ${nativeDesktop.version}`,
    body: "Compare a team bid with a local quote, then check the supplier’s public price list with Gateway. On Linux, try a desktop app on an isolated display without sharing your screen.",
    action: "Explore FlatCoworker and get the source ZIP",
  },
] as const;

export default function HomePage() {
  return (
    <>
      <Hero />

      <Section
        id="apps"
        eyebrow={`FlatClaw ${SITE_VERSION} preview`}
        title="In VS Code, on your desktop or in the browser"
        lede="Use your own provider in either app. For managed access, sign in to your organization’s Portal. Chat there without installing anything, or create a device key for each app installation."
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
        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-[hsl(var(--brand-primary))] p-5 text-white sm:p-7">
          <div className="max-w-2xl">
            <h3 className="text-xl font-bold"><Link href="/gateway/" className="hover:underline">FlatClaw Gateway · Portal {SITE_VERSION}</Link></h3>
            <p className="mt-2 text-sm leading-relaxed text-sky-100">Choose from 121 public Marketplace connectors. Admins grant each member read or write access per service. Team tool reviews are off by default. Turn them on for the exact operations that should wait for a person.</p>
          </div>
          <div className="flex flex-wrap gap-4 text-sm font-semibold underline underline-offset-4">
            <Link href="/gateway/#browser">Browser chat</Link>
            <Link href="/gateway/#setup">Connect a device</Link>
            <Link href="/gateway/#services">Marketplace</Link>
          </div>
        </div>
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
        title="Choose where each request runs"
        lede="A team may be allowed to use a hosted model for public material but need private inference for financial records. FlatClaw lets you manage those choices from one Portal."
      >
        <div className="grid md:grid-cols-2 gap-6">
          <div className="bg-[hsl(var(--fc-bg-surface))] rounded-xl p-6 ring-1 ring-[hsl(var(--fc-bg-tertiary))]">
            <h3 className="font-semibold text-lg mb-2">For work that needs to stay inside</h3>
            <p className="text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
              Run inference on your own GPU. Assign only a verified private model,
              limit tools and check outbound traffic. A private model alone does
              not prevent external tools or a separate app connection from sending data elsewhere.
            </p>
          </div>
          <div className="bg-[hsl(var(--brand-accent))/0.08] rounded-xl p-6 ring-1 ring-[hsl(var(--brand-accent))/0.35]">
            <h3 className="font-semibold text-lg mb-2 text-[hsl(var(--brand-accent-deep))]">
              For work with connected services
            </h3>
            <p className="text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
              Give one member read-only access to Jira and let another post comments.
              Require review for a specific tool, such as deleting an attachment.
              Tool results can reach the selected model.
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
        title="Inside a FlatClaw deployment"
        lede="The Portal manages access. OpenClaw runs agents. You decide where inference runs and which services to connect."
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
              FlatClaw Gateway
            </Link>{" "}
            takes a different path: the Portal checks permissions, then sends model requests
            to the assigned endpoint, not through an OpenClaw chat. External providers and tools receive the data you send them.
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
            "Test chat, memory, direct and reviewed service requests, a scheduled task and a cold start of the GPU.",
            "Run tcpdump on the tenancy's egress for the full session.",
            "With local inference, check that no requests go to a third-party inference endpoint. Account separately for web searches, page requests and traffic to services such as Jira or Google Workspace.",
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
            ["Auth", "Portal roles, per-installation device keys and account connections with OAuth where supported"],
            ["Memory", "Harness-native per-agent SQLite — keyword search, seeded per agent"],
            ["FlatCrates", "Separate file and service grants per member, with optional team review for individual tools"],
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
        title="What’s in this release and what’s next"
        lede={<a className="text-sky-800 underline underline-offset-4" href={`${GITHUB_URL}/releases/tag/${SITE_VERSION}`}>Read the {SITE_VERSION} release notes</a>}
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
