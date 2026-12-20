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
    body: "Next.js 16 + React 19 product surface. Chat, agent fleet, approvals, cron, MCP services, workspace files, Memory, Admin (RBAC). SSE-streamed tool use.",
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
    title: "Connected services",
    body: "FlatCrates can offer Google Workspace, Atlassian Cloud, Slack, Fireflies, Figma and Figma Canvas. Access depends on team policy, provider permissions and your own connection. Canvas requires a paired plugin. Managed writes need approval.",
  },
  {
    Icon: ShieldCheck,
    title: "FlatClaw Gateway",
    body: "Administrators assign models, reasoning options and tool access. Members connect accounts once in the Portal and revoke individual device keys without affecting other installations.",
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
