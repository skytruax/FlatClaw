import type { Metadata } from "next";
import Link from "next/link";
import { ArrowDown, ArrowRight, ArrowUpRight, Boxes, Cpu, FolderOpen, Gauge, KeyRound, ListChecks, Network, ShieldCheck } from "lucide-react";
import { Screenshot } from "@/components/Screenshot";
import { Section } from "@/components/Section";
import { GITHUB_URL, SCHEDULE_DEMO_URL } from "@/lib/site";
import { PolicyDemo } from "./PolicyDemo";

const title = "FlatClaw Gateway for models and company tools";
const description = "Explore managed access for FlatCoworker and FlatCode. Try sample requests, inspect Portal controls and see which Gateway features are still on the roadmap.";
const image = { url: "/gateway/access.webp", width: 2208, height: 1772, alt: "Portal access profile with two selected models, three shared folders, a weekly token limit and two device keys." };

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/gateway/" },
  openGraph: { title, description, url: "/gateway/", type: "website", images: [image] },
  twitter: { card: "summary_large_image", title, description, images: [image] },
};

const controls = [
  { icon: KeyRound, label: "Device keys", body: "Issue a key for each installation. Name it, give it an expiry date and revoke it independently. A revoked key stops working on the next request." },
  { icon: Cpu, label: "Model selection", body: "Choose a default and other models from the ones the person’s OpenClaw agent can use. Set context and output limits, image support and concurrent requests for each model." },
  { icon: Network, label: "Company connections", body: "Reuse assigned connections such as Google Workspace and Jira. Check the requested tool against the person’s access before calling the service." },
  { icon: FolderOpen, label: "Shared files", body: "Assign named workspaces such as Estimating. Members can see uploaded files. In FlatCoworker, the user selects which files to attach to a question." },
  { icon: Gauge, label: "Weekly limits", body: "Set a token allowance per person across devices. The Portal counts uncached input and output tokens. A full budget stops new model requests until the Monday UTC reset." },
  { icon: ListChecks, label: "Review and audit", body: "Route actions that a connector flags for review to the Portal inbox. The reviewer can approve or deny the action. The Portal records the decision and checks access again before dispatch." },
];

const roadmap = [
  ["Team policies", "Assign one set of models, workspaces and tools to a department. Preview who would gain or lose access before applying a change."],
  ["Budget reports and alerts", "Show usage by team and project, notify owners before a limit is reached and compare demand across models."],
  ["Enterprise sign-in", "Connect to an identity provider such as Entra ID, Okta or Google Workspace and use group membership to manage access."],
  ["More business systems", "Extend the same review process to commerce and CRM actions, such as a Shopify refund or a Dynamics 365 record change."],
  ["Document search with citations", "Find relevant passages across permitted workspaces and link each answer back to the source document."],
  ["Approval reporting", "Show a weekly breakdown of requests handled automatically, sent for review or declined, with links to the corresponding records."],
];

const questions = [
  ["Can I install the Gateway today?", "The managed API is part of a newer Portal in development. It is not a separate download or a feature you can enable in the public server. FlatCode and FlatCoworker can both connect to your own provider without it."],
  ["What would an administrator set up first?", "Provision an OpenClaw agent for the user. In Admin > Settings, configure inference and add or import models in the FlatClaw Gateway catalog. Under Models by user, choose a person and select Assign models. Star their default and save. In the Gateway overview, choose Manage to enable access, assign connections and folders, and issue a separate device key for each installation."],
  ["Can two people use different models on Synthetic?", "Yes. With Synthetic configured as the primary provider, import the models once and assign each person a separate list. Synthetic receives prompts, attachments and tool results included in requests to its models. The provider key stays on the server. Importing a model does not verify your subscription or give everyone access."],
  ["How does this work with OpenClaw?", "OpenClaw manages the agent’s models and tool permissions. FlatClaw Gateway is part of the Portal. It checks the device and can narrow those permissions, never expand them. A shared OpenClaw runtime does not isolate mutually untrusted users. Those workloads need per-user gateways."],
  ["What if someone loses a laptop?", "Revoke that installation’s key in the Portal. The next managed request is refused. This does not erase downloaded files or local session history, and it does not revoke another device’s key."],
  ["Does Gateway policy lock down the whole computer?", "No. The Portal enforces checks on requests that go through it. Local editor prompts and instructions guide the user. They do not replace operating system permissions or device management."],
];

export default function GatewayPage() {
  return (
    <>
      <div className="bg-[#102641] text-white" style={{ backgroundImage: "radial-gradient(ellipse at 75% 50%, #154875, transparent 60%)" }}>
        <div className="mx-auto grid max-w-6xl items-center gap-9 px-5 py-12 md:py-16 lg:grid-cols-[0.9fr_1.1fr] lg:gap-12">
          <div>
            <p className="flex items-center gap-2 text-sm font-semibold text-sky-200"><Network size={19} aria-hidden="true" />Managed access / Development preview</p>
            <h1 className="mt-5 text-5xl font-bold leading-[1.02] tracking-tight sm:text-6xl lg:text-7xl">FlatClaw <span className="text-sky-300">Gateway</span></h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-slate-100">Give each person the models, files and company tools they need in FlatCoworker and FlatCode. Keep provider keys and service credentials on the server.</p>
            <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-4 text-sm font-semibold">
              <a href="#simulator" className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-3 text-sky-950 hover:bg-sky-100">Try the policy simulator <ArrowDown size={16} aria-hidden="true" /></a>
              <a href="#roadmap" className="inline-flex items-center gap-2 hover:underline">See what’s planned <ArrowRight size={16} aria-hidden="true" /></a>
            </div>
            <p className="mt-5 border-l-2 border-sky-400 pl-3 text-sm leading-relaxed text-sky-100">The public server does not include this managed API. <Link href="/flatcoworker/#workspace" className="underline">Connect directly to a provider instead.</Link></p>
          </div>
          <figure className="mx-auto w-full max-w-2xl">
            <Screenshot src={image.url} width={image.width} height={image.height} alt={image.alt} preload caption="Gateway access for one user" />
            <figcaption className="mt-4 text-sm text-sky-100">Portal screenshot with a sample account. Select any screen to enlarge it.</figcaption>
          </figure>
        </div>
      </div>
      <nav aria-label="Gateway sections" className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap gap-x-7 gap-y-3 px-5 py-5 text-sm font-semibold text-sky-800">
          <a href="#portal" className="hover:underline">Admin controls</a>
          <a href="#simulator" className="hover:underline">Simulator</a>
          <a href="#data" className="hover:underline">Data flow</a>
          <a href="#roadmap" className="hover:underline">Roadmap</a>
          <a href="#questions" className="hover:underline">FAQ</a>
        </div>
      </nav>

      <Section id="portal" eyebrow="Inside the Portal / Development preview" title="Set up an estimating team"
        lede="These screens come from a running Portal with sample accounts. The administrator defines the catalog, selects the models and folders for each person, then issues a key for each device.">
        <div className="grid items-start gap-10 md:grid-cols-[1.4fr_1fr] lg:gap-16">
          <figure>
            <Screenshot src="/gateway/catalog.webp" width={1696} height={1914} caption="FlatClaw Gateway catalog" alt="The estimator is selected under Models by user. The catalog lists FlatClaw Gateway, Document review, Engineering and four shared folders." />
            <figcaption className="mt-6 leading-relaxed text-slate-600"><strong className="mb-1 block text-xl text-slate-900">Choose models for each person</strong>Under <strong>Models by user</strong>, select the estimator and choose <strong>Assign models</strong>. The estimator can use their primary model through FlatClaw Gateway and has Document review starred as the default. Engineering stays out of their app.</figcaption>
          </figure>
          <div className="grid gap-9 sm:grid-cols-2 md:grid-cols-1">
            <figure>
              <Screenshot src="/gateway/model.webp" width={1024} height={1056} caption="Edit a model" alt="Document review has a 65,536-token context, a 4,096-token output limit and image input turned off." />
              <figcaption className="mt-5 text-sm leading-relaxed text-slate-600"><strong className="block text-lg text-slate-900">Set model limits</strong>This private model takes text only and runs up to two requests at once.</figcaption>
            </figure>
            <figure>
              <Screenshot src="/gateway/device.webp" width={1024} height={664} caption="Issue a device key" alt="New device key form with a name for the workshop laptop and an optional expiration date." />
              <figcaption className="mt-5 text-sm leading-relaxed text-slate-600"><strong className="block text-lg text-slate-900">Name each installation</strong>If a laptop goes missing, revoke its key. The office desktop can keep working.</figcaption>
            </figure>
          </div>
        </div>
        <div className="mt-12 grid gap-10 border-t border-slate-200 pt-10 md:grid-cols-2 lg:gap-16">
          <figure>
            <figcaption className="mb-6 leading-relaxed text-slate-600">
              <h3 className="mb-2 text-xl font-bold text-slate-900">Check a private model</h3>
              Choose <strong>Check access</strong> to see why a device can use Document review. The Portal checks saved permissions and the remaining budget without sending a prompt or testing the endpoint.
            </figcaption>
            <Screenshot src="/gateway/check.webp" width={1024} height={1228} caption="Check access" alt="The office desktop is eligible for private Document review with 317,600 tokens remaining this week." />
          </figure>
          <figure>
            <figcaption className="mb-6 leading-relaxed text-slate-600">
              <h3 className="mb-2 text-xl font-bold text-slate-900">Assign a hosted model instead</h3>
              With Synthetic as the primary provider, import models once. For fixed access, uncheck <strong>FlatClaw Gateway</strong> and select only Amazon Ergo for one user and Kimi K3.1 Pro for another. Synthetic receives the content each user sends to its models.
            </figcaption>
            <Screenshot src="/gateway/assignment.webp" width={1024} height={1052} caption="Assign models" alt="Only Amazon Ergo on Synthetic is selected and starred as the default for this sample account." />
          </figure>
        </div>
      </Section>

      <Section id="simulator" variant="soft" eyebrow="Interactive example" title="What happens when someone asks to send an email?"
        lede="Try a request and change the access settings. Choose Compare two bids to test a private model outage or a weekly limit. This example runs in your browser. It never sends a message, contacts a service or changes real permissions.">
        <PolicyDemo />
        <h3 className="mt-12 text-2xl font-bold tracking-tight">What administrators can control in the preview</h3>
        <div className="mt-6 grid gap-x-9 gap-y-8 md:grid-cols-2 lg:grid-cols-3">
          {controls.map(({ icon: Icon, label, body }) => (
            <article key={label} className="border-t border-slate-300 pt-5">
              <h4 className="flex items-center gap-3 text-lg font-semibold"><Icon className="shrink-0 text-sky-700" size={21} aria-hidden="true" />{label}</h4>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">{body}</p>
            </article>
          ))}
        </div>
      </Section>

      <Section id="data" variant="dark" eyebrow="Architecture / Development preview" title="Where does the request go?"
        lede="The Portal checks the device key and the user’s current permissions. What happens next depends on whether the app needs an answer, a company tool or a file.">
        <div className="divide-y divide-white/20 border-y border-white/20">
          {[
            ["Model request", "Selected inference endpoint", "The Portal checks the app assignment, OpenClaw model policy, token allowance and capacity. It streams the answer from the approved provider without starting another agent session. If a private SGLang endpoint is unavailable, the request stops. It does not switch to a hosted provider."],
            ["Tool request", "Assigned company service", "The Model Context Protocol (MCP) connects the app to tools. A permitted read can return a Jira issue. A connector that requires approval can hold a proposed action for a person to review."],
            ["File request", "Personal or shared workspace", "The Portal checks workspace membership before listing or retrieving files. Uploads are visible to workspace members. Attaching a file in FlatCoworker adds its content to the model request."],
          ].map(([route, target, body]) => (
            <div key={route} className="grid gap-3 py-6 lg:grid-cols-[1fr_1.2fr] lg:gap-10">
              <h3 className="flex flex-wrap items-center gap-2 self-start font-semibold"><span className="text-sky-200">{route}</span><ArrowRight size={16} aria-hidden="true" />{target}</h3>
              <p className="text-sm leading-relaxed text-slate-200">{body}</p>
            </div>
          ))}
        </div>
        <div className="mt-8 grid gap-6 md:grid-cols-2 md:gap-12">
          <div>
            <h3 className="flex items-center gap-2 font-semibold"><ShieldCheck size={19} aria-hidden="true" />What the Portal records</h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-200">Model usage records contain counts and identifiers, not prompt and answer text. Workspace uploads, audit records and encrypted approval requests are stored separately. FlatCode also keeps local session history.</p>
          </div>
          <div>
            <h3 className="flex items-center gap-2 font-semibold"><Boxes size={19} aria-hidden="true" />What can leave your environment</h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-200">A hosted model receives the request content. Connected services receive the inputs needed for their tools. For sensitive work, choose an internal model endpoint and review each external connection.</p>
          </div>
        </div>
        <div className="mt-7 flex flex-wrap gap-5 text-sm font-semibold text-sky-200">
          {[["ARCHITECTURE", "Architecture notes"], ["CONTRACT", "API contract"]].map(([file, label]) => (
            <a key={file} className="inline-flex items-center gap-1 hover:underline" href={`${GITHUB_URL}/blob/main/flatcode/${file}.md`}>{label}<ArrowUpRight size={16} aria-hidden="true" /></a>
          ))}
        </div>
      </Section>

      <Section id="roadmap" eyebrow="Roadmap / Not yet available" title="What we want to build next"
        lede="These are proposed features, separate from the development preview. Scope and release dates are not set.">
        <ol className="grid gap-x-12 md:grid-cols-2">
          {roadmap.map(([label, body], i) => (
            <li key={label} className="flex gap-5 border-t border-slate-200 py-6">
              <span className="pt-1 font-mono text-sm font-semibold text-sky-700" aria-hidden="true">0{i + 1}</span>
              <div><h3 className="text-lg font-semibold">{label}</h3><p className="mt-1.5 text-sm leading-relaxed text-slate-600">{body}</p></div>
            </li>
          ))}
        </ol>
      </Section>

      <Section id="questions" variant="soft" eyebrow="Setup and limits" title="Questions from teams and administrators">
        <div className="divide-y divide-slate-300 border-y border-slate-300">
          {questions.map(([question, answer]) => (
            <details key={question}>
              <summary className="cursor-pointer py-5 font-semibold hover:text-sky-800">{question}</summary>
              <p className="max-w-3xl pb-5 leading-relaxed text-slate-600">{answer}</p>
            </details>
          ))}
        </div>
        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4 text-sm font-semibold text-sky-800">
          <a href={SCHEDULE_DEMO_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-lg bg-sky-800 px-5 py-3 text-white hover:bg-sky-900">Schedule a Gateway walkthrough <ArrowRight size={17} aria-hidden="true" /></a>
          <Link href="/flatcoworker/#workspace" className="hover:underline">Tour FlatCoworker</Link>
          <Link href="/flatcode/#download" className="hover:underline">Download FlatCode for VS Code</Link>
        </div>
      </Section>
    </>
  );
}
