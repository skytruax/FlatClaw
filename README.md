<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./branding/wordmark-white.svg">
    <img src="./branding/wordmark.svg" alt="FlatClaw" width="360">
  </picture>
</p>

<p align="center">
  <a href="https://flatclaw.org">https://flatclaw.org</a>
</p>

<p align="center">
  <a href="https://flatclaw.org/branding/RawDemoFlatClaw.mp4">
    <img src="./branding/demo-poster.png" alt="Watch the FlatClaw demo" width="760">
  </a>
</p>
<p align="center">
  <em>▶ <a href="https://flatclaw.org/branding/RawDemoFlatClaw.mp4">Watch the 4-minute demo</a> · <a href="https://flatclaw.org">flatclaw.org</a> · <a href="https://flatclaw.org/builds/">Build recipes</a> · <a href="https://flatclaw.org/flatcode/">FlatCode for VS Code</a></em>
</p>

**The open-source Private AI Platform.** Chat, agents, approvals, scheduled automation, connectors to the systems you already run, persistent agent memory, role-based access, and the families of work that go with them (estimating, voice agents, documents in, reporting, knowledge search, approval-gated operations, content) — packaged as a single-tenant appliance that deploys into the customer's own cloud tenancy — Microsoft Azure, AWS, Google Cloud, Northflank, or their own hardware. Everything — control plane and GPU — runs inside that tenancy, starting at 1× NVIDIA H100-class GPU (80 GB) and scaling horizontally as the tenant grows (bigger GPU plans, additional nodes — same architecture). Nothing leaves their tenancy. Every line of code is auditable. Data locality is mechanically verifiable, not marketed.

---

## Why it exists

Between January and April 2026, the entire frontier-lab industry converged on a single product shape: an agentic AI coworker with a task inbox, saved schedules, document memory, and direct access to local files and connected apps. Claude Cowork defined the category. Gemini Enterprise Agent is the identical-shaped response. GPT-6 + Atlas is the unified version.

Every one of those products is structurally cloud-hosted and sends your data to the vendor's servers on every request. For firms whose data contractually or legally cannot leave their own infrastructure — legal, healthcare, accounting, finance, government, and everyone adjacent — that category is unreachable.

FlatClaw is the same product shape, built out of open-source components, running entirely inside infrastructure the operator controls.

---

## FlatCoworker: work with documents on your desktop

[Download FlatCoworker 0.2.0](https://flatclaw.org/flatcoworker/#download) for Windows (x64 or ARM64) or macOS (Apple silicon or Intel). The [v0.4.9 prerelease](https://github.com/skytruax/FlatClaw/releases/tag/v0.4.9) has the four ZIPs and `SHA256SUMS`. **These test builds are unsigned.** Apple has not notarized the Mac app. If your system blocks the app, wait for a signed installer. Keep your security settings in place.

On Windows, right-click the ZIP, choose **Extract All** and open `FlatCoworker.exe` inside the extracted folder. On macOS, double-click the ZIP and open FlatCoworker. You start with a blank chat. Choose one of these connections:

- **Use Synthetic**: paste your Synthetic API key and select **Start chatting**. The default model is `syn:large:text`. Open **Advanced settings** only if you want another model. Your first message tests the key and model. Provider charges may apply.
- **Other providers**: choose OpenAI or enter a compatible Chat Completions base URL, model ID and API key if required. Use HTTPS, or HTTP for a local server on this computer. Do not include `/chat/completions` in the base URL.
- **Other providers > FlatClaw**: enter a Portal address and device key for shared files and tools. This requires the [managed Gateway preview](https://flatclaw.org/gateway/), which the public server does not yet include.

Direct chat accepts up to five local TXT, CSV, TSV, JSON or Markdown files per message, up to 256 KB each. The selected provider receives the messages and attached content when you send. Switching providers clears the current chat, draft, attachments and saved key. Failed requests are never sent to another service automatically.

To build from source with Node 24, run `npm ci`, `npm test` and `npm run pack -- --publish never` in [`flatcoworker/`](flatcoworker/). The build fetches the pinned Kilo Code libraries. The app has no editor, terminal or worktrees.

### FlatCoworker Eval

This separate, source-only evaluation builds [Kilo Desktop v1.0.2](https://github.com/Kilo-Org/kilo-desktop/tree/v1.0.2) at commit `4aba46bffdeaee1a7391bfb3106409823e767ec0` with its bundled Kilo CLI 7.8.40. The [source changes](flatcoworker/kilo-eval/) add a separate app identity, title bar branding, a profile launcher and an optional FlatClaw test connection. The original Kilo workspace, onboarding, provider list and plugins stay intact. The FlatCoworker 0.2.0 ZIPs above are a different app.

**Evaluation only.** Review [Anaconda's Kilo Desktop license](flatcoworker/kilo-eval/LICENSE.md) before building. Production use requires a valid commercial agreement with the copyright holder. No compiled Kilo Desktop package is distributed here.

Use a fresh checkout of this tag with Git, Node.js 24, npm and Corepack available. On Windows, build natively with Python and Visual Studio's Desktop development with C++ workload and Windows SDK. See [Windows prerequisites](https://github.com/Kilo-Org/kilo-desktop/blob/v1.0.2/docs/windows-setup.md). The build needs internet access to fetch and verify the pinned source, install dependencies and package the app on your machine.

```sh
cd flatcoworker
npm ci --ignore-scripts
npm run kilo:build
npm run kilo:test
npm run kilo:start
```

Use a test folder with non-sensitive files. For personal testing, select Synthetic in Kilo's AI Providers settings. Provider usage can incur charges. For managed testing, use `npm run kilo:start -- --gateway` with a compatible test Portal and device key. This uses a disposable profile. The public server does not include that managed API. See [security notes](SECURITY.md#scope).

## FlatCode: the coding agent, in VS Code

FlatCode is the part of FlatClaw that works on a developer's computer. It reads and changes the files of a project, runs commands and tests, and shows every step. It works with the model you choose: one on your own hardware, or any provider you have a key for. It has no account and no cloud of its own.

![FlatCode in VS Code: at the left the agent explains what it did and shows the passing tests, at the right the changed files as a comparison](./web/public/flatcode/work.webp)

| Download ([all files and checksums](https://github.com/skytruax/FlatClaw/releases/tag/v0.4.7)) | |
|---|---|
| **Windows** | [Intel or AMD](https://github.com/skytruax/FlatClaw/releases/download/v0.4.7/flatcode-7.9.3-win32-x64.vsix) · [ARM](https://github.com/skytruax/FlatClaw/releases/download/v0.4.7/flatcode-7.9.3-win32-arm64.vsix) |
| **macOS** | [Apple chip, M1 or newer](https://github.com/skytruax/FlatClaw/releases/download/v0.4.7/flatcode-7.9.3-darwin-arm64.vsix) |
| **Linux** | [Intel or AMD](https://github.com/skytruax/FlatClaw/releases/download/v0.4.7/flatcode-7.9.3-linux-x64.vsix) · [ARM](https://github.com/skytruax/FlatClaw/releases/download/v0.4.7/flatcode-7.9.3-linux-arm64.vsix) |

In VS Code, open the Extensions view, choose "Install from VSIX…" in its menu and pick the file. Open FlatCode from the bar at the left, press "Use my own provider", and connect a provider with your key. The [FlatCode page](https://flatclaw.org/flatcode/) walks through it.

| | |
|---|---|
| ![FlatCode shows the change it wants to make, with the buttons Allow once and Deny](./web/public/flatcode/asks.webp) | ![The Agent Manager with three jobs, each with the number of lines it has changed](./web/public/flatcode/agents.webp) |
| It asks before every edit and every command, or works on its own inside the project. You choose. | Several jobs at once, each in its own working copy of the repository. |

FlatClaw is one of the providers in it. A person who chooses it will enter their company's server address and a key, and an administrator will manage the models, the connections and the rules for them, in the same pages that manage their FlatClaw agent. The panel side of this is in the preview; the server side comes with one of the next releases.

FlatCode is a preview. It is built from [Kilo Code](https://github.com/Kilo-Org/kilocode) (MIT) with a thin layer of our own, and the source, the build and the design are in [`flatcode/`](flatcode/).

---

## Cloud partners

FlatClaw is a set of containers plus one GPU node. It runs wherever those exist, so a customer keeps their existing cloud account, their contracts, and their compliance posture. One tenancy per customer; the same public inference image on every lane; the customer holds the account and the bill.

| Lane | Tenancy | Status |
|---|---|---|
| **Northflank** | One project per tenant, managed H100 plans by the hour | **Reference lane.** In [`infra/scripts/`](infra/scripts/), `provision-tenant.sh` creates a tenant, `inference-up.sh` / `inference-down.sh` start and stop its model server, and `prod-up.sh` / `prod-down.sh` bring that model to a gateway on a development machine; every release is verified here first. |
| **Microsoft Azure** | A resource group in the customer's subscription — AKS or a single GPU VM (NC H100 v5 class), Entra ID sign-in, private endpoints; Fabric / Power BI hand-off when wanted | Delivered with an implementation partner using the same containers; one-command provisioning lane on the roadmap. |
| **Amazon Web Services** | An account and VPC the customer owns — EKS or a single GPU instance (p5 / g6e class), IAM + KMS, private VPC egress only | Delivered with an implementation partner; provisioning lane on the roadmap. |
| **Google Cloud** | A project the customer owns — GKE with A3 (H100) nodes or a single GPU VM, Workload Identity, VPC Service Controls | Delivered with an implementation partner; provisioning lane on the roadmap. |
| **Your own hardware** | Bare metal or a private Kubernetes cluster — an H100 or RTX PRO 6000-class card, the same containers | For data that cannot be in any cloud at all. |

The [cloud partners page](https://flatclaw.org/partners) has the detail per lane, and the [use case spotlights](https://flatclaw.org/use-cases) show what runs on them. The data-locality test below runs identically on each.

---

## v0.4.10 prerelease scope

**v0.4.10 adds the FlatCoworker Eval source changes.** No Kilo Desktop binary is included. The public server runtime, OpenClaw version and existing download links are unchanged.

**v0.4.9 adds provider choice to FlatCoworker.** The desktop app works without a FlatClaw account. The server runtime, OpenClaw pin and FlatCode downloads have not changed.

**v0.4.8 adds FlatCoworker** as a separate desktop preview. The server runtime, OpenClaw pin and FlatCode downloads are unchanged from v0.4.7.

v0.1.0 shipped the architecture and the published inference image; v0.2.0 made it real to use (matured Portal, live H100 inference, first MCP services); v0.3.0 added the human-approval engine and the public/private MCP split. **v0.4.0 makes it multi-user for real:** an opt-in mode with one OpenClaw gateway per user under its own operating-system account, the runtime moved to OpenClaw 2026.9.8 on Node 24 behind a pinned tenant baseline and a live gateway contract probe, the inference endpoint as a Portal setting, and an approvals queue that shows an approver the facts, the reasons and the outcome. What's working today vs. what's coming next is enumerated in the [Roadmap](#roadmap) section below. **v0.4.1 keeps it current and makes it buildable by anyone:** the runtime moves to OpenClaw 2026.12.1 with the tenant baseline carried forward, and the control-plane image (Portal, gateway and MCP servers in one container) is now built from this repository by one Dockerfile that discovers the MCP servers it finds. **v0.4.2 creates a tenant with one command:** a provisioning script that builds a tenant on Northflank from nothing, two more connectors shipped as servers (a mailbox server and cPanel), and four model classes with a build for each, the frontier class now on Amazon Ergo.

**v0.4.7 adds FlatCode,** the coding agent for VS Code, as a preview for Windows, macOS and Linux (above). In the Portal, the inference setting can name a second model that reads images for a main model that reads only text, and sets the longest answer of each model; long answers are shown whole; and a saved login is never sent to a new inference endpoint.

**Working today**
- **FlatCode (preview)** — the coding agent for VS Code, in [`flatcode/`](flatcode/): edits files, runs commands, shows changes as comparisons, runs several jobs side by side in their own working copies, and connects to MCP servers, with any model provider or OpenAI-compatible server.
- **Live inference, four model classes.** The **flagship class**, Gemma 4 31B-IT (FP8) on a single NVIDIA H100 via patched SGLang at the model's native **256K context window**, runs on tenants today. The **small** and **mid** classes (a specialist model on one L4-class or L40S-class GPU) and the **frontier class** (Amazon Ergo, a 1.1-trillion-parameter mixture of experts with a 1M window, across eight H200-class or B200-class GPUs) are built per deployment. A build sheet for each class, local and cloud, is on [flatclaw.org/builds](https://flatclaw.org/builds/). Same weights-server cold-boot pattern and one-command lane scripts (`prod-up.sh` / `prod-down.sh`, `dev-up.sh` / `dev-down.sh`).
- **FlatClaw Portal** — Next.js 16 + React 19 product surface: SSE-streamed chat with live token-usage + compaction markers (a message sent while the agent is still working is queued for the next turn, never injected mid-run), sessions the model names itself after the first turns, a workspace file explorer with upload, an MCP services panel, per-user OAuth credential management, scheduled tasks, an inference-endpoint setting (model URL and id, the longest answer, and a second model for images live in the Portal, not in a platform secret and a redeploy), and an Admin panel for user + RBAC management that shows each user's gateway status.
- **MCP service integrations** — first-party Model Context Protocol servers shipping in [`mcp/public/`](mcp/public/): **Google** (Gmail / Calendar / Drive / Docs / Sheets / Contacts, OAuth), **Jira** (Atlassian Cloud), a **mailbox** server (calendar over CalDAV, contacts over CardDAV, mail over IMAP and SMTP) and **cPanel** hosting. Per-user credentials, scoped per `(tenant, user, service)`, never tenant-wide. The approval queue covers Google and Jira today. The mailbox and cPanel servers act directly: what an agent may do with them is set by the tool groups an admin allows, and the cPanel server holds a whole hosting account, so connect it for administrators only. Private add-on services (CRM, banking-core connectors) follow the same plugin contract from `mcp/private/`, which stays out of the public repo by design.
- **Human approval engine** — consequential tools (`gmail_send`, `gmail_send_draft`, `drive_delete`, `drive_share`, Jira `delete_attachment`; operator-configurable) are never executed by the agent. The MCP composes the exact REST call and pauses it as a pending approval; a human signs off in the Portal queue and the portal replays the request with that user's own credentials. Deny records the rejection; every decision lands in the audit log. The approvals card shows the request's facts (what, how much, for whom, how to reach the person affected), the tool's own reasons for not acting alone, and, when a replay fails, the error under the card while the item stays pending. The owning service's executor receives the approver's name, so it can write the sign-off back into its own record.
- **Per-agent memory** via the OpenClaw runtime — built-in per-agent SQLite engine with keyword (BM25) search over each agent's `MEMORY.md` + `memory/*.md`; a starter `MEMORY.md` is seeded into every agent on creation / sync / backfill. No separate memory service to deploy or babysit. (Semantic recall arrives with knowledge search, v0.6.)
- **RBAC / tool access** — OpenClaw's built-in tool policy, surfaced from the portal: always-on per-agent cross-user isolation (deny-globs) **plus** an admin per-user *Tool Access* panel that toggles built-in + MCP tools on/off (writing the agent's native `tools.deny`). The gateway filters denied tools from the roster before the model sees them; per-user capability tokens scope data access underneath.
- **One gateway per user (opt-in)** — `FLATCLAW_GATEWAY_MODE=per-user` runs one OpenClaw gateway per Portal user, each under its own operating-system account, state directory, port and token: created when the admin adds the user, supervised by the Portal (started at boot, restarted with backoff, stopped and removed cleanly), with the Portal's own secrets and anything credential-shaped filtered out of the gateway's environment. Another user's workspace, agent state and gateway token are denied by the operating system, not hidden by policy. A migration carries a shared-gateway install over (and back). Budget 1 to 1.2 GB of RAM per user.
- **Public inference image** at [`ghcr.io/skytruax/flatclaw-inference:latest`](https://github.com/skytruax/FlatClaw/pkgs/container/flatclaw-inference) — SGLang base + entrypoint, lightweight, GHCR-published, GitHub Actions rebuilds on every Dockerfile/entrypoint change. Public — pull it and audit it.
- **Pinned, verified runtime** — OpenClaw **2026.12.1** on **Node 24**. The Portal connects to the gateway as a backend client with its own device identity; gateway config goes through one read-modify-write path on the keyed agent roster; a tenant baseline pins the gateway settings that multi-user isolation depends on, decides every built-in tool by name and loads only an allowlisted set of plugins, so a new upstream default, tool or plugin cannot reach agents unreviewed. Portal chat text is never interpreted as gateway owner commands, and the browser event stream is filtered per agent. A live gateway contract probe ([`portal/scripts/gateway-contract-probe.ts`](portal/scripts/gateway-contract-probe.ts) — a stand-in model records what each agent is actually offered; no GPU needed) gates every pin bump alongside the unit tests; the verified version + date are surfaced in admin/audit. Upgrading an existing install migrates OpenClaw's state one way (`openclaw doctor --fix`), so back up `~/.openclaw` first. v0.3.0 remains the last release for OpenClaw 2026.7.1 / Node 22.
- **Control-plane build.** [`infra/control/`](infra/control/) builds the Portal, the OpenClaw gateway and every MCP server in the repository into one image. The MCP servers are discovered at build time, so adding one means adding a folder and its plugin file, with no list to edit. The scripts in [`infra/scripts/`](infra/scripts/) build and roll out a commit and start and stop the model server inside the project's network, all from one tenant file.
- Apache 2.0 license, OSI-approved.

**Not in v0.4.10: see [Roadmap](#roadmap)**
- **Rule books as files and approvals by role** — the pattern proven on a customer-service agent this quarter (limits and escalation rules the business edits, applied as code; decisions written back to the system of record) generalized to every connector, with approvers routed by role (v0.5).
- **More first-party connectors** — commerce and CRM, estimating from drawings — through the plugin contract, and the contract documented for partners (v0.5). The approval queue extended to the mailbox and cPanel servers.
- **Channels** — a chat widget on the storefront, email in and out, Slack or Teams for internal agents (v0.5); **scheduled agents and reports** (v0.5); **model classes per tenant** (v0.5).
- **Voice agents on the customer's own lines, knowledge search with walls in it, managed provisioning on the Azure / AWS / Google Cloud lanes, enterprise sign-in** (v0.6 and later).
- **FlatCode managed by FlatClaw** — one administrator sets the models, connections, rules and limits of each person's FlatCode, with approvals for what leaves to another system (v0.5).

---

## What's in the box

A complete platform, not a framework. Every component is included and pre-integrated:

| Component | What it is |
|---|---|
| **FlatClaw Portal** | Next.js 16 + React 19 product surface — chat, agent fleet, approvals, cron scheduling, skills management, SSE-streamed tool use, plus FlatClaw-specific Docs and Memory panels and an Admin panel for owner-only RBAC management. |
| **FlatCoworker** *(preview)* | A desktop app for documents. Use your own API provider or connect to a compatible Portal for managed workspaces. |
| **FlatCode** *(preview)* | The coding agent for VS Code. Works on the developer's computer with any model provider, an inference service of your own included. Managed by the Portal from v0.5. |
| **OpenClaw runtime** | Self-hosted agent loop. Session management, tool use, multi-step planning, cron, approval gates, sandboxed tool execution. Enforces RBAC at every tool call. |
| **Inference service** | Patched SGLang serving the tenant's models inside its tenancy, in four classes. Small and mid: a specialist model on one L4-class or L40S-class GPU. Flagship: Gemma 4 31B Dense on one NVIDIA H100-class GPU (80 GB, sm_90, native FP8) at its native 256K context. Frontier: Amazon Ergo, a 1.1-trillion-parameter mixture of experts across eight H200-class or B200-class GPUs at 1M context. Model weights live on a tenancy-local volume served internally by the weights-server pod and are fetched at boot. |
| **Per-agent memory** | OpenClaw's built-in per-agent SQLite memory engine. Keyword (BM25) search over each agent's `MEMORY.md` and `memory/*.md`, indexed to `~/.openclaw/memory/<agentId>.sqlite`. A starter `MEMORY.md` is seeded into every agent on creation / sync / backfill; the agent maintains it across sessions. No separate memory service. Semantic recall arrives with knowledge search (v0.6). |
| **MCP service integrations** | First-party Model Context Protocol servers in [`mcp/public/`](mcp/public/): **Google** (Gmail / Calendar / Drive / Docs / Sheets / Contacts, OAuth), **Jira** (Atlassian Cloud), a **mailbox** server (CalDAV, CardDAV, IMAP, SMTP) and **cPanel** hosting. Each is a self-contained package the agent calls over MCP. Per-user credentials, scoped per `(tenant, user, service)`, never tenant-wide. On Google and Jira, consequential tools are composed (never executed) by the agent, pause in the Portal approvals queue for human sign-off, and are replayed with the user's own credentials on approve. Private add-on connectors plug into the same registry from `mcp/private/`. |
| **Knowledge search with walls in it** *(roadmap, v0.6)* | Cited answers over the tenant's own documents, where a user's search only ever sees what their role may read. Built on the same plugin contract as every other connector, so the approval and audit machinery applies to it unchanged. |
| **RBAC + per-user credentials** | Multiple users per tenant, each a distinct agent — and, in per-user mode, each in its own gateway under its own operating-system account. Tool access is OpenClaw's native per-agent `tools.deny`, surfaced as an admin **Tool Access** panel (per-user allow/deny over built-in + connected-MCP tools) on top of always-on cross-user roster isolation. Per-user credentials live in a per-tenant vault scoped `(tenant, user, service)`, brokered to each MCP via short-lived capability tokens. |
| **Managed provisioning** *(roadmap, v0.6)* | Tenant lifecycle as a delivered service: on the Northflank lane `provision-tenant.sh` creates a tenant from a tenant file today and the lane scripts bring inference up and down; Azure, AWS and Google Cloud lanes follow with implementation partners. `destroy-tenant.sh` is an honest stub until then. |
| **One public inference image, every tenant** | [`ghcr.io/skytruax/flatclaw-inference:latest`](https://github.com/skytruax/FlatClaw/pkgs/container/flatclaw-inference) — public on GHCR, ~18 GB, SGLang base + entrypoint, no baked weights. Every FlatClaw deployment pulls this same image. Per-tenant differences live on the weights volume (model files, tenant data) and in the tenancy's secrets, never in the image. Auditable, reproducible, single source of truth. |

---

## Architecture

```
           ┌───────────────── Customer's cloud tenancy (one per tenant) ──────────────────┐
           │                                                                              │
 Browser ──► FlatClaw Portal (Next.js + React + SQLite)                                   │
           │    └─ Chat • Sessions • Files • Approvals • Scheduled tasks                  │
           │       • Admin: users, tool access, services, inference setting, audit        │
           │                    │                                                         │
           │                    │  server-owned WebSocket, device identity                │
           │                    ▼                                                         │
           │       OpenClaw gateway(s) — one shared gateway, or one per user under its    │
           │       own operating-system account (v0.4.0), supervised by the Portal        │
           │                    │                                                         │
           │                    │  per-user MCP servers (stdio) + capability tokens       │
           │          ┌─────────┼─────────────┬──────────────────┐                        │
           │          ▼         ▼             ▼                  ▼                        │
           │       Google      Jira      Add-on connectors    Sandbox                     │
           │      (Gmail,   (Atlassian   (CRM, commerce,     (bash / filesystem /         │
           │       Drive,    Cloud)      mailbox, hosting,    network egress, with        │
           │      Calendar…)             estimating…)         approval gates)             │
           │                                                                              │
           │   Approvals queue · audit log · per-agent memory in each agent's workspace   │
           │                              ↓  OpenAI-compatible HTTP, internal network     │
           │                    ┌──────── Inference service (GPU) ────────┐               │
           │                    │  Public SGLang image + the tenancy's    │               │
           │                    │  weights volume. Small and mid: one L4  │               │
           │                    │  or L40S-class GPU. Flagship: Gemma 4   │               │
           │                    │  31B, 256K, 1× H100. Frontier: Amazon   │               │
           │                    │  Ergo, 1M, 8× H200 / B200.              │               │
           │                    └─────────────────────────────────────────┘               │
           │                                  ▲                                           │
           │                                  │ HTTP fetch at boot                        │
           │                          weights-server pod                                  │
           │                          (HTTP file server over the                          │
           │                           tenancy weights volume)                            │
           │                                                                              │
           │   Tenancy secrets (per-user credential vault, gateway tokens)                │
           └──────────────────────────────────────────────────────────────────────────────┘
                                               │
                                               │  Provisioning lane deploys everything:
                                               │  Portal (+ gateways), Inference (GPU),
                                               │  weights-server.
                                               ▼
                          Cloud provisioning API (Northflank today;
                          Azure / AWS / GCP lanes on the roadmap)
```

**Three services per tenant**, all in the customer's cloud tenancy:

1. **Portal** — 4 vCPU / 8 GB (`nf-compute-400` on the reference lane). FlatClaw-branded Next.js 16 + React 19 UI with Docs, Memory, and Admin panels.
2. **OpenClaw Gateway** — 4 vCPU / 8 GB. The agent runtime; enforces RBAC at every tool call. Owns per-agent memory under each agent's workspace. Two modes: one shared gateway with every user's agent on it (the default), or — since v0.4.0 — one gateway per user, each under its own operating-system account; in that mode the Portal supervises the gateways inside its own service, so this line folds into the Portal's plan plus 1 to 1.2 GB of RAM per user.
3. **Inference service**: one GPU footprint sized to the model's class. Small: one L4-class GPU. Mid: one L40S-class GPU. Flagship: one H100-class GPU (80 GB, sm_90, native FP8), a managed H100 plan on the reference lane, NC H100 v5 / p5 / A3 on Azure / AWS / Google Cloud, or bare metal on-prem. Frontier: eight H200-class or B200-class GPUs as one service (ND H200 v5 / p5en, or p6-b200). Held warm 24/7 in prod. Fetches weights at boot from `weights-server`.
Plus a small **weights-server** pod (HTTP file server over a tenancy-local volume) that the inference pod fetches model weights from at boot. Not user-facing; not counted as a "service" in the four above.

The substrate — Northflank, AKS, EKS, GKE, or your own Kubernetes — provides ingress, TLS, DNS, observability, secrets, GPU scheduling, and tenancy lifecycle. OpenClaw manages sessions / cron / approvals / RBAC / memory. Portal owns the UI and an SQLite projection of relevant state. **Customer holds the cloud account directly** — the cloud bills the customer, never us.

---

## Cost and tokenomics

The customer pays its cloud provider directly for the GPU footprint of each model class it runs, at the provider's published rates. Nothing is metered by the token or by the seat. Kirk's fee is the Managed Service Subscription: one annual fee per model under management, set by its class. The table is the GPU footprint of each class on the reference lane (Northflank's published list prices, read December 3, 2026), held warm all month:

| Class | Model | GPU footprint | Sized for | Reference lane, per month |
|---|---|---|---|---|
| Small | Gemma 4 E4B | one L4-class GPU, 24 GB | about 20 to 40 customer conversations at the same moment | ~$584 |
| Mid | Gemma 3 12B | one L40S-class GPU, 48 GB (the lane's nearest: one A100 40 GB) | a department of 40 to 60, about 16 to 24 at the same moment; as a voice agent with a speech card, 20 to 30 callers at the same moment | ~$1,037 |
| **Flagship** | Gemma 4 31B | one H100-class GPU, 80 GB, to itself | a team of 20 to 30 daily users, about 8 to 12 of them streaming answers at the same moment | **~$2,000** |
| Frontier | Amazon Ergo | eight H200-class or B200-class GPUs as one service | about 10 to 20 analysts and engineers at the same moment (H200), about 30 to 60 (B200) | ~$18,300 (H200) · ~$34,300 (B200) |

Each tenant also has a control plane (4 vCPU / 16 GB, ~$144; 8 vCPU / 32 GB, ~$288, for the frontier class) and a weights volume with the small CPU pod that serves it, so a flagship tenant is **~$2,200 a month all-in** on the reference lane. Other clouds price the same footprint differently: at the on-demand list price of Azure or AWS one H100 is about $5,000 a month, and about $2,200 to $2,800 on a three-year commitment. [flatclaw.org/builds](https://flatclaw.org/builds/) carries dated estimates for every class, with instance names and commitment prices. The flagship class runs on tenants today; the other three are built per deployment. The user figures are planning estimates: the Managed Service Subscription's sizing for the small, mid and flagship classes, and the serving figures published with Amazon Ergo for the frontier class.

### Why a dedicated node wins on cost

The economic case is structural, and it gets *stronger* at scale. A node held warm for one tenant collapses the per-token API cost stack (GPU, multi-tenant spare capacity, orchestration and margin) down to the GPU line. The math for each class, at full use:

- **Small class, about $0.37, and mid class, about $1.14, per 1M output tokens**, against $0.50 to $4.50 for the hosted small and mini models (GPT-6 Luna, Claude Haiku 5.5, Gemini 3.5 Flash-Lite, Gemini 3.8 Flash, GPT-5.4 mini).
- **Flagship class, about $0.66 per 1M output tokens** all-in (Gemma 4 31B on one H100, about 1,260 output tokens/s aggregate at 128 requests at once as published by InferenceBench, about 3.3B tokens a month), against **$10** for Claude Sonnet 5.5 at list, about **15× cheaper per output token** for the same tier of work, and 30–61× against the frontier tier (Claude Opus 5.5 at $20, Claude Fable 5.2 and GPT-6.2 Astra at $40; list prices read December 3, 2026). On the box you own it is about $0.19.
- **Frontier class, about $4.90 per 1M output tokens on eight B200s and about $7.30 on eight H200s** (Amazon Ergo, released December 1, 2026; the node is about $34,700 or about $18,700 a month on the reference lane), against $20 for Claude Opus 5.5 and $40 for Claude Fable 5.2 and GPT-6.2 Astra. The eight-H200 figure is our estimate from the one published speed for that node.
- **The same month, billed by the token.** The flagship node's 3.3B tokens a month would cost about $33,000 at Sonnet 5.5 rates. The node is about $2,200 on the reference lane.
- **Use, not headcount, is the variable.** A GPU serves the sessions that are active at the same moment, not total users. One flagship card is sized for a team of twenty to thirty daily users, with about eight to twelve of them streaming answers at the same moment. The cloud bill does not move as a team adds people; it moves when the team outgrows its card, and the answer is a second card, or a higher class, on the same cloud, same tenancy, same architecture.

What each of the four classes costs to hold warm, how many people it is sized for and what a token costs on it, the published throughput figure behind each one, and the hosted rate card are on the **[Tokenomics page](https://flatclaw.org/tokenomics)**.

### Build recipes: a build for each model class, and what it costs

**[flatclaw.org/builds](https://flatclaw.org/builds/)** is the hardware companion to this section. For each of the four model classes it puts the machine a customer buys next to the cloud node that runs the same checkpoint:

- **Small class: Gemma 4 E4B.** A workstation with one 24 GB card, or one L4-class GPU in the cloud. It is the small model we serve in development.
- **Mid class: Gemma 3 12B.** A workstation with one 48 GB card, or one L40S-class GPU in the cloud, sized from the published weights.
- **Flagship class: Gemma 4 31B at FP8, 256K context.** One 96 GB card locally (an RTX PRO 6000 Blackwell workstation), or one H100 in the cloud. This is what tenants run today.
- **Frontier class: Amazon Ergo, 1.1 trillion parameters as a mixture of experts.** Eight H200-class or B200-class GPUs as one service in the cloud. Locally, eight 96 GB Blackwell workstation cards in one server, priced part by part, or the data-center server bought by quote. Assembled from the model card and the published SGLang and vLLM recipes.

Each hardware part carries its price and the date it was read. Cloud nodes carry the list price on the reference lane and dated estimates at the on-demand list price of Azure and AWS, read by a scheduled job from the providers' own price lists. Each class has a printable build sheet with the local and cloud versions side by side, and the recipes tab gives the configuration behind each class.

---

## Technology choices

- **Inference runtime: patched SGLang, four model classes.** Small and mid: a specialist model on one small or mid-size card. Flagship: Gemma 4 31B Dense, the best open-weight dense model in its class, on one card. Frontier: Amazon Ergo, a 1.1-trillion-parameter mixture of experts with 55B parameters active per token, under the Amazon Ergo Open-Weights License, on eight GPUs; its published recipes are SGLang on B200-class cards and vLLM on H200. Weights are pulled once onto a tenancy-local weights volume and served to the inference pod at boot via the in-project `weights-server`; pods only pull the ~18 GB SGLang image and stream weights over the project's internal network, so weights don't move per boot.
- **Silicon: one card sized to the class, or eight for the frontier class.** An L4-class card for the small class, an L40S-class card for the mid class, an NVIDIA H100 (80 GB, sm_90) for the flagship class, and eight H200-class or B200-class GPUs for the frontier class. Native FP8 hardware on Hopper and Blackwell, with no Marlin kernel fallback that breaks Gemma 4 31B's projection dims on Ampere. One H100 holds Gemma 4 31B FP8 (~33 GB) plus the KV cache with comfortable headroom; the eight-GPU node holds Ergo's 626 GB of 4-bit weights with room for the cache.
- **Scalable by design.** A model starts on the footprint of its class. The same architecture scales out: when a team outgrows its card the same model goes on a second card in the same tenancy, and the Portal and gateway layer scales independently of inference. Nothing in the design assumes a single GPU.
- **Substrate: the customer's cloud.** The reference lane is Northflank's managed H100 fleet, scripted end-to-end today; the same containers run on Azure (AKS, NC H100 v5), AWS (EKS, p5 / g6e), Google Cloud (GKE, A3) and on bare metal. The substrate schedules the GPU node and handles ingress, secrets and lifecycle. Customer signs up with the cloud directly; we never sit between them and the substrate.
- **Context: 256K on the flagship class, 1M on the frontier class.** Gemma 4 31B serves its full native window on one H100 at FP8. Amazon Ergo has a 1M-token window, and one conversation of that length takes about 32 GiB of FP8 cache on the eight-GPU node. SGLang's RadixAttention prefix cache does most of the work on conversational reuse.
- **Agent runtime: OpenClaw.** Self-hosted, tool-use native, actively maintained, comfortable with multi-step planning and long-running sessions. Enforces RBAC at every tool invocation.
- **Frontend: FlatClaw Portal.** Next.js 16 + React 19 + TypeScript + SQLite: Chat, Sessions, Files, Approvals, Scheduled tasks and Admin (users, tool access, services, inference setting, audit) over the gateway's WebSocket and the Portal's own API routes.
- **Auth: Auth.js credentials sign-in** (email + password) with the Portal's own roles; enterprise single sign-on when a tenant needs it (roadmap). Two distinct credential flows kept strictly separate: the sign-in identifies the user to FlatClaw; tool OAuth grants the agent access to the user's connected services (long-lived, encrypted, scoped per `(tenant, user, service)`).
- **Connectors: one MCP server per service, one process per user,** registered through the managed-MCP plugin contract (tool groups, role-denied groups, workspace skills, prompt sections, an approval executor). First-party servers live in `mcp/public/`; add-ons plug in from `mcp/private/` without touching the public tree.
- **Memory: OpenClaw's built-in per-agent memory engine.** Per-agent SQLite index (`~/.openclaw/memory/<agentId>.sqlite`) over each agent's `MEMORY.md` + `memory/*.md`. Keyword (BM25) search ships today and needs no external dependency; a starter `MEMORY.md` is seeded for every agent. No separate database to deploy, no separate failure domain.
- **Deploy: one tenancy, any cloud.** One tenancy per customer — a Northflank project, an Azure resource group, an AWS account, a Google Cloud project, or an on-prem cluster — holds Portal, gateway(s), Inference (GPU) and the weights-server. The substrate handles ingress, TLS, DNS, observability, secrets, GPU scheduling, and lifecycle. No second cloud, no cross-cloud plumbing.
- **One image, every tenant.** [`ghcr.io/skytruax/flatclaw-inference:latest`](https://github.com/skytruax/FlatClaw/pkgs/container/flatclaw-inference) is public on GHCR. Every FlatClaw deployment — every customer's tenant project — pulls this same ~18 GB image. The SGLang base + entrypoint is universal; per-tenant differences live entirely on the weights volume (model files, tenant state) and in the tenancy's secrets. Anyone can pull and audit it directly. The pattern is reusable for every model class and for the voice and retrieval models that come later — same image, additional model directories on the volume.
- **Voice and knowledge search** *(roadmap, v0.6).* Voice agents on the customer's own lines and cited search over the tenant's documents are the next two families; both ride on the same rule books, approvals and audit trail as everything else, and both stage their models onto the tenancy weights volume like Gemma.

Every dependency is MIT / Apache / BSD compatible.

---

## Data locality is mechanically provable

The privacy story is not a marketing claim. It is a test you can run yourself.

1. Provision a tenant in your own cloud tenancy — Azure, AWS, Google Cloud, Northflank, or your own hardware.
2. Exercise the shipped features end-to-end (chat, per-agent memory, MCP services — Google / Jira — approval-gated actions, scheduled-task fire, GPU cold-boot). As more land (channels, voice agents, knowledge search), each is added to this test loop.
3. Run `tcpdump` on the tenancy's egress for the full session.
4. Confirm zero packets to Anthropic, OpenAI, Google AI (the hosted Gemini/Vertex APIs), Hugging Face at runtime, ElevenLabs, Chroma Cloud, or any third-party inference endpoint. Only expected egress: services the user explicitly connected via OAuth (Gmail, Drive, scrape targets). Inference traffic stays inside the tenancy — Portal → Gateway → Inference (GPU) is all internal network. Kaggle is accessed only at the one-time weight-staging step, never at runtime.

This check runs mechanically on every release. It is the promise the project exists to keep.

---

## RBAC / tool access

FlatClaw leans entirely on OpenClaw's **built-in tool policy** — there's no custom gate to trust. Both layers are expressed as the agent's native `agents.list[<agentId>].tools.deny`, which the gateway applies *before the model sees its roster* (deny wins; denied tools are filtered out, not runtime-intercepted):

1. **Cross-user isolation (always on).** The portal computes per-agent deny-globs so each agent only ever sees its own per-user MCP servers; another user's `google-…__*` / `jira-…__*` tools are stripped from the roster before the model sees them.
2. **Per-user Tool Access (admin).** The Admin → Users → **Tool access** panel lists every tool the user's agent can use — built-in/plugin groups (read live from the gateway's `tools.catalog`) and each connected MCP service's tools (Gmail, Calendar, Jira, …), grouped and collapsible — as allow/deny toggles. Unchecking a tool writes its id into that agent's `tools.deny`; the gateway drops it from the roster on the next turn.

Underneath both, per-user **capability tokens** scoped `(tenant, user, service)` remain the data-access boundary — a user's MCP server can only reach that user's data regardless of which tools are exposed.

**Shared mode vs. per-user mode.** In the default shared mode all agents share one gateway process and one operating-system account, so the boundaries above are OpenClaw's policy layer, not the kernel: an agent that runs an arbitrary shell command can reach files that belong to other users' agents on the same host — use shared mode for a team that already shares a workspace. In per-user mode (v0.4.0, `FLATCLAW_GATEWAY_MODE=per-user`) each user's agent runs in its own gateway under its own system account in a private state directory, with the Portal's secrets and anything credential-shaped filtered from that gateway's environment, so another user's workspace, agent state and gateway token are denied by the operating system rather than hidden.

On top of tool visibility sits the **human approval engine**: approval-gated tools (outbound mail, destructive or exposing actions; operator-configurable per service) run their handler against a compose-mode API client — reads pass through, and the first mutating REST call is captured instead of sent. The captured request (method + URL + body, never credentials) surfaces as a pending card in the Portal approvals queue; on approve, the portal replays it with the requesting user's own vaulted credentials, guarded to that user's own workspace/API hosts. On deny, nothing executes. Both outcomes are recorded in the audit log with the approver's identity.

Nothing custom to install or enable: it's the gateway's own enforcement, configured from the portal.

## Pull and audit the inference image

The image is public on GHCR with no weights baked in — pull and inspect it directly:

```bash
docker pull ghcr.io/skytruax/flatclaw-inference:latest
docker inspect ghcr.io/skytruax/flatclaw-inference:latest    # labels, entrypoint, env
docker history --no-trunc ghcr.io/skytruax/flatclaw-inference:latest  # every layer
```

It is the SGLang base plus a single `entrypoint.sh` layer, built registry-to-registry by [`publish-inference.yml`](.github/workflows/publish-inference.yml) via `crane mutate`. Model weights are **not** in the image — they load at runtime from the per-tenant weights volume. So the same image is byte-identical across every tenant and every cloud; per-tenant differences live only on the volume and in the tenancy's secrets.

## Repository layout

| Path | What it is |
|---|---|
| [`portal/`](portal/) | FlatClaw Portal — Next.js 16 + React 19 admin + user surface, chat + fleet + approvals + cron + MCP services + Docs + Memory. |
| [`mcp/public/`](mcp/public/) | First-party Model Context Protocol servers — `google`, `jira`, `caldav` (the mailbox server) and `cpanel` (third-party code under the ISC license, see its `VENDORED.md`). One self-contained package per service; per-user, per-`(tenant, user, service)` credentials. Private add-on services live in `mcp/private/` (gitignored) and self-register through the same plugin contract. |
| [`flatcode/`](flatcode/) | FlatCode, the coding agent for VS Code: the thin layer on Kilo Code, the build from source for eight platforms, the tests in a real VS Code, and the design of the FlatClaw side ([architecture](flatcode/ARCHITECTURE.md), [contract](flatcode/CONTRACT.md)). |
| [`flatcoworker/`](flatcoworker/) | Desktop workspace, direct providers, managed connections, packaging scripts and tests. |
| [`web/`](web/) | flatclaw.org informational site — Next.js static export. `web/data/builds.json` is the source of the [Build recipes](https://flatclaw.org/builds/) section; `web/scripts/price-watch.mjs` reads the Newegg prices it links, `web/scripts/build-sheets.mjs` renders the PDF build sheets. |
| [`infra/inference/`](infra/inference/) | Inference service — Dockerfile (SGLang base), entrypoint, the reference-lane (Northflank) service manifest, and the stager-job recipe for one-time per-tenant weight staging onto the weights volume. |
| [`infra/scripts/`](infra/scripts/) | Inference and tenant lifecycle: `provision-tenant.sh` (a tenant from a tenant file), `control-deploy.sh`, `inference-up.sh` / `inference-down.sh` (a tenant's model server, with no public port), `prod-up.sh` / `prod-down.sh` (the developer lane, through a port forward) and `install-openclaw.sh`. `destroy-tenant.sh` is a stub (see Roadmap). |
| [`branding/`](branding/) | FlatClaw brand kit: `BRAND.md` (child-brand guide), `flatclaw-brand.css` (tokens + classes), the wordmark (`wordmark.svg`, `wordmark-white.svg`), the Kirk \| FlatClaw lockup (`kirk-flatclaw-lockup.svg`, `-white.svg`), the demo poster, and attribution (`NOTICE.md`). |
| [`.github/workflows/publish-inference.yml`](.github/workflows/publish-inference.yml) | GitHub Actions pipeline that republishes `ghcr.io/skytruax/flatclaw-inference:latest` on changes to `Dockerfile` or `entrypoint.sh`. |
| [`SECURITY.md`](SECURITY.md) | Vulnerability reporting policy. |

---

## Verification

Every release ships with end-to-end tests for the features in scope. Tests grow as features land, never the other way around — silent hangs and feature claims without verification are release blockers.

**v0.4.10 evaluation checks:** On Linux, the packaged Kilo desktop opened and the bundled CLI streamed a reply from a local fixture through the relay. Tests also check source parity, the Synthetic model catalog, profile isolation, loss of access on revocation, Windows command handling and icon generation. These checks do not establish native Windows or macOS support or test a paid provider.

**v0.4.9 desktop checks:** The packaged Linux app was tested against a local compatible API and a test Portal. Tests cover blank startup, file selection, disconnection and switching providers. Provider request tests use synthetic responses rather than paid API calls. The four ZIPs have matching application payloads and individual checksums. Native installation on macOS and Windows remains unverified.

**v0.4.7 verifies:**
- FlatCode: packages for five platforms built from source at a pinned commit and checked (identity, licenses, no secrets, an engine for the right processor); 39 checks in a real VS Code on Linux without internet, among them that no address outside VS Code's own is asked for, that the agent's shell cannot find the server key, and that nothing is shared with a Kilo Code on the same computer; a new user's way and a provider of one's own on Windows (x64 and ARM), on a Mac with an Apple chip and on Linux on ARM
- Inference settings: a login saved by the runtime is removed before a new endpoint is written and at every start, so that it never reaches the new address; unit tests for both and for the settings of the image model
- Chat: a message longer than the gateway's limit for the history is fetched whole; a hosted model that always reasons gets a second try at a title
- Inference image build pipeline: GitHub Actions republishes `:latest` on every change to `Dockerfile` or `entrypoint.sh`
- License + data-locality smoke: image manifest + LICENSE files match what the README claims
- MCP service round-trip: Google / Jira tool call through the Portal with per-user credentials
- Mailbox and cPanel servers: each builds from a clean install, starts, and lists its tools
- Tenant provisioning: `infra/scripts/provision-tenant.sh` created a tenant from nothing (project, weights, control service, model server), and the model server booted from its own project's weights server
- Developer lane: `infra/scripts/prod-up.sh` started a tenant's model server, reached it through the Northflank CLI's port forward with no public address, and registered it with a local gateway; `portal/scripts/real-model-check.ts` then passed through it, five turns with Tool Search off and five with it on; `prod-down.sh` unregistered it and paused the GPU
- RBAC / tool access: a tool denied for a user in the admin Tool Access panel is written to the agent's native `tools.deny` and filtered from its roster — verified end-to-end on a live model turn (denied → the model has no such tool; re-enabled → it returns), and via `portal/scripts/verify-tool-access.ts`
- Approval gating: an approval-gated tool (e.g. `gmail_send`) returns `PENDING_HUMAN_APPROVAL` with the composed request instead of executing; the roster advertises it as HUMAN-APPROVAL GATED; approve replays it with the user's own credentials and passes the approver's name to the service's executor; a failed replay leaves the item pending with the error shown; deny executes nothing
- OpenClaw pin: the `portal` unit suite (`npm test` — agent tool policy, tenant baseline, gateway config, device identity, stream events, chat commands, tool-call wrapper, inference settings) plus the live gateway contract probe (`portal/scripts/gateway-contract-probe.ts`) against the pinned runtime (2026.12.1) on every bump, with Tool Search off and on
- Per-user gateways: `portal/scripts/per-user-gateways-check.ts` — one gateway per user under its own account, another user's state denied by the operating system, the Portal's secrets absent from every gateway's environment, migration over and back
- Chat run lifecycle: a message sent mid-run is queued and delivered after the run ends; no tool call is dropped (browser-driven check)
- Real model: `portal/scripts/real-model-check.ts` runs a new agent's first message, an MCP tool call, a search across a 151-tool catalog, a shell command and a plain reply on the flagship model, with Tool Search off and on. It is the check that shows how the model reads a new OpenClaw's prompt
- Control image: `infra/control/Dockerfile` builds from this repository alone, and the build's list of MCP entry points matches the servers present

**Roadmap (added as features land):**
- Rule books: a limit changed in the file changes the agent's decision on the next turn; a request routed by role reaches the right approver and nowhere else (v0.5)
- Connectors: every first-party connector's consequential action composes and parks, never executes, and its approval replays with the user's own credentials (v0.5)
- Channels: a storefront chat conversation ends as a case in the CRM with the transcript attached (v0.5)
- Voice: a call on the customer's own line ends the same way, with the recording reference (v0.6)
- GPU cold-boot timing under 90s

---

## Roadmap

### v0.2.0 (shipped)

- **Live inference** — Gemma 4 31B-IT FP8 on a dedicated H100 at 256K context, via patched SGLang + the weights-server cold-boot pattern, with one-command lane scripts.
- **First MCP services** with per-`(tenant, user, service)` credentials and a generic per-service credential vault; matured Portal (SSE chat, sessions, file explorer, services panel, Admin); **per-user Tool Access** on OpenClaw's native `tools.deny` over always-on cross-user isolation.

### v0.3.0 (shipped)

- **Human approval engine** — consequential MCP tools are composed, never executed: `PENDING_HUMAN_APPROVAL` envelope → Portal approvals queue → human sign-off → the portal replays the exact request with the requesting user's own credentials (workspace/host-guarded). Operator-configurable per service (`FLATCLAW_JIRA_APPROVAL_TOOLS`, `FLATCLAW_GOOGLE_APPROVAL_TOOLS`).
- **Public/private MCP split** — the repo ships `mcp/public/` (Google, Jira, mailbox, cPanel); private add-on connectors live in `mcp/private/` (gitignored) and self-register through the same plugin registry, so a tenant's add-ons never touch the public tree.
- **OpenClaw 2026.7.1** — runtime pin bumped and re-verified (tool-name contract, deny-glob pipeline, live deny round-trip); Portal approvals panel + per-service admin visibility controls.

### v0.4.0 (shipped)

- **OpenClaw 2026.9.8 and Node 24** — the Portal connects to the gateway as a backend client with its own device identity, replacing the retired token-only Control UI handshake. Gateway config goes through one read-modify-write path on the keyed agent roster. A tenant baseline pins the gateway settings that multi-user isolation depends on, decides every built-in tool by name, and loads only an allowlisted set of plugins, so a new upstream default, tool or plugin cannot reach agents unreviewed. Chat text from Portal users is never interpreted as gateway owner commands, and the browser event stream is filtered per agent. A live gateway contract probe (a stand-in model records what each agent is actually offered; no GPU needed) gates every pin bump alongside the unit tests. Upgrading an existing install migrates OpenClaw's state one way (`openclaw doctor --fix`), so back up `~/.openclaw` first.
- **One gateway per user** — an opt-in mode (`FLATCLAW_GATEWAY_MODE=per-user`) in which the Portal runs one OpenClaw gateway per user, each under its own system account, state directory, port and token: created when the admin adds the user, supervised by the Portal (started at boot, restarted with backoff, stopped cleanly, removed), its environment stripped of the Portal's secrets and anything credential-shaped, and wired to the inference endpoint from one setting in the Portal instead of a platform secret and a redeploy. Verified against real OpenClaw 2026.9.8 gateways, with a migration that carries a shared-gateway install over and back. Costs 1 to 1.2 GB of RAM per user.
- **Portal** — approvals card with the request's facts, the tool's reasons and replay errors in place; the approver's name passed to the service executor; sessions named by the model; mid-run messages queued instead of injected (no dropped tool calls); the agent's skills folder hidden from the Files tab; one public-origin helper for every redirect behind a reverse proxy.
- **Managed-MCP plugin contract** — a service plugin declares its tool groups, which groups a role may not use, the skills it seeds into a connected workspace, the prompt sections it contributes, extra environment for its server, and the executor the approvals queue calls on approve; the Portal re-seeds role-derived tool denies on every connect and disconnect.

### v0.4.1 (shipped)

- **OpenClaw 2026.12.1.** The tenant baseline is carried forward to the new runtime. Three built-in tools the release adds are decided before they reach an agent. The Skill Workshop, now a plugin, stays pinned off for learning on its own. The heartbeat became an ordinary scheduled job upstream: a new agent gets none, and the job an upgrade leaves on an existing agent stays disabled and out of the user's task list. Tool Search's control for running a tool was renamed upstream; the Portal reads both names, so older conversations still open.
- **First message answered.** OpenClaw seeds a new workspace with a first-run ritual in which the agent asks who it is. On the new runtime the model performed it instead of answering a new user's first message. A tenant agent is given its identity by the Portal, so the ritual is off.
- **A control-plane build in the public repository.** `infra/control/Dockerfile` builds the Portal, the gateway and every MCP server the repository holds into one image, on Node 24.22.3. A build step finds the servers and writes their entry points, replacing a hand-kept list. A deployment adds its own image extras without editing the Dockerfile.
- **Deploy scripts driven by one tenant file.** `control-deploy.sh` builds and rolls out a commit, `inference-up.sh` and `inference-down.sh` start and stop the model server with no public port. They sign in with an API token or the Northflank CLI's saved sign-in, check that the sign-in can see the project before changing anything, and stop on an API error.

### v0.4.2 (shipped)

- **A tenant from one command.** `infra/scripts/provision-tenant.sh` creates a tenant on Northflank from a tenant file: the project, a weights volume and its server, generated secrets, the control service with its data volume, the build and its rollout, and the model server with no public port. Every step looks first and creates only what is missing, so it can be run again, and it deletes nothing. Secrets go on the control service's own environment, never in a group that every service in the project would inherit.
- **Weights fetched with retries.** The weights server copies the model itself on its first start, and the model server fetches from it at boot by its internal name, with every request retried. The model server no longer installs a download tool at boot.
- **Two more connectors ship as servers.** The mailbox server (CalDAV, CardDAV, IMAP, SMTP) and the cPanel server join Google and Jira in `mcp/public/`. Their Portal plugins shipped in v0.4.0 without them. The cPanel server is third-party code under the ISC license.
- **Four model classes, and a build for each.** Small, mid, flagship and frontier, as the Managed Service Subscription has them. The builds page carries a machine to buy and a cloud node for each class, hardware prices with the date they were read, and estimates at the on-demand list prices of Azure and AWS read from the providers' own price lists.
- **Amazon Ergo is the frontier model.** It replaces GLM-5.2. Its weights as released are 626 GB, so the frontier footprint is eight H200-class or B200-class GPUs.

### v0.4.10 (source-only evaluation)

- Build [FlatCoworker Eval](#flatcoworker-eval) locally with Kilo Desktop and its bundled CLI. No changes to the standalone preview downloads.

### v0.4.9 (desktop prerelease)

- FlatCoworker 0.2.0 opens to an empty chat with direct provider options and local text attachments. No demo content is bundled.

### v0.4.8 (desktop prerelease)

- FlatCoworker 0.1.0 for macOS and Windows, with an offline bid comparison and editable prompts for managed workspaces. Distribution is limited to unsigned ZIPs for testing.

### v0.4.7 (shipped)

- **FlatCode, the coding agent for VS Code, as a preview.** It reads and changes the files of a project, runs commands, shows each change as a comparison, and runs several jobs side by side. It works with any model provider and with any server that has an OpenAI-compatible address, has no account and no usage reporting, and comes as a package for Windows, macOS on Apple chips, and Linux. It is built from Kilo Code (MIT) with a thin layer, from source, by the scripts in `flatcode/`. FlatClaw is one of its providers; the server side of that is next.
- **A model for images.** The inference setting can name a second model on the same endpoint that reads images, for a main model that reads only text. The gateway sends it the picture and gives the main model its description.
- **The longest answer is a setting** of each model, 8,192 tokens unless it is set.
- **No old login sent to a new endpoint.** The runtime prefers a login saved in its own store over the key in its configuration, so after a change of provider the previous provider's key went to the new address. The Portal now removes saved logins for its provider before it writes an endpoint, and at every start. If you have changed the inference endpoint of a running deployment, replace the key of the previous provider.
- **Long answers are shown whole.** The gateway shortens messages over 8,000 characters in the history it returns; the Portal fetches the whole message. Hosted models that always reason now give session titles, and a new chat no longer leaves an empty second session beside it.
- **The control image builds every time.** The Portal's build opened one database file from several workers, and about half of the clean builds failed with "database is locked".

### v0.4.6


- **A local build with a price for the frontier class.** The builds page and the Amazon Ergo build sheet now open on eight 96 GB Blackwell workstation cards in one 4U server, priced part by part with the date each price was read: about $179,000 at the prices read October 14, 2026. Ergo's 4-bit weights are 626 GB, about 74 GiB on each card in SGLang's eight-GPU layout. Six of these cards hold 576 GB, less than the weights, so eight is the smallest count. The data-center server bought by quote and the two-station recipe stay on the page as the other local options.
- **The control image builds again from a clean install.** The version of the calendar library that the mailbox server pinned, `node-ical` 0.20.1, is no longer on the npm registry, so the image build stopped at that server. It now uses `node-ical` 0.22.1, which reads calendars the same way and no longer brings in `axios`, `moment-timezone` or `uuid`.

### v0.4.5

- **Tokenomics for all four classes.** The tokenomics page gives the aggregate output, the tokens a month and the cost per million output tokens for the small, mid, flagship and frontier classes. Each rests on a published throughput figure, named with its source, and each class is set against the hosted rate card read on December 3, 2026.
- **Amazon Ergo beside Claude, Kimi and GLM.** One chart of all nine public benchmarks in the table Amazon published with the model, with no row left out.
- **Live prices for parts.** Each named part on the builds page links to today's prices, beside the dated price a person read.
- **The developer lane has no public endpoint.** `prod-up.sh` starts the tenant's own model server, reaches it through the Northflank CLI's port forward and registers that address with the local gateway. `dev-up.sh` and `dev-down.sh` are gone.

### v0.4.4

- **People at the same moment, as numbers.** Each model class states how many people it is sized for at the same moment: about 20 to 40 customer conversations on the small class, 16 to 24 people on the mid class, 8 to 12 on the flagship, and 30 to 60 on eight B200s (10 to 20 on eight H200s) for the frontier class. They are planning estimates, and the tokenomics page gives the published serving figures behind the frontier ones.

### v0.4.3

- **What each model class is for, and for how many people.** The builds page opens with the role of each of the four classes, three things it is built for, the number of people it is sized for at the same moment and one example. Each build and build sheet carries the same lines, and the tokenomics page has all four classes side by side with their monthly cloud bill.
- **The flagship model's two tenant switches** are named in the tenant file example: tools offered to the model by name, and no sub-agent tools.
- **`control-deploy.sh` stops on a failed build** instead of waiting out its limit.

### v0.5 (next) — agents that run a process, with people in the loop

- **Rule books as files.** Limits, escalation rules and audit requirements written by the business in a file the agent reads, applied as code by any connector: inside the limits the agent acts, above them it composes the exact action and parks it. Proven this quarter on a customer-service agent that refunds inside limits, escalates with the customer's callback details, and writes every conversation back to the CRM with the transcript. v0.5 makes the rule-book format and its evaluator a platform feature every connector can declare.
- **Approvals as the operating console.** Requests routed to approvers by role, not only to the requester; each card shows the facts, the tool's reasons and how to reach the person affected; decisions and the approver's identity written back into the system of record; a weekly view of what the agents handled, resolved alone, or escalated.
- **First-party connectors through the plugin contract.** Commerce and CRM (Shopify, Dynamics 365) and estimating from marked-up drawings, alongside Google, Jira, the mailbox server and cPanel, which ship today. The approval queue extended to the mailbox and cPanel servers. The contract (tool groups, role-denied groups, workspace skills, prompt sections, approval executor) documented so partners ship their own add-ons without touching the public tree.
- **Channels.** The agent where the customer already is: a chat widget on the storefront that runs the same rule book, email in and out, Slack or Teams for internal agents. Every channel ends in the same case record.
- **Scheduled agents and reports.** Daily and weekly digests, the report that writes itself across several ERPs, exceptions raised to a person; run by the gateway's own scheduler and shown in the Portal.
- **FlatCode managed by FlatClaw.** An administrator switches FlatCode on for a person, chooses their models, connections, rules and limits in the pages that set up their agent, and gives them one key per device. Provider keys and system credentials stay on the server, and what would be sent, shared or deleted in another system waits for approval.
- **Model classes per tenant.** Small, mid, flagship (one H100-class card: Gemma 4 31B at FP8) and frontier (eight GPUs, a mixture-of-experts model) served by the same platform, chosen per job and swappable without touching agents; Tool Search for tenants with large tool rosters. Build sheets for the local and cloud versions of each class live on [flatclaw.org/builds](https://flatclaw.org/builds/).

### v0.6 and later

- **Voice agents on the customer's own lines** (intake, booking, after hours), built on the same rule books, approvals and case records.
- **Knowledge search with walls in it**: cited answers over the tenant's documents, each user seeing only what their role may read.
- **Managed provisioning** on the Azure, AWS and Google Cloud lanes with implementation partners; backup and restore of agent state; rehearsed upgrades gated by the contract probe.
- **Enterprise sign-in** (Okta, Entra ID, Google Workspace) when a tenant needs it.

- **Retired from the roadmap:** the April component list (RAGFlow as a named service, bge-m3, Scrapling, VoxCPM2, ComfyUI + SDXL, cascade routing, TurboQuant 1M-token context, shared-GPU tiers, a skills studio). The families they served are above, described by what customers get rather than by component; the components come back only when a family needs them.


---

## License

**Kilo Desktop and modifications to it**: Copyright 2026-present Anaconda, Inc. The [Open Core Ventures Source Available License v1.0](flatcoworker/kilo-eval/LICENSE.md) permits modification, testing and publication of modifications. Anaconda retains all right, title and interest in the modifications. Production use requires a valid commercial agreement. FlatClaw's Apache license does not relicense Kilo Desktop or modifications to it. Third-party components retain their original terms.

**FlatClaw itself**: Apache 2.0. See [`LICENSE`](LICENSE). Read, audit, fork, run, modify, redistribute — explicit patent grant included. OSI-approved.

**FlatClaw Portal**, **`mcp/` services**, **`web/`**, and **infra scripts**: Apache 2.0 (matching the root) unless otherwise noted in a subdirectory's own LICENSE.

**Inference image** ([`ghcr.io/skytruax/flatclaw-inference:latest`](https://github.com/skytruax/FlatClaw/pkgs/container/flatclaw-inference)): SGLang base + entrypoint only — no model weights. Apache 2.0. Public on GHCR — every FlatClaw deployment pulls this same image. Weights load at runtime from the tenancy-local weights volume, populated once by a stager job from Kaggle (`google/gemma-4/transformers/gemma-4-31b-it`) under Google's [Gemma Terms of Use](https://ai.google.dev/gemma/terms), redistributable per those terms with the accompanying license files preserved in the volume's `gemma-4-31b-it/` directory.
