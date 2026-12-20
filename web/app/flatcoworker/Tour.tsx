"use client";

import { useState } from "react";

const workspaces = [
  {
    label: "Personal",
    files: ["My invoice", "My receipt"],
    caption: "Was delivery charged twice?",
    detail: "Personal doesn’t use a FlatCrate’s tools or share these files with a team. Sending the question still gives the selected model the attached content.",
    prompt: "Compare the delivery lines. Which amount should I ask the supplier to check?",
  },
  {
    label: "Estimating",
    files: ["Bid A", "Bid B"],
    caption: "Which costs are missing?",
    detail: "The lower bid excludes cleanup and leaves equipment rental unpriced. Leave the other files in the workspace and ask about the two bids.",
    prompt: "Compare the cleanup and rental terms. Draft a note asking the supplier for any missing prices.",
  },
  {
    label: "Purchasing",
    files: ["Purchase order", "Invoice"],
    caption: "Does the invoice match the order?",
    detail: "The invoice lists $640 for delivery against $320 on the order. Before approving payment, check whether a second truck came.",
    prompt: "Flag any charges that differ from the purchase order. What should I confirm before paying?",
  },
  {
    label: "Operations",
    files: ["Schedule", "Site notes"],
    caption: "Can the crew start at 8 AM?",
    detail: "The schedule lists an 8 AM delivery, but the site notes say the loading bay is blocked.",
    prompt: "Compare the schedule with the site notes. Draft a handoff listing what needs to happen before the crew arrives.",
  },
];

export function WorkspaceTour() {
  const [index, select] = useState(1);
  const current = workspaces[index];
  return (
    <div>
      <div role="group" aria-label="Choose a workspace" className="flex flex-wrap gap-2">
        {workspaces.map(({ label }, i) => (
          <button key={label} type="button" aria-pressed={i === index} aria-controls="workspace-example" onClick={() => select(i)}
            className="cursor-pointer rounded-full border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:border-sky-700 aria-pressed:border-sky-800 aria-pressed:bg-sky-800 aria-pressed:text-white">{label}</button>
        ))}
      </div>
      <div id="workspace-example" aria-live="polite" className="mt-6 grid items-center gap-6 md:grid-cols-2 lg:gap-12">
        <div>
          <h3 className="text-2xl font-semibold tracking-tight">{current.caption}</h3>
          <p className="mt-3 leading-relaxed text-slate-600">{current.detail}</p>
        </div>
        <div className="rounded-xl bg-sky-50 p-6">
          <p className="text-sm font-semibold text-sky-800">Sample attachments: {current.files.join(" and ")}</p>
          <blockquote className="mt-3 leading-relaxed text-slate-900">{current.prompt}</blockquote>
        </div>
      </div>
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
