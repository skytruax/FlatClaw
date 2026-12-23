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

**FlatClaw is an open-source Private AI Platform.** Run the Portal, OpenClaw agents and inference in your own cloud account or on your own hardware. Give people access to models, tools and shared files from the browser, VS Code or a native desktop app. You choose which services can receive data, including whether to use hosted inference.

## v0.4.17 release scope

**December 23, 2026, preview.** The Gateway includes 121 public integrations, web search and page reading. Teams can require human review for individual tools. FlatCoworker adds inline approval decisions and an isolated Linux desktop for one reply.

**Before upgrading:** [Migration 0016](portal/README.md#upgrade-and-migration) starts with team reviews off. Existing write grants can take effect immediately. Before restoring traffic, select sensitive, destructive or paid operations under **Admin > FlatCrates > Edit FlatCrate > Team tool reviews** and check whether to allow public web access.

| Component | Get started |
|---|---|
| **Portal 0.4.17 and FlatClaw Gateway** | [Upgrade the control service](portal/README.md#upgrade-and-migration), check [member permissions](portal/README.md#flatcrate-permissions) and review [service setup](portal/README.md#service-setup) and [built-in tools](portal/README.md#built-in-tools). |
| **FlatCoworker 0.3.7** | [Build the native desktop preview from source](flatcoworker/README.md#build-from-source). See [project tools by platform](flatcoworker/README.md#project-tools). Unsigned installers remain private. |
| **FlatCode for VS Code** | See the [VS Code guide](flatcode/README.md). Check the [VSIX version and SHA-256 for your platform](https://flatclaw.org/flatcode/#download) before installing. Use VS Code 1.105.1 or later. |

**First use:** start with a non-sensitive project and a read-only task. Check the model provider and workspace before sending files. Direct connections use the provider's own credentials, terms and billing, outside Gateway policies. Never paste a key into chat or disable operating system protections to run a preview.

## FlatClaw Gateway

FlatClaw Gateway is the **Portal API for managed chat**, not a model, a separate download or the OpenClaw runtime. The Gateway checks the member's assignments and current OpenClaw policy, then sends each model request directly to one configured Chat Completions endpoint. This does not open an OpenClaw chat. Provider and connector credentials stay on the server.

1. **Connect accounts once.** Sign in to your organization's Portal and open **Your apps and teams** (`/me/flatcrates`). Authorize the services you need under **Personal connections**. Managed clients use your account wherever allowed. There is no local MCP setup.
2. **Choose a client.** In the browser, open **Chat** (`/me/chat`) with your Portal sign-in. For FlatCode or FlatCoworker, choose **Device keys > New key** for each installation. Enter the Portal's HTTPS origin and the key shown once in the app's connection form. Revoke a lost key in the Portal to block its next request.
3. **Choose Personal or a FlatCrate.** Check your permissions under **My FlatCrates**. Members share uploads, not chats or credentials. A team does not isolate local files or limit a connected account to records about that team. Use provider-side access controls too.
4. **Check the starting model.** An administrator assigns models and stars one default per person. Switch among allowed models in the same project and chat. The next request may send earlier context, attachments and tool results to the new provider. To avoid carrying over the conversation, start a new chat and check project memory and attachments. There is no automatic provider failover.

**Check what can run automatically.** The Gateway enforces the member's grants, tool policy and any [human review rules](portal/README.md#human-approvals). An authorized operation can run immediately unless selected for review or held by the connector. Browser chat and FlatCoworker let you turn off automatic lookups before sending results to the model. Local file and computer permissions remain separate. [Compare service permissions](mcp/public/README.md).

**Keep local files separate from uploads.** Gateway browser chats last only in the tab. **Local files** persist in that browser profile, not in the server workspace. Attaching a file sends it to the model with the message. Uploading to a FlatCrate shares it with current and future members. **OpenClaw history** shows earlier agent conversations read-only for Gateway members.

[Administrator setup](portal/README.md#administrator-setup) | [API contract](flatcode/CONTRACT.md) | [Security and isolation](SECURITY.md)

## FlatCode: the coding agent, in VS Code

FlatCode reads and changes project files, runs commands and tests, and shows changes as comparisons. Agent Manager can run jobs in separate Git worktrees. Review edits and commands before allowing them.

![FlatCode in VS Code: at the left the agent explains what it did and shows the passing tests, at the right the changed files as a comparison](./web/public/flatcode/work.webp)

In VS Code, open **Extensions > Install from VSIX...** and select the package for your platform. Open FlatCode and choose **Connect to FlatClaw** or **Use my own provider**. For a managed project, switch teams from **FlatClaw Gateway** in the status bar. Save your work first: changing workspaces reloads the window, not the local project files.

| | |
|---|---|
| ![FlatCode shows the change it wants to make, with the buttons Allow once and Deny](./web/public/flatcode/asks.webp) | ![The Agent Manager with three jobs, each with the number of lines it has changed](./web/public/flatcode/agents.webp) |
| Review proposed changes before allowing them. | Run jobs in separate working copies of the repository. |

Optional **Local Code Search** uses Ollama and LanceDB without a Kilo sign-in. Enable indexing only for projects you intend to index. Embeddings are separate from the chat model; a remote embedding provider receives code fragments and search queries. FlatCode's optional project memory is local, separate from OpenClaw agent memory, and can supply context to later chats.

**Continue unfinished to-dos** in FlatCode 7.9.6 and later can send up to three follow-ups in the open chat if you opt in. Those turns can use credits and run tools under existing permissions. This is not an OpenClaw schedule and does not grant approvals. It excludes the optional local Claude Code integration, where the installed CLI supplies inference and FlatCode manages the conversation and tools.

FlatCode is a preview built from [Kilo Code](https://github.com/Kilo-Org/kilocode) (MIT). See the [FlatCode guide](flatcode/README.md) and [architecture](flatcode/ARCHITECTURE.md).

## FlatCoworker: shared files and company tools

In the [native desktop preview](flatcoworker/README.md), choose **Chat** without project files, open a local folder or select a FlatCrate under **Team Projects**. You can edit offline, use a direct provider or link a local folder alongside a team workspace. Local edits do not sync to the team.

While a reply is running, queue up to ten follow-ups per chat. **Stop**, interruptions and pending approvals pause the queue. These messages stay in memory, unlike scheduled tasks that run on the server. [Direct chat history and saved keys](flatcoworker/README.md#models-and-privacy) have separate storage rules.

With a tool-capable model, ask *Which deadlines in the team PDF are missing from my local notes?* File tools ask first by default. Review the location, operation and provider before allowing access. Reading an existing PDF uses [Poppler's `pdftotext`](flatcoworker/README.md#build-from-source) on your computer, without OCR. The extracted text can go to the model. Creating a PDF through the Gateway does not require Poppler. Save it locally, or use **Save to team** on a reply to publish a new Markdown or PDF document where permitted.

### FlatCoworker Eval

The [v0.4.10 evaluation](https://github.com/skytruax/FlatClaw/blob/v0.4.10/README.md#flatcoworker-eval) was a separate, source-only Kilo Desktop experiment. It is not the native app or a current installer. Its agent can run commands and change files. Use only disposable test data and review its [separate license](flatcoworker/kilo-eval/LICENSE.md).

---

## Cloud partners

The control service runs in the customer's tenancy. For self-hosted inference, the operator also selects the GPU capacity and stages the weights. The customer holds the cloud account and the bill.

| Lane | Tenancy | Status |
|---|---|---|
| **Northflank** | One project per tenant, managed H100 plans by the hour | **Reference lane.** In [`infra/scripts/`](infra/scripts/), `provision-tenant.sh` creates a tenant, `inference-up.sh` / `inference-down.sh` start and stop its model server, and `prod-up.sh` / `prod-down.sh` bring that model to a gateway on a development machine. |
| **Microsoft Azure** | A resource group in the customer's subscription — AKS or a single GPU VM (NC H100 v5 class), Entra ID sign-in, private endpoints; Fabric / Power BI hand-off when wanted | Delivered with an implementation partner using the same containers; one-command provisioning lane on the roadmap. |
| **Amazon Web Services** | An account and VPC the customer owns — EKS or a single GPU instance (p5 / g6e class), IAM + KMS, private VPC egress only | Delivered with an implementation partner; provisioning lane on the roadmap. |
| **Google Cloud** | A project the customer owns — GKE with A3 (H100) nodes or a single GPU VM, Workload Identity, VPC Service Controls | Delivered with an implementation partner; provisioning lane on the roadmap. |
| **Your own hardware** | Bare metal or a private Kubernetes cluster — an H100 or RTX PRO 6000-class card, the same containers | For data that cannot be in any cloud at all. |

See the [cloud partners](https://flatclaw.org/partners/) and [use case spotlights](https://flatclaw.org/use-cases/) for deployment options.

---

## What's in the box

The [control image](infra/control/README.md) bundles the Portal, OpenClaw **2026.12.1** on **Node 24**, and local MCP servers. Inference, hosted services and desktop clients are separate. See the [roadmap and release history](#roadmap) for earlier versions and planned work.

| Component | What it is |
|---|---|
| **FlatClaw Portal** | Next.js 16 + React 19 product surface — chat, agent fleet, approvals, cron scheduling, skills management, SSE-streamed tool use, plus FlatClaw-specific Docs and Memory panels and an Admin panel for owner-only RBAC management. |
| **FlatCode and FlatCoworker** *(previews)* | VS Code and native desktop clients with direct and managed connections. |
| **FlatClaw Gateway** *(preview)* | Portal routes for managed browser and device access, model selection, usage limits, built-in tools, connections, approvals and team files. |
| **OpenClaw runtime** | Agent sessions and transcripts, model and tool policy, multi-step planning, scheduling and memory. |
| **Inference service** | Patched SGLang serving the tenant's models inside its tenancy, in four classes. Small and mid: a specialist model on one L4-class or L40S-class GPU. Flagship: Gemma 4 31B Dense on one NVIDIA H100-class GPU (80 GB, sm_90, native FP8) at its native 256K context. Frontier: Amazon Ergo, a 1.1-trillion-parameter mixture of experts across eight H200-class or B200-class GPUs at 1M context. Model weights live on a tenancy-local volume served internally by the weights-server pod and are fetched at boot. |
| **Per-agent memory** | OpenClaw's built-in per-agent SQLite memory engine. Keyword (BM25) search over each agent's `MEMORY.md` and `memory/*.md`, indexed to `~/.openclaw/memory/<agentId>.sqlite`. A starter `MEMORY.md` is seeded into every agent on creation / sync / backfill; the agent maintains it across sessions. No separate memory service. Semantic recall arrives with knowledge search (v0.6). |
| **MCP service integrations** | Local servers, Portal adapters, hosted MCP tools and an optional Figma plugin. [Compare service capabilities, authorization and approvals](mcp/public/README.md). |
| **Knowledge search with walls in it** *(roadmap, v0.6)* | Cited answers over the tenant's own documents, where a user's search only ever sees what their role may read. Built on the same plugin contract as every other connector, so the approval and audit machinery applies to it unchanged. |
| **RBAC + per-user credentials** | OpenClaw agent policy, per-user service credentials in the Portal vault, and additional device, model and workspace checks for managed apps. [Isolation limits](SECURITY.md). |
| **Managed provisioning** *(roadmap, v0.6)* | Tenant lifecycle as a delivered service: on the Northflank lane `provision-tenant.sh` creates a tenant from a tenant file today and the lane scripts bring inference up and down; Azure, AWS and Google Cloud lanes follow with implementation partners. `destroy-tenant.sh` is an honest stub until then. |
| **Public inference image** | [`ghcr.io/skytruax/flatclaw-inference:latest`](https://github.com/skytruax/FlatClaw/pkgs/container/flatclaw-inference) contains the SGLang base and entrypoint, not model weights or tenant credentials. |

---

## Architecture

| Request | Route | What controls it |
|---|---|---|
| Gateway chat | Browser, FlatCode or FlatCoworker through the Portal to an assigned model | Portal session for the browser, device key for an app. Current agent policy, model grants and one optional weekly limit across clients. |
| Managed service call | Gateway to an authorized connector and the connected service | Member's account, selected workspace, available tools, service rules and applicable human approvals |
| Browser chat without Gateway access | Portal to OpenClaw to the configured inference service | Portal sign-in, OpenClaw sessions and agent policy |
| Scheduled task | Portal or managed FlatCoworker to the member's OpenClaw scheduler | Server-side agent configuration, not the active chat's project, model selection or local permissions |
| Direct desktop chat | App to a local or hosted provider | Local app settings and provider policy, not the Portal |

The Portal owns SQLite records for users, credentials, settings, managed access, usage, Gateway approvals and audit. The Linux control service stores this state and server workspace files on a persistent volume. OpenClaw owns its agent transcripts, scheduled jobs and per-agent memory. For private inference, SGLang can fetch the model at boot from the internal `weights-server` backed by a tenant-local volume.

**Existing operators:** stop writes and back up the control volume and matching secrets before upgrading. Migration `0015` adds catalog selections and retires three services. [Review permissions, expanded reads and provider scopes](portal/README.md#upgrade-and-migration) before restoring access.

---

## Cost and tokenomics

For self-hosted inference, the customer pays the cloud provider for the GPU footprint. Hosted APIs can bill separately. The Gateway's optional token limit controls usage, not pricing. The table shows estimates for each class on the reference lane (Northflank's published list prices, read December 3, 2026), held warm all month:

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

See the [Tokenomics page](https://flatclaw.org/tokenomics/) for throughput assumptions, capacity estimates and hosted price comparisons.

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
- **Auth:** Auth.js credentials sign-in identifies the Portal user, a device key authenticates a managed app, and each service connection authorizes the member's external account. These are separate grants.
- **Connectors:** the Portal registers service plugins for local MCP packages, hosted tools and built-in adapters. [The connector guide](mcp/public/README.md) lists where each runs and which actions require approval.
- **Memory: OpenClaw's built-in per-agent memory engine.** Per-agent SQLite index (`~/.openclaw/memory/<agentId>.sqlite`) over each agent's `MEMORY.md` + `memory/*.md`. Keyword (BM25) search ships today and needs no external dependency; a starter `MEMORY.md` is seeded for every agent. No separate database to deploy, no separate failure domain.
- **Deploy:** one tenancy per customer. The operator controls ingress, TLS, DNS, observability, secrets, GPU scheduling and lifecycle. Review each hosted model and external service separately.
- **Voice and knowledge search** *(roadmap, v0.6).* Voice agents on the customer's own lines and cited search over the tenant's documents are the next two families; both ride on the same rule books, approvals and audit trail as everything else, and both stage their models onto the tenancy weights volume like Gemma.

---

## Data locality

Self-hosting the Portal does not by itself keep requests inside the tenant. To keep managed inference private, grant **only** models on a verified internal endpoint. A hosted model receives the context sent to it. A service call sends arguments to that service, even when the model is private. Approvals, audit data, uploaded files and client history can also be sensitive.

Review network policy for **both** the control service and each workstation. Test Gateway chat in the browser and installed apps, OpenClaw chat and schedules, direct providers, indexing and permitted tools separately with synthetic data. Compare observed destinations to the expected list. Include model downloads, plugin setup and any external services when deciding what to allow.

---

## RBAC / tool access

OpenClaw uses the agent's native `tools.deny` to filter the roster before the model sees it:

1. **Cross-user isolation (always on).** The portal computes per-agent deny-globs so each agent only ever sees its own per-user MCP servers; another user's `google-…__*` / `jira-…__*` tools are stripped from the roster before the model sees them.
2. **Per-user Tool Access (admin).** In **Admin > Users > Tool access**, an administrator can restrict built-in and connected MCP tools. Unchecking a tool adds it to that agent's deny list. FlatCrate service modes are configured separately.

**Gateway clients**, including managed browser chat, have additional checks at discovery and use. The Gateway applies the member's grants in the selected FlatCrate, not the combined permissions of all their teams. A local prompt is not a server approval. See [service capabilities and exceptions](mcp/public/README.md).

**Shared mode vs. per-user mode.** By default all OpenClaw agents share an OS account. A shell command can reach other users' files. Use shared mode only for mutually trusted users. For OS separation, [migrate to per-user gateways](portal/README.md#upgrade-and-migration) and verify that they actually run as distinct Unix users. FlatCrates are not OS sandboxes.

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
| [`portal/`](portal/README.md) | Portal, FlatClaw Gateway, FlatCrates, admin and member setup, approvals and migrations. |
| [`mcp/public/`](mcp/public/README.md) | Public service packages, bundled upstream kits, Portal adapters and hosted tools. |
| [`flatcode/`](flatcode/README.md) | VS Code extension, [architecture](flatcode/ARCHITECTURE.md), [API contract](flatcode/CONTRACT.md), build scripts and checks. |
| [`flatcoworker/`](flatcoworker/README.md) | Native desktop client, projects, direct providers, managed workspaces and source build instructions. |
| [`web/`](web/) | flatclaw.org informational site — Next.js static export. `web/data/builds.json` is the source of the [Build recipes](https://flatclaw.org/builds/) section; `web/scripts/price-watch.mjs` reads the Newegg prices it links, `web/scripts/build-sheets.mjs` renders the PDF build sheets. |
| [`infra/inference/`](infra/inference/) | Inference service — Dockerfile (SGLang base), entrypoint, the reference-lane (Northflank) service manifest, and the stager-job recipe for one-time per-tenant weight staging onto the weights volume. |
| [`infra/scripts/`](infra/scripts/) | Inference and tenant lifecycle: `provision-tenant.sh` (a tenant from a tenant file), `control-deploy.sh`, `inference-up.sh` / `inference-down.sh` (a tenant's model server, with no public port), `prod-up.sh` / `prod-down.sh` (the developer lane, through a port forward) and `install-openclaw.sh`. `destroy-tenant.sh` is a stub (see Roadmap). |
| [`branding/`](branding/) | FlatClaw brand kit: `BRAND.md` (child-brand guide), `flatclaw-brand.css` (tokens + classes), the wordmark (`wordmark.svg`, `wordmark-white.svg`), the Kirk \| FlatClaw lockup (`kirk-flatclaw-lockup.svg`, `-white.svg`), the demo poster, and attribution (`NOTICE.md`). |
| [`.github/workflows/publish-inference.yml`](.github/workflows/publish-inference.yml) | GitHub Actions pipeline that republishes `ghcr.io/skytruax/flatclaw-inference:latest` on changes to `Dockerfile` or `entrypoint.sh`. |
| [`SECURITY.md`](SECURITY.md) | Vulnerability reporting policy. |

---

## Verification

For v0.4.17, follow the [Portal checks](portal/README.md#local-development), [FlatCode instructions](flatcode/README.md#build-it-yourself) and [native desktop guide](flatcoworker/README.md). Use disposable accounts and synthetic files. Test a permitted operation, a review hold and revoked access. Confirm that checking a request's status never repeats the action. Check the project tools offered by each system. Run the live sandbox test on both Apple silicon and Intel Macs before distributing a macOS build. A local fixture is not evidence of live provider or cross-platform support.

### Historical checks

These notes describe the indicated versions only, not the current release.

**v0.4.10 evaluation checks:** On Linux, the packaged Kilo desktop opened and the bundled CLI streamed a reply from a local fixture through the relay. Tests also check source parity, the Synthetic model catalog, profile isolation, loss of access on revocation, Windows command handling and icon generation. These checks do not establish native Windows or macOS support or test a paid provider.

**v0.4.9 desktop checks:** The packaged Linux app was tested against a local compatible API and a test Portal. Tests cover blank startup, file selection, disconnection and switching providers. Provider request tests use synthetic responses rather than paid API calls. The four ZIPs have matching application payloads and individual checksums. Native installation on macOS and Windows remains unverified.

**v0.4.7 checks:**
- FlatCode: packages for five platforms built from source at a pinned commit and checked (identity, licenses, no secrets, an engine for the right processor); 39 checks in a real VS Code on Linux without internet, among them that no address outside VS Code's own is asked for, that the agent's shell cannot find the server key, and that nothing is shared with a Kilo Code on the same computer; a new user's way and a provider of one's own on Windows (x64 and ARM), on a Mac with an Apple chip and on Linux on ARM
- Inference settings: a login saved by the runtime is removed before a new endpoint is written and at every start, so that it never reaches the new address; unit tests for both and for the settings of the image model
- Chat: a message longer than the gateway's limit for the history is fetched whole; a hosted model that always reasons gets a second try at a title
- Inference image build pipeline: GitHub Actions republishes `:latest` on every change to `Dockerfile` or `entrypoint.sh`
- License + data-locality smoke: image manifest + LICENSE files match what the README claims
- MCP service round-trip: Google / Jira tool call through the Portal with per-user credentials
- Run `npm test` in `mcp/public/upstream` after `npm ci` to compare each pinned kit against its reviewed tools and exclusions.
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

### v0.1.0 (shipped)

- Initial architecture and published inference image.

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

### v0.4.17 (this release)

- **Portal and Gateway** use per-member grants and optional team reviews for exact tools. The catalog covers 121 public integrations. Administrators can disable web search and page reading independently. Jira issue creation reports a validated issue link or distinguishes a known rejection from an uncertain result.
- **FlatCoworker 0.3.7 source preview** keeps local and team projects separate, shows tool activity and lets signed-in users decide held requests inline. On Linux, opt-in computer use can resume a private app within one reply without controlling the host desktop.
- **FlatCode** adds a project memory file or folder picker. Check the [download manifest](web/data/flatcode.json) for the package available on each platform.

### v0.4.16

- **Portal and Gateway** distinguish a token refresh from new consent, recover pending approvals when services are busy and report tool failures without passing provider messages to the model. Loading the Python interpreter has a separate time limit from running a calculation.
- **FlatCoworker 0.3.6 source preview** keeps local projects through temporary connection failures, protects existing Git worktree pointers on Linux and adds web search on Windows and macOS. Experimental macOS commands require the system sandbox. Windows commands remain off. Chrome and computer use are Linux only.
- **FlatCode 7.9.7 for Linux x64** keeps the optional checklist watch active through follow-ups and manual compaction. Install the new VSIX and reload VS Code.

### v0.4.15

- **Browse integrations** now lists 69 public services. The 38 pinned MCP servers offer 660 reads and 188 approval-required actions. All 448 new tools are read-only. Adding a service to the catalog does not assign it to anyone.
- **Gateway discovery** can queue a full catalog of lookups while keeping the limit of 32 active connections. Tool calls are never queued or replayed.

### v0.4.14

- **Browse integrations** covers 39 public services. Eight pinned kits expose 212 reads and 188 approval-required actions. Self-service and organization defaults remain read-only. Private tools never appear in the catalog.
- **Atlassian Cloud** adds browser authorization alongside existing API tokens. The Portal checks account changes during sign-in and during approval.
- **Desktop source** adds approval summaries and a shared private Portal sign-in. The published VSIX versions and their checksums have not changed.

### v0.4.13

- **Portal 0.4.13** brings FlatClaw Gateway to browser chat, with project-specific local files, service setup guidance, links to individual approvals and administrator controls for PDF creation, Python calculations, text counts and number summaries.
- **FlatCoworker 0.3.5** is a desktop source preview with separate file permissions, queued follow-ups and a private Portal sign-in window for approvals. The desktop and Portal share OpenClaw task management and run history.
- **FlatCode 7.9.6** adds opt-in recovery for unfinished checklists. See the [Kilo upgrade checklist](flatcode/UPSTREAM.md#upgrade-checklist) for the shared core and client-specific changes.

### v0.4.12 (member permissions)

- The Portal added [per-member permissions](portal/README.md#flatcrate-permissions) and [Google Workspace setup](portal/README.md#google-workspace). Selected Google reads use [workspace-mcp 2.10.2](mcp/public/README.md#google-workspace-reader). The [FlatCoworker 0.3.4 source preview](#flatcoworker-shared-files-and-company-tools) added local projects alongside teams and approved file reads in chat.

### v0.4.11 (Gateway preview)

- **FlatClaw Gateway preview.** The public Portal now includes managed app access, named models, a per-user default and reasoning policy, device keys, shared usage limits, FlatCrate workspaces and server-side approval checks. [Upgrade instructions](portal/README.md#upgrade-and-migration).
- **Personal connections.** Members connect once for both apps. Google Workspace and Atlassian Cloud gain more operations. Slack, Fireflies, Figma and the separately paired Canvas plugin have different authorization and tool requirements. [Service guide](mcp/public/README.md).
- **FlatCode 7.9.5** brought team selection and local code indexing to the VS Code preview. FlatCoworker 0.3.3 shipped as source only.

### v0.4.10 (source-only evaluation)

- Build [FlatCoworker Eval](#flatcoworker-eval) locally with Kilo Desktop and its bundled CLI. No changes to the standalone preview downloads.

### v0.4.9 (desktop prerelease)

- FlatCoworker 0.2.0 opens to an empty chat with direct provider options and local text attachments. No demo content is bundled.

### v0.4.8 (desktop prerelease)

- FlatCoworker 0.1.0 for macOS and Windows, with an offline bid comparison and editable prompts for managed workspaces. Distribution is limited to unsigned ZIPs for testing.

### v0.4.7 (shipped)

- **FlatCode, the coding agent for VS Code, as a preview.** It reads and changes the files of a project, runs commands, shows each change as a comparison, and runs several jobs side by side. It works with any model provider and with any server that has an OpenAI-compatible address, has no account and no usage reporting, and comes as a package for Windows, macOS on Apple chips, and Linux. It is built from Kilo Code (MIT) with a thin layer, from source, by the scripts in `flatcode/`. The provider list includes FlatClaw, but the v0.4.7 server does not include FlatClaw Gateway.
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
- **First-party connectors through the plugin contract.** Extend reviewed business integrations and document tool groups, workspace skills and approval executors so partners can ship add-ons independently.
- **Channels.** The agent where the customer already is: a chat widget on the storefront that runs the same rule book, email in and out, Slack or Teams for internal agents. Every channel ends in the same case record.
- **Scheduled agents and reports.** Daily and weekly digests, the report that writes itself across several ERPs, exceptions raised to a person; run by the gateway's own scheduler and shown in the Portal.
- **Model classes per tenant.** Small, mid, flagship (one H100-class card: Gemma 4 31B at FP8) and frontier (eight GPUs, a mixture-of-experts model) served by the same platform, chosen per job and swappable without touching agents; Tool Search for tenants with large tool rosters. Build sheets for the local and cloud versions of each class live on [flatclaw.org/builds](https://flatclaw.org/builds/).

### v0.6 and later

- **Voice agents on the customer's own lines** (intake, booking, after hours), built on the same rule books, approvals and case records.
- **Knowledge search with walls in it**: cited answers over the tenant's documents, each user seeing only what their role may read.
- **Managed provisioning** on the Azure, AWS and Google Cloud lanes with implementation partners; backup and restore of agent state; rehearsed upgrades gated by the contract probe.
- **Enterprise sign-in** (Okta, Entra ID, Google Workspace) when a tenant needs it.

- **Retired from the roadmap:** the April component list (RAGFlow as a named service, bge-m3, Scrapling, VoxCPM2, ComfyUI + SDXL, cascade routing, TurboQuant 1M-token context, shared-GPU tiers, a skills studio). The families they served are above, described by what customers get rather than by component; the components come back only when a family needs them.


---

## License

**FlatClaw itself**: Apache 2.0. See [`LICENSE`](LICENSE). Read, audit, fork, run, modify, redistribute — explicit patent grant included. OSI-approved.

**Kilo Desktop and modifications to it**: Copyright 2026-present Anaconda, Inc. The [Open Core Ventures Source Available License v1.0](flatcoworker/kilo-eval/LICENSE.md) permits modification, testing and publication of modifications. Anaconda retains all right, title and interest in the modifications. Production use requires a valid commercial agreement. FlatClaw's Apache license does not relicense Kilo Desktop or modifications to it. Third-party components retain their original terms.

**Portal, web, infrastructure and service packages:** the root license applies unless a component specifies different terms. See the package declarations for [Google](mcp/public/google/package.json), [Atlassian](mcp/public/jira/package.json) and [Mailbox](mcp/public/caldav/package.json), and the [cPanel ISC notice](mcp/public/cpanel/VENDORED.md).

**Inference image** ([GHCR](https://github.com/skytruax/FlatClaw/pkgs/container/flatclaw-inference)): SGLang base and entrypoint only. Model weights are not bundled. Check the license and redistribution terms for the specific model you stage.
