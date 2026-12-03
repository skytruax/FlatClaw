import type { Metadata } from "next";
import Link from "next/link";
import { Section } from "@/components/Section";

export const metadata: Metadata = {
  title: "Tokenomics",
  description:
    "What a token costs on FlatClaw's flagship class, one H100-class card, against the hosted API rate card of October 2026, and where the other three model classes stand.",
};

/* Output-token prices per million, ranked: hosted list prices (October 2026, sources at the foot of the page)
   and FlatClaw's own nodes, all-in, at full utilization. */
type RateRow = { name: string; price: string; note?: string; ours?: boolean };
const standardRates: RateRow[] = [
  { name: "Claude Haiku 5.5", price: "$0.50 – $2.50", note: "tiered by request size" },
  { name: "Llama 4 Maverick, hosted", price: "$0.60", note: "open weights, cheapest hosts" },
  { name: "FlatClaw flagship class", price: "$0.66", note: "Gemma 4 31B at FP8 on one H100", ours: true },
  { name: "GPT-5.6 Luna", price: "$1.20" },
  { name: "Gemini 3.5 Flash-Lite", price: "$2.50" },
  { name: "Gemini 3.8 Flash", price: "$3.75" },
  { name: "GPT-5.4 mini", price: "$4.50" },
  { name: "Claude Haiku 4.5", price: "$5" },
  { name: "Mistral Medium 3.5, hosted", price: "$7.50" },
  { name: "Claude Sonnet 5.5", price: "$10" },
];

/* The flagship class has a measured throughput, so it has a cost per token. The frontier class does not yet:
   Amazon Ergo was released on December 1, 2026 and nothing is published or measured for the nodes we size it on. */
const classRows: { k: string; standard: string; frontier: string }[] = [
  { k: "Model", standard: "Gemma 4 31B at FP8, 256K context", frontier: "Amazon Ergo, 1.1T mixture of experts, 1M context" },
  { k: "Cloud node", standard: "1 × H100 80 GB", frontier: "8 × H200, or 8 × B200" },
  { k: "Cloud bill on the reference lane, held warm all month", standard: "about $2,200", frontier: "about $18,700 (H200) or $34,700 (B200)" },
  { k: "Aggregate output", standard: "about 1,260 tokens/s at concurrency 128", frontier: "not yet measured" },
  { k: "Output tokens per month", standard: "about 3.3 billion", frontier: "not yet measured" },
  { k: "Per 1M output tokens", standard: "about $0.66", frontier: "not yet measured" },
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
      ["GPT-5.5 at $30", "$99,000"],
    ],
  },
];

/* Published head-to-head results (sources at the foot of the page). Bars are drawn relative to the best score in each row. */
type Who = "ours" | "openai" | "anthropic" | "google" | "meta" | "mistral";
type Bench = { name: string; unit: string; note?: string; scores: { model: string; value: number; who: Who }[] };
/* What Amazon publishes for Ergo on its model card. Its own runs; we have run none. */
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
    "Small and mid classes",
    "A specialist model for one job: a support agent, an intake parser, a phone line. One small or mid-size card, built per deployment.",
  ],
  [
    "Flagship class",
    "The default. One H100-class card to itself and the model a whole team shares, for the work most teams do all day. It is the class tenants run today and the one with a measured cost per token.",
  ],
  [
    "Frontier class",
    "For the hardest work that must stay inside the tenancy: deep reasoning, long agentic runs, whole document sets in one context. Eight GPUs as one service, beside the flagship, sized per deployment.",
  ],
];

const sources: { label: string; href: string }[] = [
  { label: "Anthropic API pricing", href: "https://www.anthropic.com/pricing" },
  { label: "OpenAI API pricing", href: "https://openai.com/api/pricing/" },
  { label: "Gemini API pricing", href: "https://ai.google.dev/gemini-api/docs/pricing" },
  { label: "Gemma 4 31B hosted providers (Artificial Analysis)", href: "https://artificialanalysis.ai/models/gemma-4-31b/providers" },
  { label: "Amazon Ergo model card (Hugging Face)", href: "https://huggingface.co/Amazon-FMR/Ergo" },
  { label: "Amazon Ergo serving recipe (SGLang docs)", href: "https://docs.sglang.io/cookbook/autoregressive/Amazon/Ergo" },
  { label: "Amazon Ergo serving recipe (vLLM recipes)", href: "https://recipes.vllm.ai/Amazon-FMR/Ergo" },
  { label: "Gemma 4 31B vs Claude Haiku 4.5 (Artificial Analysis)", href: "https://artificialanalysis.ai/models/comparisons/gemma-4-31b-vs-claude-4-5-haiku-reasoning" },
  { label: "Gemma 4 benchmarks and arena Elo", href: "https://gemma4all.com/blog/gemma-4-benchmarks-performance" },
  { label: "Llama 4 Maverick (Artificial Analysis)", href: "https://artificialanalysis.ai/models/llama-4-maverick" },
  { label: "GPT-5.4 mini benchmarks and pricing (benchlm)", href: "https://benchlm.ai/compare/gpt-5-4-mini-vs-gpt-5-5" },
  { label: "Gemini 3.5 Flash-Lite (Artificial Analysis)", href: "https://artificialanalysis.ai/models/gemini-3-5-flash-lite" },
  { label: "Mistral Medium 3.5 (Vals AI)", href: "https://www.vals.ai/models/mistralai_mistral-medium-3.5" },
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
  return (
    <>
      <div className="bg-[hsl(var(--brand-primary))] text-[hsl(var(--brand-accent-fg))]">
        <div className="mx-auto max-w-6xl px-5 py-16 md:py-20">
          <div className="text-[11px] font-semibold uppercase tracking-widest text-[hsl(var(--brand-accent))] mb-3">
            Tokenomics
          </div>
          <h1 className="text-4xl md:text-5xl font-bold tracking-tight max-w-4xl">
            Four model classes, and what a token costs on the one we have measured.
          </h1>
          <p className="mt-5 text-lg max-w-3xl leading-relaxed text-[hsl(var(--brand-accent-fg))/0.9]">
            A FlatClaw customer pays its cloud provider for the GPU footprint of each model class it runs, not for
            tokens. The flagship class turns one H100-class card into output at about 66 cents per million tokens on
            the reference lane. The small and mid classes are built per deployment, and the frontier class now runs
            Amazon Ergo, released in December 2026, which we have not yet measured. Here is the math for the
            flagship, with the rate card of October 2026.
          </p>
        </div>
      </div>

      <Section
        eyebrow="01 · Ability and price"
        title="The flagship class against the hosted models it competes with."
        lede="October 2026 list prices per million output tokens, next to published head-to-head results. The flagship class is priced with the cheapest hosted models and outscores the mid-tier ones. The frontier class has no figure of ours yet, so it has no row in a price table."
      >
        <div className="space-y-10">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[hsl(var(--brand-primary))] mb-3">Flagship class · Gemma 4 31B</div>
            <div className="grid lg:grid-cols-2 gap-8 items-start">
              <PriceCard
                title="Price, per 1M output tokens"
                intro="The hosted models a flagship tenant would otherwise rent, from the entry tier up to Sonnet 5.5, including the open models the cheapest hosts serve."
                rows={standardRates}
              />
              <BenchCard
                title="Ability: Gemma 4 31B against the mid-tier hosted models"
                intro="Published results against the hosted models on the price list. Gemma 4 31B outscores Claude Haiku 4.5, Llama 4 Maverick and Mistral Medium 3.5 on knowledge and reasoning, edges GPT-5.4 mini and Gemini 3.5 Flash-Lite, and leads Haiku 4.5 by 200 points of human preference."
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
                runs. Amazon also says the model trails the strongest closed models on first-attempt accuracy. No
                throughput is published for the eight-GPU nodes we size it on and we have not measured one, so we
                publish no cost per token for this class yet.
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
        title="What a token costs on each node."
        lede="All-in figures on our reference lane at list: the GPU node, the control plane and the weights volume. Other clouds price the same footprint differently, and the Builds page carries dated estimates for Azure and AWS. The small and mid classes are sized per deployment and have no measured figure yet."
        variant="soft"
      >
        <div className="bg-[hsl(var(--fc-bg-surface))] rounded-xl ring-1 ring-[hsl(var(--fc-bg-tertiary))] p-5 md:p-6 shadow-sm overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr>
                <Th>{""}</Th>
                <Th>Flagship class</Th>
                <Th>Frontier class</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[hsl(var(--fc-bg-tertiary))]">
              {classRows.map((r) => (
                <tr key={r.k} className={r.k.startsWith("Per 1M") ? "bg-[hsl(var(--brand-accent))/0.06]" : ""}>
                  <td className="py-2.5 pr-4 text-[hsl(var(--fc-fg-secondary))] align-top w-[28%]">{r.k}</td>
                  <td className={"py-2.5 pr-4 align-top " + (r.k.startsWith("Per 1M") ? "font-bold text-[hsl(var(--brand-primary))]" : "text-[hsl(var(--fc-fg-primary))]")}>{r.standard}</td>
                  <td className={"py-2.5 align-top " + (r.k.startsWith("Per 1M") ? "font-bold text-[hsl(var(--brand-primary))]" : "text-[hsl(var(--fc-fg-primary))]")}>{r.frontier}</td>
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

        <div className="mt-6 grid md:grid-cols-2 gap-6">
          <div className="bg-[hsl(var(--brand-primary))/0.07] rounded-xl p-6 ring-1 ring-[hsl(var(--brand-primary))/0.25]">
            <h3 className="font-semibold text-base mb-2 text-[hsl(var(--brand-primary))]">Flagship class, in one line</h3>
            <p className="text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
              About $0.66 per million output tokens. Against Sonnet 5.5 at $10 that is a fifteenth of the price for
              the same tier of work; against Opus 5.5, GPT-5.5 and Fable 5.1 it is 30–76× cheaper. It undercuts
              renting Gemma 4 31B from the cheapest host, and the node is private.
            </p>
          </div>
          <div className="bg-[hsl(var(--brand-primary))/0.07] rounded-xl p-6 ring-1 ring-[hsl(var(--brand-primary))/0.25]">
            <h3 className="font-semibold text-base mb-2 text-[hsl(var(--brand-primary))]">Frontier class, in one line</h3>
            <p className="text-sm leading-relaxed text-[hsl(var(--fc-fg-secondary))]">
              About $18,700 a month on the reference lane for eight H200s, or about $34,700 for eight B200s, to run
              Amazon Ergo inside the tenancy. The cost per token waits for a measurement on those nodes.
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
        <div className="grid md:grid-cols-3 gap-4">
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
          refreshed October 8, 2026; hardware prices, with the date each was read, are on the{" "}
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
