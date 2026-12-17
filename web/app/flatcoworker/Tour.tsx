"use client";

import { useState } from "react";
import { Screenshot } from "@/components/Screenshot";

const steps = [
  {
    screen: "compare",
    label: "Compare bids",
    caption: "Bid A looks $8,400 cheaper",
    detail: "Bid A excludes site cleanup and says nothing about equipment rental. Bid B includes both in its $194,600 price.",
    alt: "Oak Hall comparison table: Bid A at $186,200 excludes cleanup. Bid B at $194,600 covers cleanup and rental.",
  },
  {
    screen: "follow-up",
    label: "Draft a follow-up",
    caption: "Ask for the two missing prices",
    detail: "The draft asks the supplier to quote cleanup and confirm the rental cost. You can review the wording before you copy it. Nothing gets sent.",
    alt: "Draft supplier email asking for separate cleanup and equipment rental charges and a revised total.",
  },
  {
    screen: "revised",
    label: "Review changes",
    caption: "Bid B now costs $600 less",
    detail: "Cleanup adds $5,600 and rental adds $3,400. With both items included, Bid A rises to $195,200. Now the team can compare the same scope.",
    alt: "Original and revised Bid A side by side, with the total increasing from $186,200 to $195,200.",
  },
];

const workspaces = [
  {
    label: "Estimating",
    screen: "workspace",
    caption: "Which costs are missing?",
    detail: "Select Bid A and Bid B. Leave the scope notes in the team folder. The two chips above the question show exactly which files you are about to share with the model.",
    alt: "Estimating workspace with Bid A and Bid B attached, scope notes unselected and a draft question about missing costs.",
  },
  {
    label: "Purchasing",
    screen: "invoice",
    caption: "Does invoice 1042 match the order?",
    detail: "Attach the invoice and purchase order before approving payment. In this example, the invoice lists $640 for delivery against $320 on the order. Check whether a second truck came.",
    alt: "Purchasing workspace with a purchase order and invoice 1042 attached to a draft request to flag charges.",
  },
  {
    label: "Operations",
    screen: "handoff",
    caption: "Can the crew start at 8 AM?",
    detail: "The schedule lists an 8 AM delivery, but the site walk notes say the loading bay is blocked. Ask for a handoff that spells out what to do before the crew arrives.",
    alt: "Operations workspace with site walk notes and the schedule attached to a draft handoff question.",
  },
];

export function WorkspaceTour() {
  const [index, select] = useState(0);
  const current = workspaces[index];
  return (
    <div className="grid items-center gap-7 lg:grid-cols-[1fr_1.8fr] lg:gap-12">
      <div>
        <div role="group" aria-label="Choose a workspace" className="flex flex-wrap gap-2">
          {workspaces.map(({ label }, i) => (
            <button key={label} type="button" aria-pressed={i === index} aria-controls="workspace-example" onClick={() => select(i)}
              className="cursor-pointer rounded-full border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:border-sky-700 aria-pressed:border-sky-800 aria-pressed:bg-sky-800 aria-pressed:text-white">{label}</button>
          ))}
        </div>
        <div id="workspace-example" aria-live="polite">
          <h3 className="mt-6 text-2xl font-semibold tracking-tight">{current.caption}</h3>
          <p className="mt-3 leading-relaxed text-slate-600">{current.detail}</p>
        </div>
      </div>
      <Screenshot src={`/flatcoworker/${current.screen}.webp`} alt={current.alt} caption={current.caption} width={2160} height={1520} />
    </div>
  );
}

export function OakHallTour() {
  const [index, select] = useState(0);
  const current = steps[index];
  return (
    <div className="grid items-center gap-5 lg:grid-cols-[1fr_1.8fr] lg:gap-10">
      <div role="group" aria-label="Oak Hall tour steps" className="grid grid-cols-3 gap-2 lg:grid-cols-1 lg:gap-3">
        {steps.map(({ label, detail, screen }, i) => (
          <button type="button" key={screen} aria-label={label} aria-describedby={`step-${screen}`} aria-pressed={index === i} aria-controls="oak-hall-screen" onClick={() => select(i)}
            className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-slate-200 bg-white px-1 py-3 hover:border-sky-400 aria-pressed:border-sky-600 aria-pressed:bg-sky-50 lg:flex-row lg:items-start lg:gap-4 lg:p-5 lg:text-left">
            <span aria-hidden="true" className={`grid size-7 shrink-0 place-items-center rounded-full text-sm font-bold ${index === i ? "bg-sky-700 text-white" : "bg-slate-100 text-slate-600"}`}>{i + 1}</span>
            <span>
              <span className="block text-sm font-semibold lg:text-lg">{label}</span>
              <span id={`step-${screen}`} className="mt-1.5 hidden text-sm leading-relaxed text-slate-600 lg:block">{detail}</span>
            </span>
          </button>
        ))}
      </div>
      <figure id="oak-hall-screen" aria-live="polite">
        <Screenshot src={`/flatcoworker/${current.screen}.webp`} alt={current.alt} caption={current.caption} width={2160} height={1520} />
        <figcaption className="mt-4 text-sm leading-relaxed">
          <span className="mr-3 font-semibold text-sky-800">{index + 1} / {steps.length}</span>
          <strong>{current.caption}</strong>
          <span className="mt-1 block text-slate-600 lg:hidden">{current.detail}</span>
        </figcaption>
      </figure>
    </div>
  );
}

export function BidCalculator() {
  const [extras, setExtras] = useState(9000);
  const amount = (value: number) => `$${value.toLocaleString("en-US")}`;
  const difference = extras - 8400;
  return (
    <div className="mt-10 grid items-center gap-6 rounded-2xl bg-sky-950 p-6 text-white sm:p-8 md:grid-cols-2 md:gap-12">
      <div>
        <label htmlFor="extra-cost" className="text-xl font-semibold">What if cleanup and rental cost less?</label>
        <p className="mt-2 text-sm leading-relaxed text-sky-100">Adjust the extra costs on Bid A. At $8,400 the two bids tie.</p>
        <div className="mt-5 flex items-center justify-between gap-3 text-sm">
          <span>Cleanup + rental</span>
          <output htmlFor="extra-cost" className="font-semibold tabular-nums">{amount(extras)}</output>
        </div>
        <input id="extra-cost" type="range" min="0" max="15000" step="100" value={extras} aria-valuetext={amount(extras)}
          className="mt-2 h-6 w-full cursor-pointer accent-sky-300" onChange={event => setExtras(event.target.valueAsNumber)} />
      </div>
      <div>
        <dl className="flex gap-6 border-b border-white/20 pb-4 text-sm text-sky-100 sm:gap-12">
          <div><dt>Bid A with extras</dt><dd className="mt-1 text-xl font-semibold text-white tabular-nums sm:text-2xl">{amount(186200 + extras)}</dd></div>
          <div><dt>Bid B</dt><dd className="mt-1 text-xl font-semibold text-white tabular-nums sm:text-2xl">$194,600</dd></div>
        </dl>
        <p className="mt-4 text-lg font-semibold text-sky-200" aria-live="polite">{difference === 0 ? "The bids are equal." : `Bid ${difference > 0 ? "B" : "A"} costs ${amount(Math.abs(difference))} less.`}</p>
      </div>
    </div>
  );
}
