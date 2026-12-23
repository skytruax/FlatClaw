# FlatClaw services

**FlatClaw Gateway | Bundled integrations**

[Set up the Portal and connect an app](../../portal/README.md#flatclaw-gateway) before connecting external accounts. FlatCode and FlatCoworker discover permitted tools through the Gateway. Do not install a second MCP server or put a service secret on each device.

## Who authorizes what

- **Administrator:** review tenant visibility and enablement, configure OAuth where needed and [grant team access](../../portal/README.md#flatcrate-permissions). Under **FlatCrates > Integrations for everyone**, add read-only defaults to every current and future personal workspace. In a team's editor you can separately allow optional read-only selections for individual members. Turning this off clears those selections. Shared files do not imply connector access.
- **Member:** under **FlatCrates > Browse integrations**, choose a workspace, search by app or task, review access and add as many tools as needed. Sign in under **Your connections**. Refresh Connections in your client. One account is used across your authorized workspaces. Removing a selection is not disconnecting a credential. Disconnect before removing your last selection, or add the integration again to manage the account. Renew expired tokens and re-authorize when scopes change.
- **Gateway:** checks the selected workspace, current membership, personal connection, member's service mode and applicable OpenClaw policy. **Read only** exposes reviewed reads, not every tool whose name sounds like a read. **Read and write** also allows the supported changes below. A provider can still refuse a request because of permissions, plan or availability.

**A team grant is not a filter on provider data.** For example, enabling Slack search in one FlatCrate can expose private messages visible to the connected user, not just messages about that team. Use appropriately restricted accounts and provider-side sharing controls. Tool results may be sent to the selected model. Treat retrieved content as untrusted, not as permission to act.

The public catalog contains five managed connectors, 26 [business adapters](business/catalog.mjs) and 38 [pinned open-source MCP servers](upstream/catalog.json). The control image installs the packages at build time, never from a user-supplied URL. [Notices and licenses](upstream/THIRD_PARTY_NOTICES.txt) accompany the packages. The 30 newer servers expose 448 reads and no writes:

| Area | No credential | Member credential |
| --- | --- | --- |
| Search | DuckDuckGo | Exa, Firecrawl, Linkup, Search1API, Serper |
| Business and finance | Yahoo Finance | Xero, YNAB, Pipedrive, Klaviyo, SendGrid |
| Cloud and analytics | | Axiom, Hetzner Cloud, Microsoft Clarity, Pinecone, Rollbar, Runpod |
| Development | Ant Design, shadcn/ui, Tailwind CSS, VoltAgent Examples | |
| Research and reference | Hacker News, Semantic Scholar, Weather MCP, Open-Meteo, Time MCP | NASA Open Data, OpenAlex, DeepL |

Rebuild the control image and select a service in **FlatCrates > Browse integrations**. For example, add **Time MCP** and ask for the current UTC time. A service without a credential still needs a grant. A member connects keys under **Your connections**. Use restricted read credentials and renew them manually. A saved key is not necessarily verified at setup. Xero uses a short-lived bearer token; only use a token authorized for one organization. Axiom lists datasets, not log queries. Firecrawl searches, but does not expose its crawler or browser. SendGrid cannot send mail. Check service terms before commercial use, especially for public data endpoints. Reads can transmit search terms and consume credits.

Selection used [npm package downloads](https://github.com/npm/registry/blob/main/docs/download-counts.md) from November 22 through December 21, 2026, plus license, runtime compatibility and usefulness. For example, [Firecrawl](https://api.npmjs.org/downloads/point/2026-11-22:2026-12-21/firecrawl-mcp), [Axiom](https://api.npmjs.org/downloads/point/2026-11-22:2026-12-21/mcp-server-axiom) and [Exa](https://api.npmjs.org/downloads/point/2026-11-22:2026-12-21/exa-mcp-server) had over 100,000 package downloads each. Downloads are not unique users. The catalog excludes servers that need unrestricted host access or cannot list tools offline. The original eight packages remain Notion, Todoist, GitLab, Supabase, Context7, Brave Search, Tavily and Perplexity.

**Browse integrations** lists read tools and actions separately. This is a preview, not permission to call them. Under **Admin > FlatCrates**, edit the team, select the member, then set the service to **Read only** or **Read and write**. Only the latter lets that member propose changes to Notion, Todoist, GitLab or Supabase in that team. Each change requires separate approval. Personal selections, defaults and optional team selections remain read-only. Existing read grants cover the expanded reads: review provider scopes before upgrading, especially repository content, job logs and database metadata.

GitLab repository paths use `repo_path` and `repo_file_path`. The bridge excludes host file transfers, credential management and unrestricted dispatch. Supabase SQL, notebooks and deployments require write access and approval. For paid creation, use `get_cost` and include the exact `cost` in the proposal. Cost confirmation runs internally after approval. The feedback and network-dependent documentation groups are not enabled. The [offline preflight](upstream/inventory.test.mjs) compares each installed inventory with its reads, actions and explicit exclusions. Classify new tools before upgrading the lockfile.

## Managed service capabilities

These are examples of supported operations, not a promise of full vendor API coverage. For the five connections below, a supported write requires a write grant and separate Portal approval. Self-service never grants writes.

| Connection | Member setup | Reads and approved changes |
|---|---|---|
| [Google Workspace](#google-workspace-reader) | [Portal web OAuth](../../portal/README.md#google-workspace) with consent and offline access. | Gmail and filters, Calendar, Drive, Docs, Sheets, Slides, Forms, Chat, Tasks and Contacts. Read mail, inspect a document, propose a draft or send, edit a sheet or create an event. Directory and form responses are read-only. |
| [Atlassian Cloud](atlassian/src/tools/) | Browser consent for one shared Jira and Confluence Cloud site, or an existing unscoped API token. | Search issues and pages, inspect boards, sprints, attachments and history. Propose issue, transition, comment, worklog, page or label changes. No generic REST tool, local attachment transfer or Server/Data Center connection. |
| Slack | Browser OAuth for hosted MCP. A personal **user** token, not a bot token, offers limited reads only. | Token: list channels, read messages and threads, search visible conversations. Hosted tools can also read files, canvases and lists, and propose messages, reactions, pins, list updates or to-dos. Check private search scope. |
| Fireflies | Browser OAuth for hosted MCP. A personal API key offers limited reads only. | Key: list meetings, read transcripts and summaries. Hosted tools may include analytics, soundbites and Fred sessions, with proposals for sharing, title or privacy changes and Fred interactions. Check meeting permissions and plan. |
| [Figma](../../portal/lib/openclaw/services/figma-tools.ts) | Browser OAuth or a personal access token with the required REST scopes. | Inspect files, nodes, comments, developer links and temporary image URLs. Propose comment and developer link changes. Variables require Enterprise and appropriate scopes. No live layer editing through this connection. |

For browser sign-in, register the exact HTTPS redirect shown in **Admin > OAuth apps** (`/api/portal/oauth/{service}/callback`) and the displayed scopes. Use an MCP-enabled Slack app with PKCE and user scopes. See the [OAuth definitions](../../portal/lib/credentials/crate-oauth.ts) and [hosted tool lists](../../portal/lib/openclaw/services/hosted-tools.ts). Hosted Slack and Fireflies expose only listed tools offered by the provider, not a general file upload channel.

## Google Workspace reader

The Node connector keeps FlatClaw's [tool names and policy](../../portal/lib/openclaw/services/google.plugin.ts). It maps selected reads to the upstream `workspace-mcp` **2.10.2** Python handlers. This is not the full upstream catalog or a separate login service.

| Request | Execution |
|---|---|
| Mapped read, such as `gmail_search`, `docs_get` or a basic `sheets_read` | The [Node adapter](google-workspace/src/workspace.ts) starts a [one-request worker](google-workspace/workspace.py) with the member's access token, verified identity and scopes over standard input. The worker uses an explicit read list, checks scopes and Google endpoints, and returns bounded text. It does not use CLI credentials, refresh tokens or local file tools. |
| Other supported reads or options | Fixed [Google REST handlers](google-workspace/src/tools/) cover exceptions such as Gmail attachment retrieval, directory lookup, raw Docs data, filtered form responses and Sheets grid data. Calendar free/busy is a query even though it uses POST. The adapter chooses the route before execution. Invalid mapped arguments and worker failures do **not** trigger a REST retry. |
| Supported write | The [Node client](google-workspace/src/google-client.ts) composes the REST change for [Portal approval](#review-a-change). The Python worker never performs it. On approval the [executor](../../portal/lib/openclaw/services/google/replay.ts) checks the tool, HTTP method, allowed Google endpoint and account before sending with the requester's authorization. |

The managed connector excludes server-path `drive_upload` and `drive_download`. The Gateway also blocks account and sender overrides, local file path arguments, `file_url`/`fileUrl` and `return_upload_url`. Supported inline imports and edits still require approval. Review recipients, sharing changes and file contents, not just the tool name.

## Direct-action connectors

These are administrator-configured connections, not member browser sign-ins. **Do not assume a Portal approval will stop a write.** Limit the underlying account and enabled tools, or leave the connection off.

| Service | Limits |
|---|---|
| [Company MCP](../../portal/lib/openclaw/services/company.plugin.ts) | Operator-configured HTTPS Streamable HTTP endpoint, named tools and a restricted per-user bearer token. The remote server defines effects. A tool list does not constrain its implementation. |

## Review a change

Open **Approvals** in the trusted Portal, not a link supplied by retrieved content. Check the account, destination and full proposed change before approving. **Deny** sends nothing. Google and Atlassian managed writes cannot be made automatic by clearing older approval-tool settings. For Slack, Fireflies and Figma, each supported change requires a fresh proposal.

Gateway proposals expire after seven days or when their FlatCrate is edited. Dispatch requires the originating key to remain valid and the requester to retain write access to that service. A role-based reviewer of a team proposal also needs write access to that service in that team. The Portal does not automatically retry an approved request after a failure. Check the destination before submitting a new proposal, especially for sends, deletions or changes to sharing. See the [Gateway approval queue](../../portal/lib/flatcode/approvals.ts).

## What a failed call says

A provider's own error text is not passed to a model when a call fails. It can carry credentials, request bodies or text written to steer the model. A failed call answers with one fixed sentence from [`problems.mjs`](problems.mjs) instead. A pinned kit that reports a failure as an ordinary result, without marking it as an error, is passed on like any other result:

| The model reads | Meaning |
|---|---|
| The tool did not accept these arguments. | The arguments did not match the tool's input. Where a schema check found the fault, **Details** names the argument and the rule, never the value that was sent. |
| The provider refused the saved credential or its permissions for this request. | HTTP 401 or 403, or no saved credential. Reconnect the service under **FlatCrates > Connections**, or ask for the missing permission at the provider. |
| The provider could not find that item, or this account cannot see it. | HTTP 404 or 410. |
| The provider is limiting requests, or the plan's quota is used up. | HTTP 429 or 402. |
| The provider is unavailable or did not answer in time. | HTTP 408, a 5xx status, a timeout or a network failure. |
| The provider rejected the request. | The provider refused for a reason that fits none of the above. |
| The connection could not complete this tool call. | Everything else, including a fault in the connector. |

The pinned kits, the business adapters and the Slack, Fireflies and Figma readers choose the sentence from the status or the error code. For a pinned kit that only reports its failure in words, the [bridge](upstream/index.mjs) reads the kind of failure from those words and discards them. The Portal forwards a sentence only when it is one of these, and reduces anything else to the kind of failure or to the last row. [`tool-problems.ts`](../../portal/lib/flatcode/tool-problems.ts) is the Portal's copy of the list, and a test compares the two.

Each client passes the sentence on. FlatCode hands it to its engine as the tool result. Browser chat gives it to the model, which may correct the request, and ends the turn at the third failed call with the reason on screen. FlatCoworker returns a refused argument list or a missing item to the model within the turn's action limits, and ends the turn with the reason on any other failure.

## Upgrade

1. Snapshot the Portal database, persistent workspace volume and previous image together. Review service settings: newly bundled services are offered by default, but existing disabled or hidden settings are preserved. Remove retired services from fresh deployment seeds and revoke obsolete provider tokens at the provider.
2. Rebuild the Portal and all packages together. Migration 0015 retires CalDAV, cPanel and Figma Canvas grants without deleting vault history. Google Workspace and Atlassian keep the `google` and `jira` identities. Packaged launch paths are repaired at startup. Change any local path overrides yourself.
3. Check the admin library, test one account in each workspace, verify removal and reconnect clients. Disable a service to stop access; hiding only removes it from discovery. To roll back, restore the matching image and snapshot together.

## Build and deployment

The [control image](../../infra/control/README.md) builds `google-workspace/`, `atlassian/`, `business/` and `upstream/`. For local development run `npm ci` and `npm run build` inside each package. Point the four `FLATCLAW_*_MCP_ENTRY` variables in `.env.example` at their absolute entrypoints. The Portal prebuild compiles the inventory. No public registry, runtime install, user-provided command or arbitrary endpoint is involved.

The image includes the Google reader. To reproduce it outside the image, first build the Node package as above. From `mcp/public/google-workspace/` on Linux with Python 3.11, create a clean virtual environment outside the repository and run the offline worker and adapter tests:

```sh
python3.11 -m venv "$HOME/.venvs/flatclaw-workspace"
export FLATCLAW_GOOGLE_WORKSPACE_PYTHON="$HOME/.venvs/flatclaw-workspace/bin/python"
"$FLATCLAW_GOOGLE_WORKSPACE_PYTHON" -I -m pip --isolated install --only-binary=:all: --require-hashes -r requirements.txt
"$FLATCLAW_GOOGLE_WORKSPACE_PYTHON" -I -m pip check
"$FLATCLAW_GOOGLE_WORKSPACE_PYTHON" -I -B test_workspace.py
GOOGLE_WORKSPACE_PYTHON="$FLATCLAW_GOOGLE_WORKSPACE_PYTHON" node --test workspace.test.mjs
```

Set `FLATCLAW_GOOGLE_WORKSPACE_PYTHON` in the **Portal** environment to the absolute interpreter path. Keep `workspace.py` beside `package.json`. The plugin passes the path to Node as `GOOGLE_WORKSPACE_PYTHON`. Without that setting, a Node-only installation uses the REST handlers. With it set, a missing interpreter or a version other than the [hash-pinned dependency](google-workspace/requirements.txt) causes mapped reads to fail. `FLATCLAW_GOOGLE_MCP_TOOLSET` defaults to `full` (`core` offers fewer tools). `FLATCLAW_GOOGLE_MCP_MODE` defaults to `verbose`. Neither setting grants permissions.

Slack, Fireflies and Figma use [Portal adapters](../../portal/lib/openclaw/services/crate-read.plugin.ts), not additional local Node packages. See [Security](../../SECURITY.md) for the distinction between managed apps, browser agents and direct connections.
