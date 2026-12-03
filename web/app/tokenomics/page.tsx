import type { Metadata } from "next";
import Link from "next/link";
import { Section } from "@/components/Section";
import type { BuildsData } from "@/components/builds/types";
import data from "@/data/builds.json";

export const metadata: Metadata = {
  title: "Tokenomics",
  description:
    "What each of FlatClaw's four model classes costs to hold warm for a month and how many people it is sized for at the same moment, and what a token costs on the flagship class against the hosted API rate card of December 2026.",
};

/* Output-token prices per million, ranked: hosted list prices (read December 3, 2026, sources at the foot of the page)
   and FlatClaw's own nodes, all-in, at full utilization. */
type RateRow = { name: string; price: string; note?: string; ours?: boolean };
const standardRates: RateRow[] = [
  { name: "Claude Haiku 5.5", price: "$0.50 – $2.50", note: "tiered by prompt size" },
  { name: "GPT-6 Luna", price: "$0.50" },
  { name: "FlatClaw flagship class", price: "$0.66", note: "Gemma 4 31B at FP8 on one H100", ours: true },
  { name: "Llama 4 Maverick, hosted", price: "$0.97", note: "open weights, cheapest host" },
  { name: "Gemini 3.5 Flash-Lite", price: "$2.50" },
  { name: "Gemini 3.8 Flash", price: "$3.75", note: "$7.50 from January 1, 2027" },
  { name: "GPT-5.4 mini", price: "$4.50" },
  { name: "Claude Haiku 4.5", price: "$5" },
  { name: "GPT-6.1 Terra", price: "$5" },
  { name: "Mistral Medium 3.5, hosted", price: "$7.50", note: "deprecated October 31, 2026" },
  { name: "Claude Sonnet 5.5", price: "$10" },
  { name: "GPT-6.2 Sol", price: "$10" },
];

/* The four classes, in the order the Managed Service Subscription lists them. The wording for each class
   (its role and the people it is sized for at the same moment) is read from web/data/builds.json, so this
   page and the builds page cannot disagree. The figures here mirror each build's cloud.allInNote there:
   the GPU node, the control plane and the weights volume on the reference lane at list. */
const classNodes: { id: string; model: string; node: string; bill: string }[] = [
  { id: "gemma-4-e4b", model: "Gemma 4 E4B, 128K context", node: "1 × L4-class GPU, 24 GB", bill: "about $750" },
  { id: "gemma-3-12b", model: "Gemma 3 12B", node: "1 × L40S-class GPU, 48 GB", bill: "about $1,200" },
  { id: "gemma-4-31b", model: "Gemma 4 31B at FP8, 256K context", node: "1 × H100 80 GB", bill: "about $2,200" },
  { id: "amazon-ergo", model: "Amazon Ergo, 1.1T mixture of experts, 1M context", node: "8 × H200, or 8 × B200", bill: "about $18,700 (H200) or $34,700 (B200)" },
];

/* The flagship class has a cost per token from its throughput. */
const flagshipMath: [string, string][] = [
  ["Cloud bill on the reference lane, held warm all month", "about $2,200"],
  ["Aggregate output", "about 1,260 tokens/s at concurrency 128"],
  ["Output tokens per month", "about 3.3 billion"],
  ["Per 1M output tokens", "about $0.66"],
];

/* The same month of output, billed by the token at hosted list rates. */
const sameMonth: { node: string; tokens: string; flat: string; rows: [string, string][] }[] = [
  {
    node: "Flagship class, one H100",
    tokens: "3.3 billion output tokens a month",
    flat: "$2,200 flat",
    rows: [
      ["Claude Sonnet 5.5 at $10", "$33,000"],
      ["Claude Opus 5.5 at $20", "$66,000"],
      ["GPT-6.2 Astra at $40", "$132,000"],
    ],
  },
];

/* Published head-to-head results (sources at the foot of the page). Bars are drawn relative to the best score in each row. */
type Who = "ours" | "openai" | "anthropic" | "google" | "meta" | "mistral";
type Bench = { name: string; unit: string; note?: string; scores: { model: string; value: number; who: Who }[] };
/* What Amazon publishes for Ergo on its model card, from its own runs. */
const ergoPublished: [string, string][] = [
  ["Size", "1.1 trillion parameters, 55 billion active for any token"],
  ["Context", "1M tokens in, up to 128K out"],
  ["DeepSWE", "74.2% pass@1"],
  ["FrontierSWE v2", "31.5"],
  ["Terminal-Bench 4.0", "46.2% pass@1"],
  ["License", "Amazon Ergo Open-Weights License"],
];
const standardHeadToHead: Bench[] = [
  { name: "LMArena", unit: "Elo", note: "human preference, all models", scores: [{ model: "Gemma 4 31B", value: 1451, who: "ours" }, { model: "Claude Haiku 4.5", value: 1240, who: "anthropic" }] },
  { name: "MMLU-Pro", unit: "% correct", note: "broad knowledge and reasoning", scores: [{ model: "Gemma 4 31B", value: 85.2, who: "ours" }, { model: "GPT-5.4 mini", value: 84.6, who: "openai" }, { model: "Llama 4 Maverick", value: 80.9, who: "meta" }, { model: "Claude Haiku 4.5", value: 68, who: "anthropic" }] },
  { name: "GPQA Diamond", unit: "% graduate science", scores: [{ model: "Gemma 4 31B", value: 84.3, who: "ours" }, { model: "Gemini 3.5 Flash-Lite", value: 83.8, who: "google" }, { model: "Mistral Medium 3.5", value: 74.8, who: "mistral" }, { model: "Llama 4 Maverick", value: 69.8, who: "meta" }, { model: "Claude Haiku 4.5", value: 52, who: "anthropic" }] },
  { name: "AIME", unit: "% solved", scores: [{ model: "Gemma 4 31B", value: 89.2, who: "ours" }] },
];
const whoColor: Record<Who, string> = {
  ours: "hsl(var(--brand-accent))",
  anthropic: "hsl(var(--brand-primary) / 0.8)",
  openai: "hsl(var(--fc-fg-muted) / 0.6)",
  google: "hsl(var(--brand-primary) / 0.45)",
  meta: "hsl(var(--fc-fg-muted) / 0.4)",
  mistral: "hsl(var(--brand-primary) / 0.28)",
};

const beyondPrice: [string, string][] = [
  [
    "Your rule books, your approvals, your audit trail.",
    "A hosted model's vendor policy sits between your people and the model, and the vendor can change the model or close the account. A model whose weights run in your tenancy answers to your own rule books, approvals and audit trail, within the license its maker published. There is no provider-side classifier in the loop and no account to lose.",
  ],
  [
    "Nothing leaves the tenancy.",
    "Weights, prompts, documents and case records stay on the node the customer owns, on the cloud they already run or on their own rack. No retention policy to negotiate, no training clause to read, no sub-processor list to review. The data-locality test is mechanical: tcpdump on the egress shows no inference traffic leaving.",
  ],
  [
    "No rate limits, no quotas, no silent model swaps.",
    "The node is the tenant's. There is no per-minute cap at the moment a workflow fans out, no priority tier to buy, and the model version is pinned until the tenant chooses to move. A hosted model is retired, repriced or re-tuned on the vendor's calendar; this one changes on the customer's.",
  ],
  [
    "A flat line in the budget.",
    "The GPU line is the same in a busy month and a quiet one, so the tenant can let agents run without a meter ticking: overnight batch jobs, long agentic sessions, a storefront chat widget on a sale day. Per-token pricing taxes exactly the usage that creates value.",
  ],
];

const whichClass: [string, string][] = [
  [
    "Small class",
    "A specialist model for one job: a support agent, an intake parser, one scheduled automation. One small card holds about twenty to forty customer conversations at the same moment.",
  ],
  [
    "Mid class",
    "A specialist for work that runs live, or one department's agent. One mid-size card serves a department of forty to sixty, about sixteen to twenty-four of them at the same moment. A voice agent adds a speech card and answers twenty to thirty callers at the same moment.",
  ],
  [
    "Flagship class",
    "The default, and the class tenants run today. One H100-class card to itself and the model a whole team shares: twenty to thirty daily users, about eight to twelve of them streaming answers at the same moment.",
  ],
  [
    "Frontier class",
    "For the hardest work that must stay inside the tenancy: deep reasoning, long agentic runs, whole document sets in one context. Eight GPUs as one service, beside the flagship: about thirty to sixty analysts and engineers working at the same moment on eight B200s, or about ten to twenty on eight H200s.",
  ],
];

const sources: { label: string; href: string }[] = [
  { label: "Anthropic API pricing", href: "https://claude.com/pricing" },
  { label: "OpenAI API pricing", href: "https://developers.openai.com/api/docs/pricing" },
  { label: "Gemini API pricing", href: "https://aistudio.google.com/docs/pricing" },
  { label: "Gemma 4 31B hosted providers (Artificial Analysis)", href: "https://artificialanalysis.ai/models/gemma-4-31b/providers" },
  { label: "Amazon Ergo model card (Hugging Face)", href: "https://huggingface.co/Amazon-FMR/Ergo" },
  { label: "Amazon Ergo serving recipe (SGLang docs)", href: "https://docs.sglang.io/cookbook/autoregressive/Amazon/Ergo" },
  { label: "Amazon Ergo serving recipe (vLLM recipes)", href: "https://recipes.vllm.ai/Amazon-FMR/Ergo" },
  { label: "Amazon Ergo on SGLang: serving figures by concurrency (LMSYS blog)", href: "https://www.lmsys.org/blog/2026-12-01-amazon-ergo" },
  { label: "Gemma 4 31B vs Claude Haiku 4.5 (Artificial Analysis)", href: "https://artificialanalysis.ai/models/comparisons/gemma-4-31b-vs-claude-4-5-haiku-reasoning" },
  { label: "Gemma 4 benchmarks and arena Elo", href: "https://gemma4all.com/blog/gemma-4-benchmarks-performance" },
  { label: "Llama 4 Maverick (Artificial Analysis)", href: "https://artificialanalysis.ai/models/llama-4-maverick" },
  { label: "Llama 4 Maverick hosted providers (Artificial Analysis)", href: "https://artificialanalysis.ai/models/llama-4-maverick/providers" },
  { label: "GPT-5.4 mini benchmarks and pricing (benchlm)", href: "https://benchlm.ai/compare/gpt-5-4-mini-vs-gpt-5-5" },
  { label: "Gemini 3.5 Flash-Lite (Artificial Analysis)", href: "https://artificialanalysis.ai/models/gemini-3-5-flash-lite" },
  { label: "Mistral Medium 3.5 (Vals AI)", href: "https://www.vals.ai/models/mistralai_mistral-medium-3.5" },
  { label: "Mistral model lifecycle (Mistral docs)", href: "https://docs.mistral.ai/models" },
];

function PriceCard({ title, intro, rows }: { title: string; intro: string; rows: RateRow[] }) {
  return (
    <div className="bg-[hsl(var(--fc-bg-surface))] rounded-xl ring-1 ring-[hsl(var(--fc-bg-tertiary))] p-6 shadow-sm">
      <h3 className="font-semibold text-base mb-1 text-[hsl(var(--fc-fg-primary))]">{title}</h3>
      <p className="mb-4 text-xs text-[hsl(var(--fc-fg-muted))] leading-relaxed">{intro}</p>
      <table className="w-full text-sm">
        <tbody className="divide-y divide-[hsl(var(--fc-bg-tertiary))]">
          {rows.map((r) => (
            <tr key={r.name} className={r.ours ? "bg-[hsl(var(--brand-accent))/0.08]" : ""}>
              <td className={"py-2 pr-3 " + (r.ours ? "pl-2 rounded-l-md" : "")}>
                <span className={r.ours ? "font-semibold text-[hsl(var(--brand-primary))]" : "text-[hsl(var(--fc-fg-secondary))]"}>{r.name}</span>
                {r.note ? <span className="block text-[11px] text-[hsl(var(--fc-fg-muted))]">{r.note}</span> : null}
              </td>
              <td className={"py-2 text-right font-mono whitespace-nowrap " + (r.ours ? "pr-2 rounded-r-md font-bold text-[hsl(var(--brand-primary))]" : "text-[hsl(var(--fc-fg-primary))]")}>{r.price}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BenchCard({ title, intro, ours, rows, legend, foot }: { title: string; intro: string; ours: string; rows: Bench[]; legend: Exclude<Who, "ours">[]; foot: string }) {
  const legendLabel: Record<Exclude<Who, "ours">, string> = { anthropic: "Anthropic", openai: "OpenAI", google: "Google", meta: "Meta", mistral: "Mistral" };
  return (
    <div className="bg-[hsl(var(--fc-bg-surface))] rounded-xl ring-1 ring-[hsl(var(--fc-bg-tertiary))] p-6 shadow-sm">
      <h3 className="font-semibold text-base mb-1 text-[hsl(var(--fc-fg-primary))]">{title}</h3>
      <p className="mb-4 text-xs text-[hsl(var(--fc-fg-muted))] leading-relaxed">{intro}</p>
      <div className="flex flex-wrap gap-x-4 gap-y-1 mb-4 text-[11px] text-[hsl(var(--fc-fg-secondary))]">
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: whoColor.ours }} />{ours}</span>
        {legend.map((w) => (
          <span key={w} className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: whoColor[w] }} />{legendLabel[w]}</span>
        ))}
      </div>
      <div className="space-y-4">
        {rows.map((b) => {
          const max = Math.max(...b.scores.map((x) => x.value));
          return (
            <div key={b.name}>
              <div className="flex items-baseline justify-between gap-3">
                <div className="text-sm font-semibold text-[hsl(var(--fc-fg-primary))]">{b.name}</div>
                <div className="text-[11px] text-[hsl(var(--fc-fg-muted))]">{b.unit}{b.note ? ` · ${b.note}` : ""}</div>
              </div>
              <div className="mt-1.5 space-y-1">
                {b.scores.map((x) => (
                  <div key={x.model} className="grid grid-cols-[7.5rem_1fr_3.5rem] items-center gap-2">
                    <div className={"text-[11px] truncate " + (x.who === "ours" ? "font-semibold text-[hsl(var(--brand-primary))]" : "text-[hsl(var(--fc-fg-secondary))]")}>{x.model}</div>
                    <div className="h-2.5 rounded-full bg-[hsl(var(--fc-bg-tertiary))/0.5] overflow-hidden">
                      <div className="h-full rounded-full" style={{ width: `${Math.max(4, (x.value / max) * 100)}%`, background: whoColor[x.who] }} />
                    </div>
                    <div className={"text-right font-mono text-[11px] " + (x.who === "ours" ? "font-bold text-[hsl(var(--brand-primary))]" : "text-[hsl(var(--fc-fg-primary))]")}>{x.value}</div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <p className="mt-4 text-[11px] text-[hsl(var(--fc-fg-muted))] leading-relaxed">{foot}</p>
    </div>
  );
}

function Th({ children }: { children: React.ReactNode }) {
  return <th className="py-2.5 pr-4 text-left text-[11px] font-semibold uppercase tracking-wider text-[hsl(var(--fc-fg-muted))]">{children}</th>;
}

export default function TokenomicsPage() {
  const builds = (data as unknown as BuildsData).builds;
  const classes = classNodes.map((c) => {
    const b = builds.find((x) => x.id === c.id);
    if (!b || !b.use) throw new Error(`tokenomics: build "${c.id}" is missing from web/data/builds.json or has no use block`);
    return { ...c, klass: b.klass, role: b.use.role, users: b.use.users };
  });
  return (
    <>
      <div className="bg-[hsl(var(--brand-primary))] text-[hsl(var(--brand-accent-fg))]">
        <div className="mx-auto max-w-6xl px-5 py-16 md:py-20">
          <div className="text-[11px] font-semibold uppercase tracking-widest text-[hsl(var(--brand-accent))] mb-3">
            Tokenomics
          </div>
          <h1 className="text-4xl md:text-5xl font-bold tracking-tight max-w-4xl">
            Four model classes, and what a token costs on the flagship.
          </h1>
          <p className="mt-5 text-lg max-w-3xl leading-relaxed text-[hsl(var(--brand-accent-fg))/0.9]">
            A FlatClaw customer pays its cloud provider for the GPU footprint of each model class it runs, and
            nothing by the token. Each of the four classes has a footprint, a monthly bill and a number of people
            it is sized for at the same moment. The flagship class turns one H100-class card into output at about
            66 cents per million tokens on the reference lane, for a team of twenty to thirty. Here is each class,
            and the math for the flagship with the rate card of December 2026.
          </p>
        </div>
      </div>

      <Section
        eyebrow="01 · Ability and price"
        title="The flagship class against the hosted models it competes with."
        lede="List prices per million output tokens, read on December 3, 2026, next to published head-to-head results. The flagship class is priced with the cheapest hosted models and outscores the mid-tier ones. The frontier class follows, with the figures Amazon publishes for Ergo."
      >
        <div className="space-y-10">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[hsl(var(--brand-primary))] mb-3">Flagship class · Gemma 4 31B</div>
            <div className="grid lg:grid-cols-2 gap-8 items-start">
              <PriceCard
                title="Price, per 1M output tokens"
                intro="The hosted models a flagship tenant would otherwise rent, from the entry tier up to Sonnet 5.5 and GPT-6.2 Sol, including the open models the cheapest hosts serve."
                rows={standardRates}
              />
              <BenchCard
                title="Ability: Gemma 4 31B against the mid-tier hosted models"
                intro="Published results against hosted models on the price list. Gemma 4 31B outscores Claude Haiku 4.5, Llama 4 Maverick and Mistral Medium 3.5 on knowledge and reasoning, edges GPT-5.4 mini and Gemini 3.5 Flash-Lite, and leads Haiku 4.5 by 200 points of human preference."
                ours="Gemma 4 31B, FlatClaw flagship class"
                legend={["anthropic", "openai", "google", "meta", "mistral"]}
                rows={standardHeadToHead}
                foot="Bars are drawn relative to the best score in each row. Arena Elo as of June 2026; benchmark figures as published by the labs and the Artificial Analysis, Vals and benchlm leaderboards; see sources."
              />
            </div>
          </div>

          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[hsl(var(--brand-primary))] mb-3">Frontier class · Amazon Ergo</div>
            <div className="bg-[hsl(var(--fc-bg-surface))] rounded-xl ring-1 ring-[hsl(var(--fc-bg-tertiary))] p-6 shadow-sm max-w-3xl">
              <p className="text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
                Amazon released Ergo on December 1, 2026. These are the figures on its model card, from Amazon&apos;s own
                runs. Amazon also says the model trails the strongest closed models on first-attempt accuracy. The
                cost per token of this class depends on the node and on how busy it is kept, so it is worked out
                per deployment.
              </p>
              <dl className="mt-4 grid sm:grid-cols-2 gap-x-8 gap-y-2 text-sm">
                {ergoPublished.map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-4 border-b border-[hsl(var(--fc-bg-tertiary))] py-1.5">
                    <dt className="text-[hsl(var(--fc-fg-muted))]">{k}</dt>
                    <dd className="font-semibold text-right text-[hsl(var(--fc-fg-primary))]">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </div>

        <div className="mt-8">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[hsl(var(--fc-fg-muted))] mb-3">The same month, billed by the token</div>
          <div className="grid md:grid-cols-3 gap-4">
            {sameMonth.map((m) => (
              <div key={m.node} className="bg-[hsl(var(--fc-bg-surface))] rounded-xl ring-1 ring-[hsl(var(--fc-bg-tertiary))] p-5 shadow-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <div>
                    <div className="font-semibold text-sm text-[hsl(var(--fc-fg-primary))]">{m.node}</div>
                    <div className="text-xs text-[hsl(var(--fc-fg-muted))]">{m.tokens}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-lg font-extrabold text-[hsl(var(--brand-primary))] whitespace-nowrap">{m.flat}</div>
                    <div className="text-[10px] uppercase tracking-wide text-[hsl(var(--fc-fg-muted))]">FlatClaw</div>
                  </div>
                </div>
                <table className="mt-3 w-full text-xs">
                  <tbody className="divide-y divide-[hsl(var(--fc-bg-tertiary))]">
                    {m.rows.map(([k, v]) => (
                      <tr key={k}>
                        <td className="py-1.5 pr-3 text-[hsl(var(--fc-fg-secondary))]">{k}</td>
                        <td className="py-1.5 text-right font-mono text-[hsl(var(--fc-fg-primary))] whitespace-nowrap">{v}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        </div>
      </Section>

      <Section
        eyebrow="02 · The classes"
        title="What each class costs to run, and who it serves."
        lede="All-in figures on our reference lane at list: the GPU node, the control plane and the weights volume, held warm all month. Other clouds price the same footprint differently, and the Builds page carries dated estimates for Azure and AWS. A card is sized by the people using it at the same moment. A team is larger than that number, because people read a result, edit a document or take a call between questions."
        variant="soft"
      >
        <div className="bg-[hsl(var(--fc-bg-surface))] rounded-xl ring-1 ring-[hsl(var(--fc-bg-tertiary))] p-5 md:p-6 shadow-sm overflow-x-auto">
          <table className="w-full min-w-[920px] text-sm">
            <thead>
              <tr>
                <Th>{""}</Th>
                {classes.map((c) => (
                  <Th key={c.id}>{c.klass}</Th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[hsl(var(--fc-bg-tertiary))]">
              <tr>
                <td className="py-2.5 pr-4 text-[hsl(var(--fc-fg-secondary))] align-top w-[16%]">Role</td>
                {classes.map((c) => (
                  <td key={c.id} className="py-2.5 pr-4 align-top text-[hsl(var(--fc-fg-primary))]">{c.role}</td>
                ))}
              </tr>
              <tr>
                <td className="py-2.5 pr-4 text-[hsl(var(--fc-fg-secondary))] align-top">Model</td>
                {classes.map((c) => (
                  <td key={c.id} className="py-2.5 pr-4 align-top text-[hsl(var(--fc-fg-primary))]">{c.model}</td>
                ))}
              </tr>
              <tr>
                <td className="py-2.5 pr-4 text-[hsl(var(--fc-fg-secondary))] align-top">Cloud node</td>
                {classes.map((c) => (
                  <td key={c.id} className="py-2.5 pr-4 align-top text-[hsl(var(--fc-fg-primary))]">{c.node}</td>
                ))}
              </tr>
              <tr className="bg-[hsl(var(--brand-accent))/0.06]">
                <td className="py-2.5 pr-4 text-[hsl(var(--fc-fg-secondary))] align-top">Cloud bill, held warm all month</td>
                {classes.map((c) => (
                  <td key={c.id} className="py-2.5 pr-4 align-top font-bold text-[hsl(var(--brand-primary))]">{c.bill}</td>
                ))}
              </tr>
              <tr>
                <td className="py-2.5 pr-4 text-[hsl(var(--fc-fg-secondary))] align-top">Sized for</td>
                {classes.map((c) => (
                  <td key={c.id} className="py-2.5 pr-4 align-top text-[hsl(var(--fc-fg-primary))]">{c.users}</td>
                ))}
              </tr>
            </tbody>
          </table>
          <p className="mt-4 text-xs text-[hsl(var(--fc-fg-muted))] leading-relaxed">
            The models are examples of each class and the user figures are planning estimates. Those for the small,
            mid and flagship classes are the Managed Service Subscription&apos;s sizing, and those for the frontier class
            follow the serving figures published with Amazon Ergo on December 1, 2026. When a team outgrows its
            card, the same model goes on a second card in the same tenancy. The machine a customer can buy for each class, and the cloud node that runs the
            same checkpoint, are on the{" "}
            <Link href="/builds" className="font-semibold text-[hsl(var(--brand-primary))] hover:text-[hsl(var(--brand-accent))]">builds page</Link>.
          </p>
          <p className="mt-3 text-xs text-[hsl(var(--fc-fg-muted))] leading-relaxed">
            Where the frontier figures come from: in the serving figures the SGLang team, Amazon and NVIDIA published
            with the model, 32 coding-agent sessions at once on B200s each get about 84 tokens a second with the
            first token inside a second, and 64 at once each get about 31 tokens a second with the first token in
            about three seconds. On eight H200s with vLLM the published figure is one user at about 106 tokens a
            second, and ten to twenty at the same moment is our estimate from it.
          </p>
        </div>

        <div className="mt-6 grid lg:grid-cols-[1.1fr_1fr] gap-6 items-start">
          <div className="bg-[hsl(var(--fc-bg-surface))] rounded-xl ring-1 ring-[hsl(var(--fc-bg-tertiary))] p-5 md:p-6 shadow-sm">
            <h3 className="font-semibold text-base mb-1 text-[hsl(var(--fc-fg-primary))]">What a token costs on the flagship class</h3>
            <table className="mt-2 w-full text-sm">
              <tbody className="divide-y divide-[hsl(var(--fc-bg-tertiary))]">
                {flagshipMath.map(([k, v]) => (
                  <tr key={k} className={k.startsWith("Per 1M") ? "bg-[hsl(var(--brand-accent))/0.06]" : ""}>
                    <td className="py-2.5 pr-4 text-[hsl(var(--fc-fg-secondary))] align-top">{k}</td>
                    <td className={"py-2.5 text-right align-top whitespace-nowrap " + (k.startsWith("Per 1M") ? "font-bold text-[hsl(var(--brand-primary))]" : "text-[hsl(var(--fc-fg-primary))]")}>{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-4 text-xs text-[hsl(var(--fc-fg-muted))] leading-relaxed">
              Throughput reference: Gemma 4 31B at FP8 on one H100 with SGLang, about 1,260 output tokens per second
              aggregate at concurrency 128, with the node in use all month. It is the batched aggregate that pays the
              bill. A node that is used less costs more per token.
            </p>
          </div>
          <div className="bg-[hsl(var(--brand-primary))/0.07] rounded-xl p-6 ring-1 ring-[hsl(var(--brand-primary))/0.25]">
            <h3 className="font-semibold text-base mb-2 text-[hsl(var(--brand-primary))]">The flagship class against the rate card</h3>
            <p className="text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
              About $0.66 per million output tokens. Against Sonnet 5.5 at $10 that is a fifteenth of the price for
              the same tier of work; against Opus 5.5, Fable 5.2 and GPT-6.2 Astra it is 30–61× cheaper. It sits
              inside the range that hosts charge for Gemma 4 31B itself, $0.34 to $1.15, and the node is private.
            </p>
          </div>
        </div>

      </Section>

      <Section
        eyebrow="03 · Beyond price"
        title="What a model inside the tenancy buys that a rate card cannot show."
        lede="A model inside the tenancy is a different product from a hosted API, even at the same price per token."
      >
        <div className="grid md:grid-cols-2 gap-4">
          {beyondPrice.map(([k, v]) => (
            <div key={k} className="bg-[hsl(var(--fc-bg-surface))] rounded-lg ring-1 ring-[hsl(var(--fc-bg-tertiary))] p-5">
              <div className="font-semibold text-sm text-[hsl(var(--fc-fg-primary))]">{k}</div>
              <p className="mt-1.5 text-sm text-[hsl(var(--fc-fg-secondary))] leading-relaxed">{v}</p>
            </div>
          ))}
        </div>
      </Section>

      <Section
        eyebrow="04 · Which class"
        title="Pick the node for the work."
        lede="The choice is not model brand or vendor preference. It is whether the hardest work is allowed to leave the building."
        variant="soft"
      >
        <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {whichClass.map(([k, v]) => (
            <div key={k} className="bg-[hsl(var(--fc-bg-surface))] rounded-lg ring-1 ring-[hsl(var(--fc-bg-tertiary))] p-5">
              <div className="font-mono text-sm font-semibold text-[hsl(var(--brand-primary))]">{k}</div>
              <p className="mt-2 text-sm text-[hsl(var(--fc-fg-secondary))] leading-relaxed">{v}</p>
            </div>
          ))}
        </div>
        <p className="mt-8 text-base italic text-[hsl(var(--fc-fg-secondary))] max-w-3xl leading-relaxed">
          The numbers move as open weights improve, as serving stacks improve, as providers reprice, and as GPU rates
          change. We re-run the math quarterly and ship whichever shape is cheapest per resolved task. Rate card
          refreshed December 3, 2026; hardware prices, with the date each was read, are on the{" "}
          <Link href="/builds" className="font-semibold not-italic text-[hsl(var(--brand-primary))] hover:text-[hsl(var(--brand-accent))]">builds page</Link>.
        </p>
        <div className="mt-8">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[hsl(var(--fc-fg-muted))]">Sources</div>
          <ul className="mt-2 grid sm:grid-cols-2 gap-x-8 gap-y-1 text-xs text-[hsl(var(--fc-fg-secondary))]">
            {sources.map((s) => (
              <li key={s.href}>
                <a href={s.href} target="_blank" rel="noreferrer" className="hover:text-[hsl(var(--brand-primary))] underline decoration-[hsl(var(--fc-bg-tertiary))] underline-offset-2">{s.label}</a>
              </li>
            ))}
          </ul>
        </div>
      </Section>
    </>
  );
}
