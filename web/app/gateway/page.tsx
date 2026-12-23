import type { Metadata } from "next";
import Link from "next/link";
import { ArrowDown, ArrowRight, ArrowUpRight, Boxes, Cpu, FolderOpen, Gauge, KeyRound, ListChecks, Network, ShieldCheck } from "lucide-react";
import { Screenshot } from "@/components/Screenshot";
import { Section } from "@/components/Section";
import { extension, nativeDesktop } from "@/lib/downloads";
import { GITHUB_URL, SCHEDULE_DEMO_URL, SITE_VERSION } from "@/lib/site";
import { PolicyDemo } from "./PolicyDemo";

const title = "FlatClaw Gateway for models and company tools";
const description = "Explore 121 public Marketplace connectors. Grant read or write access per member and choose exactly which team tools wait for human review.";
const docs = `${GITHUB_URL}/blob/${SITE_VERSION}`;
const image = { url: "/gateway/access.webp", width: 2208, height: 1748, alt: "Gateway settings for a sample user with Amazon Ergo as the starting model." };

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
  { icon: Network, label: "Team connections", body: "Set each member’s access to public integrations and private tools separately. Members connect their own accounts, not a shared team login." },
  { icon: FolderOpen, label: "Shared files", body: "Give a member read-only access or let them upload files too. Their service permissions don’t change their file access." },
  { icon: Gauge, label: "Weekly limits", body: "Set one token allowance per member across Gateway apps and browser chat. The Portal counts uncached input and output tokens. A full budget stops new model requests until the Monday UTC reset." },
  { icon: ListChecks, label: "Review and audit", body: "Select individual tools for review in a FlatCrate. The Portal records the decision and checks access again before sending an approved request." },
];

const managedConnectors = [
  ["Google Workspace", "Web OAuth · Off by default", "Configure Google APIs, consent and offline access. Once the administrator enables the service, each member connects their own Google account. Read a document or edit a spreadsheet."],
  ["Atlassian Cloud", "Browser OAuth or existing API token", "Choose one site with both Jira and Confluence during sign-in. Existing unscoped API tokens also work. Search issues and pages, create an issue or add a comment."],
  ["Slack", "Hosted OAuth or user token", "A personal user token permits limited reads, including search. Hosted tools can also post messages, add reactions and edit lists. Search can include private conversations visible to your account."],
  ["Fireflies", "Hosted OAuth or API key", "An API key permits limited reads of meetings, transcripts and summaries. Hosted tools can also change sharing or titles, subject to meeting permissions and plan."],
  ["Figma", "Browser OAuth or access token", "Inspect files, nodes and comments or change comments and developer links. Variables need Enterprise and the right scopes."],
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
  ["Do I need a team to start?", "No. With Gateway enabled and a starting model assigned, choose Personal in browser chat or VS Code, or Chat in FlatCoworker. You don’t need to connect an external service. Direct provider access in the installed apps is separate from Gateway."],
  ["What would an administrator set up first?", "Configure inference, provision an agent, enable Gateway access and assign at least one eligible model to the member. In a FlatCrate, select the member and set access to shared files and each service. Use a separate key for each device."],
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
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-slate-100">Use your assigned models in the browser, FlatCoworker or FlatCode. Choose from 121 public Marketplace connectors. In each team workspace, called a FlatCrate, admins grant access by member and choose which tools need review.</p>
            <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-4 text-sm font-semibold">
              <a href="#browser" className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-3 text-sky-950 hover:bg-sky-100">Browser chat <ArrowDown size={16} aria-hidden="true" /></a>
              <a href="#setup" className="inline-flex items-center gap-2 hover:underline">Connect a device <ArrowDown size={16} aria-hidden="true" /></a>
              <a href="#services" className="inline-flex items-center gap-2 hover:underline">Explore the Marketplace <ArrowDown size={16} aria-hidden="true" /></a>
            </div>
            <p className="mt-5 border-l-2 border-sky-400 pl-3 text-sm leading-relaxed text-sky-100">Use Portal {SITE_VERSION} with <Link href="/flatcode/#download" className="underline">FlatCode for VS Code ({extension.version} on Linux x64)</Link> or <Link href="/flatcoworker/#download" className="underline">native FlatCoworker {nativeDesktop.version} from source</Link>. No separate Gateway installer is needed.</p>
          </div>
          <figure className="mx-auto w-full max-w-2xl">
            <Screenshot src={image.url} width={image.width} height={image.height} alt={image.alt} preload caption="Gateway access for one user" />
            <figcaption className="mt-4 text-sm text-sky-100">Sample model settings. Manage shared files and services under FlatCrates. Select any screenshot to enlarge it.</figcaption>
          </figure>
        </div>
      </div>
      <nav aria-label="Gateway sections" className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap gap-x-7 gap-y-3 px-5 py-5 text-sm font-semibold text-sky-800">
          <a href="#browser" className="hover:underline">Browser chat</a>
          <a href="#setup" className="hover:underline">Device sign-in</a>
          <a href="#portal" className="hover:underline">Admin controls</a>
          <a href="#flatcrates" className="hover:underline">FlatCrates</a>
          <a href="#services" className="hover:underline">Marketplace</a>
          <a href="#simulator" className="hover:underline">Simulator</a>
          <a href="#data" className="hover:underline">Data flow</a>
          <a href="#roadmap" className="hover:underline">Roadmap</a>
          <a href="#questions" className="hover:underline">FAQ</a>
        </div>
      </nav>

      <Section id="browser" eyebrow="Member setup · No download" title="Start in your browser"
        lede={<>With Gateway access, an active agent and an assigned model, sign in to your organization’s Portal and open <strong>Chat</strong>. Choose <strong>Personal</strong> or a team FlatCrate. The Portal uses your sign-in, not a device key.</>}>
        <div className="grid gap-7 text-sm leading-relaxed text-slate-600 md:grid-cols-3">
          <div>
            <h3 className="mb-2 text-lg font-semibold text-slate-900">Where files live</h3>
            <p><strong>Local files</strong> stay in this browser’s storage, separate from your server workspace and shared files. Browser chat clears when you reload or leave. Local files can persist, so download important work before clearing browser data.</p>
          </div>
          <div>
            <h3 className="mb-2 text-lg font-semibold text-slate-900">What the model can see</h3>
            <p>Attachments and tool results can reach the model. Uploading to a FlatCrate shares the file with the team. File tools ask first. To inspect lookups and direct requests in this tab, uncheck <strong>Tools &amp; services → Auto-approve lookups and direct service requests</strong>. This does not change team permissions.</p>
          </div>
          <div>
            <h3 className="mb-2 text-lg font-semibold text-slate-900">What runs after you leave</h3>
            <p>Manage the same <strong>Scheduled tasks</strong> in the Portal or FlatCoworker. Jobs use your OpenClaw agent’s permissions, not the selected FlatCrate or local approvals. They cannot use browser-only or desktop-only files. Check run history for results, not just a queued status.</p>
          </div>
        </div>
        <div className="mt-7 grid gap-5 rounded-xl bg-sky-50 p-5 text-sm leading-relaxed text-sky-950 md:grid-cols-2">
          <p><strong className="mb-1 block text-base">Search the web or fetch a public page</strong>In browser chat and FlatCoworker, ask a model with tools to find a product manual or read a URL. Search sends queries to Exa by default. Page requests go to the site. Use public information only and check the sources.</p>
          <p><strong className="mb-1 block text-base">Choose your built-in tools</strong>Count text, summarize numbers, run isolated Python calculations or create a PDF to save locally. Admins can disable each tool, including search and page reading, under <strong>Settings → Built-in tools</strong>. Uncheck <strong>Use tools</strong> for browser chat without tools.</p>
        </div>
      </Section>

      <Section id="setup" variant="soft" eyebrow="FlatCoworker and FlatCode for VS Code" title="Sign in on your own device"
        lede={<>Once your administrator enables Gateway and assigns a starting model, sign in to your organization’s HTTPS Portal. Open <strong>Your apps and teams</strong> at <code>/me/flatcrates</code>. Administrators can use <strong>My apps</strong>.</>}>
        <ol className="grid gap-7 md:grid-cols-3">
          {[
            ["Connect an account", "Choose a workspace under Browse integrations. Follow the service’s setup card under Your connections. Check the requested permissions. Skip this step if you only need a model."],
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
        <p className="mt-6 max-w-3xl leading-relaxed text-slate-600">Check your provider and select the project you need. You can revoke one device key without affecting other devices. Disconnecting a service account affects all Gateway clients and every team that uses it.</p>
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
            <p className="mt-4">Members can switch models in the same conversation. The next turn may send earlier messages to the new provider. Installed apps can include attachments and tool results too. Start a fresh chat if that context should not cross providers.</p>
          </figcaption>
          <Screenshot src="/gateway/check.webp" width={1024} height={1228} caption="Check access" alt="Portal access check for a sample device and model." />
        </figure>
      </Section>

      <Section id="flatcrates" variant="soft" eyebrow="Admin → FlatCrates" title="Set read and write access per member"
        lede={<>Edit a FlatCrate and select a member. Set <strong>Shared files</strong> separately from each service under <strong>Public catalog</strong> and <strong>Private tools</strong>. New members start with read-only files and no assigned team services.</>}>
        <div className="grid items-center gap-9 lg:grid-cols-[1fr_1.3fr] lg:gap-14">
          <div className="space-y-5 leading-relaxed text-slate-600">
            <h3 className="text-xl font-bold text-slate-900">Example: Estimating</h3>
            <p><strong>Read only:</strong> The editor can download the team’s estimates and look up a Jira issue. They can’t upload a new estimate or post a comment.</p>
            <p><strong>Read and write:</strong> The office member can upload a revised estimate and post a Jira comment. With the right account permissions, a comment can post immediately unless a review rule applies.</p>
            <p><strong>Off:</strong> This removes the admin’s grant for that member. To limit the team to assigned services, also turn off <strong>Allow members to add public integrations to this team</strong>.</p>
            <h3 id="reviews" className="scroll-mt-24 pt-3 text-xl font-bold text-slate-900">Team tool reviews</h3>
            <p><strong>Off by default.</strong> Under <strong>Edit FlatCrate → Team tool reviews</strong>, find an assigned service, check the exact operations that should wait for a person, then save. For example, require review for posting comments but leave issue lookups unchecked.</p>
            <p>Reviews can cover reads or writes, public or private. They apply to everyone in that team and never grant access. Linked Jira tool names share one rule. Saving a team edit expires its pending Gateway requests.</p>
          </div>
          <Screenshot src="/gateway/flatcrates.webp" width={2208} height={2134} caption="Edit a member’s grants and choose team reviews" alt="Two members have different file and Atlassian grants. Posting a Jira comment requires team review, while looking up an issue does not." />
        </div>
        <p className="mt-8 rounded-xl bg-sky-50 p-5 text-sm leading-relaxed text-sky-950"><strong>Upgrading to {SITE_VERSION}?</strong> Existing write grants can take effect immediately. Before reopening access, check each team’s sensitive tools and decide whether to allow web search and page reading. <a className="font-semibold text-sky-800 underline underline-offset-4" href={`${docs}/portal/README.md#upgrade-and-migration`}>Read the migration guide</a>.</p>
        <div className="mt-10 grid gap-6 border-t border-slate-200 pt-8 md:grid-cols-2 lg:gap-16">
          <div>
            <h3 className="text-xl font-bold">Public integrations</h3>
            <p className="mt-2 leading-relaxed text-slate-600">Admins can set read-only defaults for current and future personal workspaces under <strong>Integrations for everyone</strong>. Team self-service also gives members reads only. Only an admin can grant a member write access in a team.</p>
          </div>
          <div>
            <h3 className="text-xl font-bold">Private tools</h3>
            <p className="mt-2 leading-relaxed text-slate-600">Only admins can assign private tools. They never appear in the public Marketplace or its defaults. Check each tool’s policy before assigning it. Some private tools can act immediately without a Portal review.</p>
          </div>
        </div>
        <p className="mt-6 text-sm leading-relaxed text-slate-600">Current and future team members can read uploaded files, not each other’s chats or sign-ins. Linking a local project in FlatCoworker does not sync that folder. <a className="font-semibold text-sky-800 underline underline-offset-4" href="#simulator">Try the permission simulator</a>.</p>
      </Section>

      <Section id="services" eyebrow={`FlatClaw ${SITE_VERSION} · Public Marketplace`} title="121 bundled integrations"
        lede={<>In the Portal, open <strong>Your apps and teams → Browse integrations</strong>. Choose a workspace and search by service or task. Compare <strong>Read tools</strong> and <strong>Actions</strong> before adding as many integrations as you need. Listing a tool does not grant access.</>}>
        <dl className="divide-y divide-slate-200 border-y border-slate-200 leading-relaxed text-slate-600">
          <div className="grid gap-3 py-6 md:grid-cols-[1fr_2fr] md:gap-8">
            <dt className="text-xl font-semibold text-slate-900">38 pinned upstream kits</dt>
            <dd>
              <p className="mb-2 font-semibold text-sky-800">14 of these connections support changes with a team write grant.</p>
              <p>Update a Notion page, complete a Todoist task, comment in GitLab or edit a DeepL glossary. Some integrations combine an open-source reader with actions from the provider’s API.</p>
              <details className="mt-2">
                <summary className="cursor-pointer font-semibold text-sky-800 hover:underline">All 38 connections by access level</summary>
                <p className="mt-2"><strong>Reads and changes:</strong> DeepL, GitLab, Hetzner Cloud, Klaviyo, Notion, Pinecone, Pipedrive, Rollbar, Runpod, SendGrid, Supabase, Todoist, Xero and YNAB.</p>
                <p className="mt-2"><strong>Reads without sign-in:</strong> Ant Design, Context7, DuckDuckGo, Hacker News, Open-Meteo, Semantic Scholar, shadcn/ui, Tailwind CSS, Time MCP, VoltAgent Examples, Weather MCP and Yahoo Finance.</p>
                <p className="mt-2"><strong>Reads with your account:</strong> Axiom, Brave Search, Exa, Firecrawl, Linkup, Microsoft Clarity, NASA Open Data, OpenAlex, Perplexity, Search1API, Serper and Tavily.</p>
                <p className="mt-2">All require workspace access. Searches can consume provider credits. Check each provider’s terms before commercial use.</p>
              </details>
            </dd>
          </div>
          <div className="grid gap-3 py-6 md:grid-cols-[1fr_2fr] md:gap-8">
            <dt className="text-xl font-semibold text-slate-900">78 vendor adapters</dt>
            <dd>
              <p>Read GitHub issues and post a comment, turn a Trello card into a checklist or draft a WordPress.com post. All except Google Places offer actions with a team write grant and the right credentials.</p>
              <details className="mt-2">
                <summary className="cursor-pointer font-semibold text-sky-800 hover:underline">All 78 adapters by workflow</summary>
                <p className="mt-2"><strong>Reporting and service delivery:</strong> Microsoft Power BI, Azure DevOps and Atlassian Statuspage.</p>
                <p className="mt-2"><strong>Resource planning:</strong> Basecamp, Everhour, Float and Harvest.</p>
                <p className="mt-2"><strong>Customer relationships:</strong> Attio, Capsule CRM, Close and Copper CRM.</p>
                <p className="mt-2"><strong>Incidents and releases:</strong> Bugsnag, incident.io and LaunchDarkly.</p>
                <p className="mt-2"><strong>Publishing:</strong> beehiiv, Buttondown, DEV Community and Hashnode.</p>
                <p className="mt-2"><strong>Microsoft:</strong> Microsoft 365, Microsoft Teams and Microsoft Entra ID have separate grants. A member can update an Excel table and post to Teams without permission to edit directory records.</p>
                <p className="mt-2"><strong>Documents, design and meetings:</strong> Airtable, Box, Cal.com, Calendly, Canva, Coda, Dropbox, Lucidchart, Miro, Smartsheet, SurveyMonkey and Zoom.</p>
                <p className="mt-2"><strong>Projects and time:</strong> Asana, ClickUp, Clockify, Linear, MeisterTask, monday.com, Shortcut, TickTick, Toggl Track, Trello and Wrike.</p>
                <p className="mt-2"><strong>Sales, support and marketing:</strong> Brevo, Front, Help Scout, HubSpot, Intercom, Kit, MailerLite, Resend, Square, Stripe, Typeform and Webflow.</p>
                <p className="mt-2"><strong>Development and operations:</strong> Better Stack, Bitbucket Cloud, Buildkite, CircleCI, Cloudflare, DigitalOcean, Fly.io, GitHub, Netlify, PagerDuty, Render, Sentry and Vercel.</p>
                <p className="mt-2"><strong>Communication, media and places:</strong> Discord, Google Places, Mastodon.social, Pinterest, Spotify, Webex, WordPress.com, X and YouTube.</p>
              </details>
            </dd>
          </div>
          <div className="grid gap-3 py-6 md:grid-cols-[1fr_2fr] md:gap-8">
            <dt className="text-xl font-semibold text-slate-900">5 managed connectors</dt>
            <dd>
              <p>Google Workspace, Atlassian Cloud, Slack, Fireflies and Figma support reads and changes. Available tools depend on how you connect, your provider permissions and your plan.</p>
              <details className="mt-2">
                <summary className="cursor-pointer font-semibold text-sky-800 hover:underline">Connection options for each service</summary>
                <dl className="mt-2 divide-y divide-slate-200 text-sm">
                  {managedConnectors.map(([name, auth, detail]) => (
                    <div key={name} className="grid gap-2 py-4 sm:grid-cols-[1fr_2fr] sm:gap-6">
                      <dt className="font-semibold text-slate-900">{name}<span className="mt-1 block font-medium text-sky-800">{auth}</span></dt>
                      <dd>{detail}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            </dd>
          </div>
        </dl>
        <h3 id="service-setup" className="mt-10 scroll-mt-24 text-2xl font-bold tracking-tight">Service setup and approvals</h3>
        <div className="mt-5 grid gap-6 text-sm leading-relaxed text-slate-700 md:grid-cols-3">
          <p><strong className="mb-1 block text-base">1. Enable the service</strong>In <strong>Admin → Settings → Service connections</strong>, make the setup card visible and enable the service. For OAuth, register the exact callback and scopes shown in <strong>OAuth apps</strong>. Set <a href="#flatcrates" className="font-semibold text-sky-800 underline underline-offset-4">each member’s access</a> in the FlatCrate.</p>
          <p><strong className="mb-1 block text-base">2. Connect your account</strong>Follow the card under <strong>Your connections</strong>. Some services use browser sign-in. Others need a token or API key. Context7 needs no sign-in. Refresh Connections in your app and try a lookup in the intended workspace.</p>
          <p><strong className="mb-1 block text-base">3. Check review rules</strong>Granted tools can run immediately. <a href="#reviews" className="font-semibold text-sky-800 underline underline-offset-4">Team tool reviews</a> and connector-specific rules can hold a request. Check the account, destination and details in Portal <strong>Approvals</strong>. A device key cannot approve it.</p>
        </div>
        <p className="mt-6 max-w-3xl leading-relaxed text-slate-700"><strong>Did it go through?</strong> Ask in the original browser or FlatCoworker chat to check approval status without repeating the action. Pending means it hasn’t run. Approval alone doesn’t confirm success. Check <strong>Recent decisions</strong> for the outcome. When Jira creates an issue, the result can include its key and link. If the result is unclear, check the service before trying again.</p>
        <p className="mt-6 rounded-xl bg-sky-50 p-5 text-sm leading-relaxed text-sky-950"><strong>Limit access at the provider too.</strong> A FlatCrate controls operations, not which records the connected account can see. A Slack search, for example, can return private messages. Tool results can reach the selected model.</p>
        <div className="mt-6 flex flex-wrap gap-x-6 gap-y-3 text-sm font-semibold text-sky-800 underline underline-offset-4">
          <a href={`${docs}/mcp/public/README.md`} className="inline-flex items-center gap-1">MCP integration guide <ArrowUpRight size={16} aria-hidden="true" /></a>
          <a href={`${docs}/portal/README.md#service-setup`} className="inline-flex items-center gap-1">Service setup <ArrowUpRight size={16} aria-hidden="true" /></a>
          <a href={`${docs}/portal/README.md#human-approvals`} className="inline-flex items-center gap-1">Approval steps <ArrowUpRight size={16} aria-hidden="true" /></a>
        </div>
      </Section>

      <Section id="simulator" variant="soft" eyebrow="Interactive example" title="Can I read an issue without changing it?"
        lede="Give a member write access, then require review for posting a comment. Try a lookup with the same member. This example runs in your browser without contacting a service or changing real permissions.">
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
        lede="The Portal checks your signed-in browser session or device key and your current permissions. What happens next depends on whether the app needs an answer, a company tool or a file.">
        <div className="divide-y divide-white/20 border-y border-white/20">
          {[
            ["Model request", "Selected inference endpoint", "The Portal checks the app assignment, OpenClaw model policy, token allowance and capacity. It streams the answer from the approved provider without starting another agent session. If a private SGLang endpoint is unavailable, the request stops. It does not switch to a hosted provider."],
            ["Tool request", "Connected service", "The Portal checks the member’s grant in the selected workspace. An authorized request can run immediately. If a review rule applies, the Portal holds the request and checks access again after approval."],
            ["File request", "Personal or shared workspace", "The Portal checks workspace access and requires write permission for team uploads. File tools can return names or text to the model without attachments. Browser chat asks first. FlatCoworker asks by default and lets you allow specific file operations for the current project."],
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
