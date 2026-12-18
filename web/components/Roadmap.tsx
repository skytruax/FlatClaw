const milestones = [
  {
    version: "v0.4.10",
    status: "Source preview",
    points: [
      "FlatCoworker Eval adds a local build for testing the original Kilo Desktop workspace with its own profile and optional FlatClaw connection. The existing FlatCoworker downloads are unchanged.",
    ],
  },
  {
    version: "v0.4.9",
    status: "Desktop preview",
    points: [
      "FlatCoworker 0.2.0 opens to a blank chat on Windows and macOS. Use Synthetic, OpenAI or a compatible endpoint with local files, or connect to FlatClaw. The preview ZIPs are unsigned.",
      "FlatCode standalone preview for VS Code, built on Kilo Code. Download the extension for Windows, macOS or Linux and connect your own provider. This server release does not include the managed API.",
      "A second model for images, and the longest answer of each model, in the Portal's inference settings; long answers are shown whole, and a saved login is never sent to a new endpoint",
      "A local build with a price for the frontier class (since v0.4.6): eight 96 GB Blackwell workstation cards in one 4U server hold Amazon Ergo's 626 GB of 4-bit weights, priced part by part with the date each price was read",
      "Tokenomics for all four model classes (since v0.4.5): the cost per million output tokens on the small, mid, flagship and frontier classes, each from a published throughput figure named with its source, and Amazon Ergo charted beside Claude, Kimi and GLM on nine public benchmarks",
      "The developer lane reaches a tenant's own model server through a port forward, so no inference endpoint is public anywhere",
      "Live prices for parts: each named part on the builds page links to today's prices, beside the dated price a person read",
      "How many people each model class is sized for at the same moment (since v0.4.4), as numbers, on the builds page, the build sheets and the tokenomics page: 20 to 40 conversations on the small class, 8 to 12 people on the flagship, 30 to 60 on eight B200s for the frontier class",
      "What each model class is for (since v0.4.3): the builds page opens with the role of each class, what it is built for and an example, and the tokenomics page shows all four classes side by side",
      "A tenant from one command (since v0.4.2): a provisioning script creates the project, the weights volume and its server, generated secrets, the control service, the build and the model server, and can be run again after a failure",
      "Two more connectors ship as servers: a mailbox server (CalDAV, CardDAV, IMAP, SMTP) and cPanel hosting join Google and Jira",
      "Four model classes with a build for each: small, mid, flagship and frontier, with dated hardware prices and estimates at the list prices of Azure and AWS",
      "Amazon Ergo as the frontier model, on eight H200-class or B200-class GPUs",
      "OpenClaw 2026.12.1 on Node 24 (since v0.4.1): the tenant baseline carried forward, with every built-in tool the new runtime adds decided before it reaches an agent, checked by the gateway contract probe and by a run on the flagship model",
      "A control-plane build in the public repository: one Dockerfile builds the Portal, the gateway and every MCP server it finds, so adding a connector means adding a folder, with no list to edit",
      "Deploy scripts driven by one tenant file: build and roll out a commit, start and stop the model server inside the project's network, with a sign-in check before anything changes",
      "One gateway per user (opt-in, since v0.4.0) — each user's agent runs in its own OpenClaw gateway under its own operating-system account, state directory and token, created and supervised by the Portal; the Portal's secrets never reach a gateway",
      "Approvals that explain themselves — the card shows the request's facts, the tool's reasons for not acting alone, and replay errors in place; the approver's identity reaches the service that executes",
      "Portal — inference endpoint as a setting, sessions named by the model, mid-run messages queued instead of injected, per-user gateway status in Admin",
    ],
  },
  {
    version: "v0.5",
    status: "Next",
    points: [
      "Rule books as files — limits, escalation rules and audit requirements the business writes, applied as code by any connector: inside the limits the agent acts, above them it composes the exact action and waits for a person. Proven on a customer-service agent that refunds inside limits, escalates with the customer's callback details, and writes every conversation back to the CRM",
      "Approvals as the operating console — requests routed by role, each card with the facts, the reasons and how to reach the person affected; decisions written back into the system of record; a weekly view of what the agents handled, resolved alone, or escalated",
      "First-party connectors through the plugin contract — commerce and CRM (Shopify, Dynamics 365) and estimating from marked-up drawings, alongside Google, Jira, the mailbox server and cPanel, which ship today; approvals extended to those two; the contract documented so partners ship their own",
      "Channels — the agent where the customer already is: a chat widget on the storefront running the same rule book, email in and out, Slack or Teams for internal agents; every channel ends in the same case record",
      "Scheduled agents and reports — daily and weekly digests, the report that writes itself across several ERPs, exceptions raised to a person",
      "Managed model and MCP gateway in development for FlatCode and the separate FlatCoworker desktop preview. Administrators choose each person’s models and tools in the Portal, reusing the connections that their FlatClaw agent already has.",
      "Model classes per tenant: small, mid, flagship (one H100-class card) and frontier (eight GPUs, a mixture-of-experts model) on the same platform, chosen per job and swappable without touching agents; a build sheet for each class on the Builds page",
    ],
  },
  {
    version: "v0.6+",
    status: "Later",
    points: [
      "Voice agents on your own lines — intake, booking, after hours — on the same rule books, approvals and case records",
      "Knowledge search with walls in it — cited answers over your documents, each user seeing only what their role may read",
      "Managed provisioning on the Azure, AWS and Google Cloud lanes with implementation partners; backup and restore of agent state; rehearsed upgrades",
      "Enterprise sign-in (Okta, Entra ID, Google Workspace) when a tenant needs it",
    ],
  },
];

export function Roadmap() {
  return (
    <div className="space-y-5">
      {milestones.map((m, i) => (
        <div key={m.version} className="flex gap-5">
          <div className="flex flex-col items-center shrink-0">
            <div
              className={
                "w-10 h-10 rounded-full flex items-center justify-center text-xs font-bold ring-2 " +
                (i === 0
                  ? "bg-[hsl(var(--brand-accent))] text-[hsl(var(--brand-accent-fg))] ring-[hsl(var(--brand-accent))]"
                  : "bg-[hsl(var(--fc-bg-surface))] text-[hsl(var(--brand-primary))] ring-[hsl(var(--brand-primary))/0.4]")
              }
            >
              {m.version.replace("v", "")}
            </div>
            {i < milestones.length - 1 && (
              <div className="flex-1 w-px bg-[hsl(var(--fc-bg-tertiary))] mt-1 mb-1 min-h-[2rem]" />
            )}
          </div>
          <div className="flex-1 pb-2">
            <div className="flex items-center gap-3 mb-1">
              <h3 className="text-lg font-semibold text-[hsl(var(--fc-fg-primary))]">
                {m.version}
              </h3>
              <span
                className={
                  "text-[10px] font-semibold uppercase tracking-widest px-2 py-0.5 rounded " +
                  (i === 0
                    ? "bg-[hsl(var(--brand-accent))/0.18] text-[hsl(var(--brand-accent))]"
                    : "bg-[hsl(var(--fc-bg-tertiary))] text-[hsl(var(--fc-fg-secondary))]")
                }
              >
                {m.status}
              </span>
            </div>
            <ul className="text-sm text-[hsl(var(--fc-fg-secondary))] space-y-1.5 mt-2">
              {m.points.map((p) => (
                <li key={p} className="flex gap-2">
                  <span className="text-[hsl(var(--brand-accent))] mt-0.5">▸</span>
                  <span className="leading-relaxed">{p}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ))}
    </div>
  );
}
