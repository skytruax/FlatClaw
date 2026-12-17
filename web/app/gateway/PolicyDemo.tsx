"use client";

import { useState } from "react";
import { Ban, CheckCircle2, CircleDashed, Clock3, FileSpreadsheet, FolderLock, ListChecks, Mail, RotateCcw } from "lucide-react";

const requests = [
  {
    icon: FileSpreadsheet, label: "Compare two bids", client: "FlatCoworker", route: "Model",
    question: "Which Oak Hall costs are missing from Bid A?",
    permission: "Estimating model assigned", enabled: true,
    blocked: "This model is not assigned. The Portal stops the request before it reaches inference.",
    result: "The configured model receives the question and the two attached bid sheets. Other workspace files stay out of the request.",
  },
  {
    icon: ListChecks, label: "Read a Jira issue", client: "FlatCode", route: "MCP tool",
    question: "What are the acceptance criteria for issue APP-42?",
    permission: "Jira issue lookup allowed", enabled: true,
    blocked: "The read tool is unavailable. No request goes to Jira.",
    result: "The Portal uses the assigned Jira connection to look up the issue. The extension gets the tool result, not the Jira token.",
  },
  {
    icon: Mail, label: "Email a supplier", client: "FlatCoworker", route: "MCP tool",
    question: "Send the supplier a request for a revised rental price.",
    permission: "Mail tool assigned", enabled: true, review: true,
    blocked: "This user cannot use the mail tool. There is no message to approve.",
    result: "This connector requires review. The Portal holds the proposed message for an authorized reviewer. Nothing has been sent.",
  },
  {
    icon: FolderLock, label: "Open Contracts", client: "FlatCoworker", route: "Workspace",
    question: "Show the files in the Contracts workspace.",
    permission: "Contracts membership", enabled: false,
    blocked: "Membership in Estimating does not include Contracts. The Portal returns no file names or contents.",
    result: "The user can browse Contracts. Listing a folder does not attach its documents to a model request.",
  },
];

export function PolicyDemo() {
  const [index, setIndex] = useState(2);
  const [active, setActive] = useState(true);
  const [permissions, setPermissions] = useState(() => requests.map(request => request.enabled));
  const request = requests[index];
  const allowed = active && permissions[index];
  const review = allowed && request.review;
  const status = !allowed ? "Blocked" : review ? "Awaiting approval" : "Allowed";
  const Icon = !allowed ? Ban : review ? Clock3 : CheckCircle2;

  return (
    <div className="overflow-hidden rounded-2xl bg-white shadow-lg ring-1 ring-slate-200">
      <div className="flex items-center justify-between gap-4 bg-slate-800 px-5 py-4 text-sm text-white sm:px-7">
        <strong>Policy simulator</strong>
        <button type="button" className="inline-flex cursor-pointer items-center gap-2 rounded text-sky-200 hover:text-white" onClick={() => {
          setIndex(2);
          setActive(true);
          setPermissions(requests.map(item => item.enabled));
        }}><RotateCcw size={15} aria-hidden="true" /> Reset example</button>
      </div>
      <div className="grid lg:grid-cols-[0.8fr_1.4fr]">
        <div className="border-b border-slate-200 bg-slate-50 p-4 sm:p-6 lg:border-r lg:border-b-0">
          <fieldset>
            <legend className="mb-3 text-xs font-bold uppercase tracking-widest text-slate-600">Sample request</legend>
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-1">
              {requests.map(({ icon: RequestIcon, label }, i) => (
                <button key={label} type="button" aria-pressed={index === i} aria-controls="decision" onClick={() => setIndex(i)}
                  className="flex cursor-pointer flex-col items-start gap-2 rounded-lg border border-slate-200 bg-white px-3 py-3 text-left text-sm font-semibold hover:border-sky-500 aria-pressed:border-sky-600 aria-pressed:bg-sky-50 aria-pressed:text-sky-900 sm:flex-row sm:items-center sm:gap-3">
                  <RequestIcon className="shrink-0 text-sky-700" size={18} aria-hidden="true" />{label}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset className="mt-6 grid gap-3 text-sm">
            <legend className="mb-3 text-xs font-bold uppercase tracking-widest text-slate-600">Sample access</legend>
            <label className="flex cursor-pointer items-center gap-2.5">
              <input type="checkbox" className="size-4 accent-sky-700" checked={active} onChange={event => setActive(event.target.checked)} />Device key active
            </label>
            <label className="flex cursor-pointer items-center gap-2.5">
              <input type="checkbox" className="size-4 accent-sky-700" checked={permissions[index]}
                onChange={() => setPermissions(values => values.map((value, i) => i === index ? !value : value))} />{request.permission}
            </label>
          </fieldset>
        </div>
        <div id="decision" aria-live="polite" aria-atomic="true" className="flex flex-col justify-center p-5 sm:p-8 lg:px-10">
          <p className="text-xs font-semibold uppercase tracking-widest text-sky-800">{request.client} / {request.route}</p>
          <p className="mt-3 text-xl font-semibold leading-snug tracking-tight sm:text-2xl">{request.question}</p>
          <ol className="my-6 space-y-3 text-sm text-slate-700">
            <li className="flex items-center gap-3">
              {active ? <CheckCircle2 size={18} aria-hidden="true" className="text-emerald-700" /> : <Ban size={18} aria-hidden="true" className="text-rose-700" />}
              {active ? "Device key accepted" : "Device key revoked"}
            </li>
            <li className="flex items-center gap-3">
              {!active ? <CircleDashed size={18} aria-hidden="true" /> : allowed ? <CheckCircle2 size={18} aria-hidden="true" className="text-emerald-700" /> : <Ban size={18} aria-hidden="true" className="text-rose-700" />}
              {!active ? "Permission check skipped" : allowed ? request.permission : "Required permission missing"}
            </li>
          </ol>
          <div className={`rounded-xl border-l-4 p-4 ${!allowed ? "border-rose-600 bg-rose-50 text-rose-950" : review ? "border-amber-500 bg-amber-50 text-amber-950" : "border-emerald-600 bg-emerald-50 text-emerald-950"}`}>
            <strong className="flex items-center gap-2"><Icon size={19} aria-hidden="true" />{status}</strong>
            <p className="mt-1.5 text-sm leading-relaxed">{!active ? "The Portal rejects this device before it can reach a model, a tool or a workspace. Other devices keep their own keys." : allowed ? request.result : request.blocked}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
