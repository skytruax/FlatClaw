import type { Metadata } from "next";
import Link from "next/link";
import { ArrowDown, ArrowRight, ArrowUpRight, Boxes, Cpu, FolderOpen, Gauge, KeyRound, ListChecks, Network, ShieldCheck } from "lucide-react";
import { Screenshot } from "@/components/Screenshot";
import { Section } from "@/components/Section";
import { extension, nativeDesktop } from "@/lib/downloads";
import { GITHUB_URL, SCHEDULE_DEMO_URL, SITE_VERSION } from "@/lib/site";
import { PolicyDemo } from "./PolicyDemo";

const title = "FlatClaw Gateway for models and company tools";
const description = "Connect FlatCoworker and FlatCode to the Portal. Create device keys, authorize accounts, switch models in one chat and manage shared files and tools in FlatCrates.";
const docs = `${GITHUB_URL}/blob/${SITE_VERSION}`;
const image = { url: "/gateway/access.webp", width: 2208, height: 1920, alt: "Gateway access settings for a sample user with Amazon Ergo locked to Max reasoning." };

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/gateway/" },
  openGraph: { title, description, url: "/gateway/", type: "website", images: [image] },
  twitter: { card: "summary_large_image", title, description, images: [image] },
};

const controls = [
  { icon: KeyRound, label: "Device keys", body: "Issue a key for each installation. Name it, give it an expiry date and revoke it independently. A revoked key stops working on the next request." },
  { icon: Cpu, label: "Model selection", body: "Assign models to each person and choose a default. For supported models, set a starting reasoning level or lock it." },
  { icon: Network, label: "Company connections", body: "Set each MCP connection separately for each FlatCrate. Members use their own service accounts, not a shared team login." },
  { icon: FolderOpen, label: "Shared files", body: "Choose who belongs to each FlatCrate. Members can see files uploaded there, not another member’s personal files or chat sessions." },
  { icon: Gauge, label: "Weekly limits", body: "Set a token allowance per person across devices. The Portal counts uncached input and output tokens. A full budget stops new model requests until the Monday UTC reset." },
  { icon: ListChecks, label: "Review and audit", body: "Review a proposed change in the Portal’s Approvals inbox. A pending action hasn’t run. The Portal records the decision and checks access again before dispatch." },
];

const services = [
  ["Google Workspace", "Browser OAuth", "Read Gmail, inspect Drive files or propose a calendar event, email or spreadsheet edit. The administrator must enable the relevant Google APIs. Directory and form responses are read-only."],
  ["Atlassian Cloud", "Site and API token", "Search Jira issues and Confluence pages or propose a comment or update. Use your account email and a token for one Cloud site. Server, Data Center and tokens requiring a cloud ID are not supported."],
  ["Slack", "Hosted OAuth or user token", "A personal user token permits limited reads, including search. Hosted tools may also propose messages, reactions and list changes. Search can include private conversations visible to your account."],
  ["Fireflies", "Hosted OAuth or API key", "An API key permits limited reads of meetings, transcripts and summaries. Hosted tools may also propose sharing or title changes, subject to meeting permissions and plan."],
  ["Figma", "Browser OAuth or access token", "Inspect files, nodes and comments or propose comment and developer link changes. Variables need Enterprise and the right scopes. Live layer editing needs a separate Canvas pairing."],
  ["Figma Canvas", "Plugin pairing", "In My FlatCrates, pair the plugin with one open Figma document for this account and team. Inspect a selection or propose a frame or text change. This does not grant access to all your Figma files."],
];

const roadmap = [
  ["Policy previews", "Show who would gain or lose access before applying a change across a department."],
  ["Budget reports and alerts", "Show usage by team and project, notify owners before a limit is reached and compare demand across models."],
  ["Enterprise sign-in", "Connect to an identity provider such as Entra ID, Okta or Google Workspace and use group membership to manage access."],
  ["More business systems", "Extend the same review process to commerce and CRM actions, such as a Shopify refund or a Dynamics 365 record change."],
  ["Document search with citations", "Find relevant passages across permitted workspaces and link each answer back to the source document."],
  ["Approval reporting", "Show a weekly breakdown of requests handled automatically, sent for review or declined, with links to the corresponding records."],
];

const questions = [
  ["Do I need a team to start?", "No. With Gateway enabled and a starting model assigned, you can begin in Personal without connecting any services. For direct model access outside Gateway, use your own provider in either app."],
  ["What would an administrator set up first?", "Configure inference, provision an agent, enable Gateway access and assign at least one eligible model to the member. Add them to a FlatCrate and set the access level for each service. Use a separate key for each device."],
  ["Can two people use different models on Synthetic?", "Yes. Each person can have a different list and default. Importing a model does not grant access or verify a subscription. Synthetic receives the prompts, attachments and tool results included in requests to its models."],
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
            <p className="flex items-center gap-2 text-sm font-semibold text-sky-200"><Network size={19} aria-hidden="true" />Portal {SITE_VERSION} · Managed access preview</p>
            <h1 className="mt-5 text-5xl font-bold leading-[1.02] tracking-tight sm:text-6xl lg:text-7xl">FlatClaw <span className="text-sky-300">Gateway</span></h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-slate-100">Connect your accounts once in the Portal. Use them in FlatCoworker or FlatCode wherever your team allows. Administrators choose the models each person can use and the tools available in each FlatCrate.</p>
            <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-4 text-sm font-semibold">
              <a href="#setup" className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-3 text-sky-950 hover:bg-sky-100">Connect a device <ArrowDown size={16} aria-hidden="true" /></a>
              <a href="#simulator" className="inline-flex items-center gap-2 hover:underline">Try the policy simulator <ArrowRight size={16} aria-hidden="true" /></a>
            </div>
            <p className="mt-5 border-l-2 border-sky-400 pl-3 text-sm leading-relaxed text-sky-100">Use the {SITE_VERSION} Portal with <Link href="/flatcode/#download" className="underline">FlatCode {extension.version} for VS Code</Link> or <Link href="/flatcoworker/#download" className="underline">native FlatCoworker {nativeDesktop.version} from source</Link>. No separate Gateway installer is needed.</p>
          </div>
          <figure className="mx-auto w-full max-w-2xl">
            <Screenshot src={image.url} width={image.width} height={image.height} alt={image.alt} preload caption="Gateway access for one user" />
            <figcaption className="mt-4 text-sm text-sky-100">Sample Portal settings. Shared folders are file shares, not FlatCrates. Select any screenshot to enlarge it.</figcaption>
          </figure>
        </div>
      </div>
      <nav aria-label="Gateway sections" className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap gap-x-7 gap-y-3 px-5 py-5 text-sm font-semibold text-sky-800">
          <a href="#setup" className="hover:underline">Sign in</a>
          <a href="#portal" className="hover:underline">Admin controls</a>
          <a href="#flatcrates" className="hover:underline">FlatCrates</a>
          <a href="#services" className="hover:underline">Services</a>
          <a href="#simulator" className="hover:underline">Simulator</a>
          <a href="#data" className="hover:underline">Data flow</a>
          <a href="#roadmap" className="hover:underline">Roadmap</a>
          <a href="#questions" className="hover:underline">FAQ</a>
        </div>
      </nav>

      <Section id="setup" variant="soft" eyebrow="Member setup" title="Sign in on your own device"
        lede={<>Once your administrator enables Gateway and assigns a starting model, sign in to your organization’s HTTPS Portal. Open <strong>Your apps and teams</strong> at <code>/me/flatcrates</code>. Administrators can use <strong>My apps</strong>.</>}>
        <ol className="grid gap-7 md:grid-cols-3">
          {[
            ["Connect an account", "Under Personal connections, choose the service you need. Use browser sign-in when offered and check the requested permissions. Skip this step if you only need a model."],
            ["Create a device key", "In Device keys, check the starting model. Choose New key, name the installation, set an optional expiry and choose Create key. The full key is shown only once. Keep the dialog open until connected."],
            ["Connect your app", "Copy the Portal address without a page or API path. Use the dedicated device key field, never a chat. This key is not a Portal password or provider key. Create a different key for each app installation."],
          ].map(([step, body], i) => (
            <li key={step} className="border-t border-slate-300 pt-4">
              <h3 className="text-lg font-semibold"><span className="mr-2 font-mono text-sm text-sky-800">0{i + 1}</span>{step}</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">{body}</p>
            </li>
          ))}
        </ol>
        <div className="mt-7 grid gap-6 rounded-xl bg-white p-6 text-sm leading-relaxed text-slate-700 shadow-sm ring-1 ring-slate-200 md:grid-cols-2">
          <p><Link href="/flatcoworker/#workspace" className="block font-semibold text-sky-800 underline underline-offset-4">FlatCoworker</Link> Choose <strong>FlatClaw Gateway</strong>. Enter the Gateway address and Device token, then select <strong>Connect to Gateway</strong>.</p>
          <p><Link href="/flatcode/#flatclaw" className="block font-semibold text-sky-800 underline underline-offset-4">FlatCode for VS Code</Link> Choose <strong>Connect to FlatClaw</strong>. Enter the Server address and Device key, then select <strong>Connect</strong>.</p>
        </div>
        <p className="mt-6 max-w-3xl leading-relaxed text-slate-600">Start in Personal. Check your provider, then choose the FlatCrate you need. You can revoke a device key without affecting other devices. Disconnecting a service account affects both apps and every team that uses it.</p>
      </Section>

      <Section id="portal" eyebrow="Administrator setup" title="Assign models by provider"
        lede={<>Configure inference, provision the person’s OpenClaw agent and check Tool access. Under FlatClaw Gateway, select allowed models, star an available default, enable access and save. A catalog entry alone does not grant access. <a className="text-sky-800 underline underline-offset-4" href={`${docs}/portal/README.md#administrator-setup`}>Administrator guide</a></>}>
        <div className="grid items-start gap-10 md:grid-cols-2 lg:gap-16">
          <figure>
            <Screenshot src="/gateway/catalog.webp" width={1696} height={2098} caption="Gateway model catalog" alt="Portal model catalog and controls for assigning models to a user." />
            <figcaption className="mt-6 leading-relaxed text-slate-600"><strong className="mb-1 block text-xl text-slate-900">Choose a model for each role</strong>For example, assign a reviewer Amazon Ergo on Synthetic. Another member can have a different model from the same provider. The apps group assigned models by provider, without giving out the provider key.</figcaption>
          </figure>
          <figure>
            <Screenshot src="/gateway/assignment.webp" width={1024} height={1184} caption="Assign models" alt="Model assignment controls for a sample account, including the default model and reasoning settings." />
            <figcaption className="mt-6 leading-relaxed text-slate-600"><strong className="mb-1 block text-xl text-slate-900">Default or locked reasoning?</strong>On a supported model, a <strong>default</strong> sets the starting effort. For example, start at Medium and allow High for a detailed comparison. A <strong>locked</strong> level is fixed by the administrator. The app shows it but the member cannot change it.</figcaption>
          </figure>
        </div>
        <figure className="mt-12 grid items-center gap-8 border-t border-slate-200 pt-10 md:grid-cols-[1fr_0.75fr] lg:gap-16">
          <figcaption className="leading-relaxed text-slate-600">
            <h3 className="mb-2 text-xl font-bold text-slate-900">Check access before switching models</h3>
            <p>Use <strong>Check access</strong> to review saved permissions and remaining budget. This check does not send a prompt or confirm that the provider is online.</p>
            <p className="mt-4">Members can switch assigned models without starting another conversation or project. The next turn may send earlier messages, attachments and tool results to the new provider. Start a fresh chat if that context should not cross providers.</p>
          </figcaption>
          <Screenshot src="/gateway/check.webp" width={1024} height={1228} caption="Check access" alt="Portal access check for a sample device and model." />
        </figure>
      </Section>

      <Section id="flatcrates" variant="soft" eyebrow="FlatCrates" title="One team workspace, separate permissions for each service"
        lede="A FlatCrate brings together team files and tools connected through the Model Context Protocol (MCP). An administrator chooses the members and sets each MCP connection independently inside that FlatCrate.">
        <div className="grid items-center gap-9 lg:grid-cols-[1fr_1.3fr] lg:gap-14">
          <div className="space-y-5 leading-relaxed text-slate-600">
            <h3 className="text-xl font-bold text-slate-900">Example: Estimating</h3>
            <p><strong>Off:</strong> Keep Slack unavailable in this FlatCrate.</p>
            <p><strong>Read only:</strong> Let members look up a Jira issue but not post a comment.</p>
            <p><strong>Read and write:</strong> Allow supported changes in Google Workspace. Each member’s account permissions, tool restrictions and required approvals still apply. This setting cannot add write tools to a read-only connector.</p>
          </div>
          <figure className="overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
            <figcaption className="flex flex-wrap items-center justify-between gap-2 bg-slate-800 px-5 py-4 font-semibold text-white">Estimating <span className="text-sm font-normal text-sky-200">Sample team policy</span></figcaption>
            <dl className="divide-y divide-slate-200 px-5 text-sm">
              {[
                ["Google Workspace", "Read and write"], ["Atlassian Cloud", "Read only"],
                ["Slack", "Off"], ["Fireflies", "Read only"], ["Figma", "Read only"], ["Figma Canvas", "Off"],
              ].map(([service, mode]) => (
                <div key={service} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <dt className="font-medium">{service}</dt>
                  <dd className={`rounded px-2 py-1 text-xs font-semibold ${mode === "Off" ? "bg-slate-100 text-slate-600" : mode === "Read only" ? "bg-sky-100 text-sky-900" : "bg-amber-100 text-amber-900"}`}>{mode}</dd>
                </div>
              ))}
            </dl>
          </figure>
        </div>
        <div className="mt-10 grid gap-6 border-t border-slate-200 pt-8 md:grid-cols-2 lg:gap-16">
          <div>
            <h3 className="text-xl font-bold">What the team shares</h3>
            <p className="mt-2 leading-relaxed text-slate-600">Upload a file to a FlatCrate to share it with current and future members. The service settings above don’t change who can upload files. Opening a local folder does not upload it. Attaching a document to a model request is a separate step.</p>
          </div>
          <div>
            <h3 className="text-xl font-bold">What stays private</h3>
            <p className="mt-2 leading-relaxed text-slate-600">Teammates do not get your sessions or sign-in. Switching teams changes the available files and tools, not your assigned models. <strong>Personal</strong> does not inherit team tools. This separation does not isolate local project folders.</p>
          </div>
        </div>
      </Section>

      <Section id="services" eyebrow="Account connections" title="Six services, each with its own permissions"
        lede="Administrators enable services and register OAuth apps where needed. Members authorize their own accounts, not a team login. Availability depends on the connection type, provider plan, permissions and tools offered. No local MCP setup is required for these connections.">
        <dl className="divide-y divide-slate-200 border-y border-slate-200">
          {services.map(([name, auth, detail]) => (
            <div key={name} className="grid gap-2 py-5 sm:grid-cols-[1fr_2fr] sm:gap-8">
              <dt className="text-lg font-semibold">{name}<span className="mt-1 block text-sm font-medium text-sky-800">{auth}</span></dt>
              <dd className="leading-relaxed text-slate-600">{detail}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-7 grid gap-6 text-sm leading-relaxed text-slate-700 md:grid-cols-2">
          <p><strong>Review the account scope.</strong> A FlatCrate controls which operations are allowed, not which records the account can see. Restrict access at the provider too. Tool results can become model context.</p>
          <p><strong>Review each change.</strong> Supported writes for these six services need separate approval in the Portal. A local app prompt is not that approval. Permitted reads can run immediately. Other connectors, including mailbox and company MCP servers, can act directly.</p>
        </div>
        <a href={`${docs}/mcp/public/README.md#managed-service-capabilities`} className="mt-6 inline-flex items-center gap-1 text-sm font-semibold text-sky-800 underline underline-offset-4">Service capabilities and exceptions <ArrowUpRight size={16} aria-hidden="true" /></a>
      </Section>

      <Section id="simulator" variant="soft" eyebrow="Interactive example" title="Can I read an issue without changing it?"
        lede="Try reading a Jira issue and posting a comment with the same FlatCrate settings. Then disconnect the member’s account. This example runs in your browser without contacting a service or changing real permissions.">
        <PolicyDemo />
        <h3 className="mt-12 text-2xl font-bold tracking-tight">Controls in the Portal</h3>
        <div className="mt-6 grid gap-x-9 gap-y-8 md:grid-cols-2 lg:grid-cols-3">
          {controls.map(({ icon: Icon, label, body }) => (
            <article key={label} className="border-t border-slate-300 pt-5">
              <h4 className="flex items-center gap-3 text-lg font-semibold"><Icon className="shrink-0 text-sky-700" size={21} aria-hidden="true" />{label}</h4>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">{body}</p>
            </article>
          ))}
        </div>
      </Section>

      <Section id="data" variant="dark" eyebrow="Architecture" title="Where does the request go?"
        lede="The Portal checks the device key and the user’s current permissions. What happens next depends on whether the app needs an answer, a company tool or a file.">
        <div className="divide-y divide-white/20 border-y border-white/20">
          {[
            ["Model request", "Selected inference endpoint", "The Portal checks the app assignment, OpenClaw model policy, token allowance and capacity. It streams the answer from the approved provider without starting another agent session. If a private SGLang endpoint is unavailable, the request stops. It does not switch to a hosted provider."],
            ["Tool request", "Assigned company service", "The Portal checks the selected FlatCrate, service mode and member’s access. For supported changes to the six services above, it holds the proposal until approval and rechecks access before dispatch."],
            ["File request", "Personal or shared workspace", "The Portal checks workspace membership before listing or retrieving files. Uploads to a FlatCrate are visible to its members. Attaching a file in FlatCoworker adds its content to the model request."],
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
            <a key={file} className="inline-flex items-center gap-1 hover:underline" href={`${docs}/flatcode/${file}.md`}>{label}<ArrowUpRight size={16} aria-hidden="true" /></a>
          ))}
        </div>
      </Section>

      <Section id="roadmap" eyebrow="Roadmap / Not yet available" title="What we want to build next"
        lede="These proposals are not part of this release. Scope and dates are not set.">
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
