"use client";

import { useState } from "react";
import { Ban, CheckCircle2, CircleDashed, Clock3, FileSpreadsheet, FolderLock, ListChecks, MessageSquare, RotateCcw } from "lucide-react";

const requests = [
  {
    icon: FileSpreadsheet, label: "Compare two bids", client: "FlatCoworker", route: "Model",
    question: "Which costs are missing from Bid A?",
    permission: "Document review assigned", enabled: true,
    blocked: "This model is not assigned. The Portal stops the request before it reaches inference.",
    result: "The private Document review model receives the question and the two attached bid sheets. Other workspace files stay out of the request.",
  },
  {
    icon: ListChecks, label: "Read a Jira issue", client: "FlatCode", route: "MCP tool",
    question: "What are the acceptance criteria for the sample issue?",
    permission: "Jira reads allowed", enabled: true, tool: "jira_get_issue",
    blocked: "Jira is off for this member in Estimating. No request goes to Jira.",
    result: "The member’s Jira connection can look up the issue. The extension gets the result, not the Jira token.",
  },
  {
    icon: MessageSquare, label: "Post a Jira comment", client: "FlatCode", route: "MCP tool",
    question: "Add a comment asking for the missing rental price.",
    permission: "Jira writes allowed", enabled: true, tool: "jira_add_comment", write: true,
    blocked: "This member needs Read and write for Atlassian Cloud in Estimating. Read only permits a lookup, not a change.",
    result: "The comment can post with the member’s account without a Portal review. To hold comments but allow lookups, select only Post a Jira comment under Team tool reviews.",
  },
  {
    icon: FolderLock, label: "Open Contracts", client: "FlatCoworker", route: "Workspace",
    question: "Show the files in the Contracts FlatCrate.",
    permission: "Contracts membership", enabled: false,
    blocked: "Membership in Estimating does not include Contracts. The Portal returns no file names or contents.",
    result: "Membership allows browsing. In chat, a listing shares file names with the model. By default the app asks separately before reading a file.",
  },
];

const modelChecks = [
  { label: "OpenClaw agent allows this model", blocked: "The app assignment cannot override an OpenClaw restriction. No model receives the bid sheets." },
  { label: "Private model available", blocked: "The private endpoint is unavailable. The Gateway does not switch to a hosted model or forward the bid sheets elsewhere." },
  { label: "Weekly tokens remaining", blocked: "This person has reached the weekly limit across their devices. Model requests can resume after the Monday UTC reset." },
];

export function PolicyDemo() {
  const [index, setIndex] = useState(2);
  const [active, setActive] = useState(true);
  const [jira, setJira] = useState("Read only");
  const [connected, setConnected] = useState(true);
  const [reviews, setReviews] = useState<Record<string, boolean>>({});
  const [permissions, setPermissions] = useState(() => requests.map(request => request.enabled));
  const [checks, setChecks] = useState(() => modelChecks.map(() => true));
  const request = requests[index];
  const isModel = request.route === "Model";
  const isJira = request.route === "MCP tool";
  const permitted = active && (isJira ? jira === "Read and write" || (jira === "Read only" && !request.write) : permissions[index]);
  const failedCheck = isModel ? checks.indexOf(false) : -1;
  const allowed = permitted && (!isJira || connected) && failedCheck === -1;
  const review = allowed && request.tool && reviews[request.tool];
  const status = !allowed ? "Blocked" : review ? "Awaiting approval" : "Allowed";
  const Icon = !allowed ? Ban : review ? Clock3 : CheckCircle2;

  return (
    <div className="overflow-hidden rounded-2xl bg-white shadow-lg ring-1 ring-slate-200">
      <div className="flex items-center justify-between gap-4 bg-slate-800 px-5 py-4 text-sm text-white sm:px-7">
        <strong>Policy simulator</strong>
        <button type="button" className="inline-flex cursor-pointer items-center gap-2 rounded text-sky-200 hover:text-white" onClick={() => {
          setIndex(2);
          setActive(true);
          setJira("Read only");
          setConnected(true);
          setReviews({});
          setPermissions(requests.map(item => item.enabled));
          setChecks(modelChecks.map(() => true));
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
            {isJira ? <label className="grid gap-2">
              Member’s Atlassian access in Estimating
              <select className="rounded-lg border border-slate-300 bg-white p-2" value={jira} onChange={event => setJira(event.target.value)}>
                <option>Off</option>
                <option>Read only</option>
                <option>Read and write</option>
              </select>
            </label> : <label className="flex cursor-pointer items-center gap-2.5">
              <input type="checkbox" className="size-4 accent-sky-700" checked={permissions[index]}
                onChange={() => setPermissions(values => values.map((value, i) => i === index ? !value : value))} />{request.permission}
            </label>}
            {isJira && <label className="flex cursor-pointer items-center gap-2.5">
              <input type="checkbox" className="size-4 shrink-0 accent-sky-700" checked={connected} onChange={event => setConnected(event.target.checked)} />Member’s Atlassian account connected
            </label>}
            {isModel && modelChecks.map(({ label }, i) => (
              <label key={label} className="flex cursor-pointer items-center gap-2.5">
                <input type="checkbox" className="size-4 shrink-0 accent-sky-700" checked={checks[i]}
                  onChange={() => setChecks(values => values.map((value, j) => j === i ? !value : value))} />{label}
              </label>
            ))}
          </fieldset>
          {isJira && <fieldset className="mt-6 grid gap-3 border-t border-slate-200 pt-3 text-sm">
            <legend className="pr-3 text-xs font-bold uppercase tracking-widest text-slate-600">Team tool reviews</legend>
            {requests.map(({ tool, label }) => tool && (
              <label key={tool} className="flex cursor-pointer items-center gap-2.5">
                <input type="checkbox" className="size-4 shrink-0 accent-sky-700" checked={!!reviews[tool]}
                  onChange={() => setReviews(values => ({ ...values, [tool]: !values[tool] }))} />{label}
              </label>
            ))}
            <p className="text-xs text-slate-600">Off by default. A check requires approval for this operation across the team. It doesn’t give access.</p>
          </fieldset>}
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
              {!active ? <CircleDashed size={18} aria-hidden="true" /> : permitted ? <CheckCircle2 size={18} aria-hidden="true" className="text-emerald-700" /> : <Ban size={18} aria-hidden="true" className="text-rose-700" />}
              {!active ? "Permission check skipped" : permitted ? request.permission : "Required permission missing"}
            </li>
            {isJira && permitted && <li className="flex items-center gap-3">
              {connected ? <CheckCircle2 size={18} aria-hidden="true" className="text-emerald-700" /> : <Ban size={18} aria-hidden="true" className="text-rose-700" />}
              {connected ? "Member’s account available" : "Member’s account disconnected"}
            </li>}
            {isModel && permitted && <li className="flex items-center gap-3">
              {allowed ? <CheckCircle2 size={18} aria-hidden="true" className="shrink-0 text-emerald-700" /> : <Ban size={18} aria-hidden="true" className="shrink-0 text-rose-700" />}
              {allowed ? "Agent policy, private model and budget checked" : `Failed check: ${modelChecks[failedCheck].label}`}
            </li>}
          </ol>
          <div className={`rounded-xl border-l-4 p-4 ${!allowed ? "border-rose-600 bg-rose-50 text-rose-950" : review ? "border-amber-500 bg-amber-50 text-amber-950" : "border-emerald-600 bg-emerald-50 text-emerald-950"}`}>
            <strong className="flex items-center gap-2"><Icon size={19} aria-hidden="true" />{status}</strong>
            <p className="mt-1.5 text-sm leading-relaxed">{!active ? "The Portal rejects this device before it can reach a model, a tool or a workspace. Other devices keep their own keys." : !permitted ? request.blocked : isJira && !connected ? "A member grant alone is not enough. Connect your own Atlassian account under Your connections in the Portal." : review ? "The team requires review for this tool. The request waits in Approvals. Nothing has gone to Jira yet." : failedCheck >= 0 ? modelChecks[failedCheck].blocked : request.result}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
