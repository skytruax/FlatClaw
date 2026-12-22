import {
  MessageSquare,
  Database,
  Boxes,
  ShieldCheck,
  Cpu,
  Workflow,
  KeyRound,
  Container,
} from "lucide-react";

const features = [
  {
    Icon: MessageSquare,
    title: "FlatClaw Portal",
    body: "Chat in your browser with an assigned model. Keep files in browser storage or upload them to a server workspace. Review proposed actions, schedule tasks on your agent and check run history.",
  },
  {
    Icon: Workflow,
    title: "Agent harness",
    body: "Built on the minimal open Pi agent core. Sessions, multi-step planning, sandboxed tool execution, RBAC enforced at every tool call, scheduling and approvals above it. Owns per-agent memory.",
  },
  {
    Icon: Cpu,
    title: "Inference",
    body: "Patched SGLang serving the tenant's models inside its own tenancy, in four classes. Small and mid: a specialist model on one L4 or L40S-class GPU. Flagship: Gemma 4 31B at FP8 on one H100-class GPU, 256K context, which tenants run today. Frontier: Amazon Ergo, a 1.1-trillion-parameter mixture of experts across eight GPUs, 1M context. Chosen per job; the same platform throughout.",
  },
  {
    Icon: Database,
    title: "Per-agent memory",
    body: "The harness's built-in per-agent SQLite memory — keyword (BM25) search over each agent's MEMORY.md and memory/ files, seeded automatically for every agent. The agent maintains it across sessions. Semantic recall arrives with knowledge search (v0.6).",
  },
  {
    Icon: Boxes,
    title: "Public Marketplace",
    body: "Look up a Jira issue or check a GitLab pipeline with your own account. Adding an integration yourself gives read-only access. To post a comment, you need an admin’s write grant for that team and a separate Portal approval.",
  },
  {
    Icon: ShieldCheck,
    title: "FlatClaw Gateway",
    body: "Administrators assign models, reasoning options and tool access. Built-in tools for browser chat and FlatCoworker can count text, summarize numbers, run isolated Python calculations and create PDFs without a separate service login.",
  },
  {
    Icon: Container,
    title: "Single-tenant by design",
    body: "Each customer gets their own tenancy — an Azure resource group, an AWS account, a Google Cloud project, a Northflank project, or an on-prem cluster. Strict isolation, dedicated GPU, no shared state across tenants.",
  },
  {
    Icon: KeyRound,
    title: "One image, every tenant",
    body: "ghcr.io/skytruax/flatclaw-inference:latest — public on GHCR, ~18 GB, no baked weights. Every deployment pulls the same image.",
  },
];

export function FeatureGrid() {
  return (
    <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {features.map(({ Icon, title, body }) => (
        <div
          key={title}
          className="bg-[hsl(var(--fc-bg-surface))] rounded-xl ring-1 ring-[hsl(var(--fc-bg-tertiary))] p-5 hover:ring-[hsl(var(--brand-accent))/0.5] transition shadow-sm"
        >
          <div className="w-9 h-9 rounded-md bg-[hsl(var(--brand-accent))/0.12] text-[hsl(var(--brand-accent-deep))] flex items-center justify-center mb-3">
            <Icon className="w-5 h-5" />
          </div>
          <div className="font-semibold text-[hsl(var(--fc-fg-primary))]">
            {title}
          </div>
          <p className="mt-1.5 text-sm text-[hsl(var(--fc-fg-secondary))] leading-relaxed">
            {body}
          </p>
        </div>
      ))}
    </div>
  );
}
