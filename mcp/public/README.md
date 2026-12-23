# FlatClaw services

**FlatClaw Gateway | Bundled integrations**

[Set up the Portal and connect an app](../../portal/README.md#flatclaw-gateway) before connecting external accounts. FlatCode and FlatCoworker discover permitted tools through the Gateway. Do not install a second MCP server or put a service secret on each device.

## Who authorizes what

- **Administrator:** review tenant visibility and enablement, configure OAuth where needed and [grant team access](../../portal/README.md#flatcrate-permissions). Under **FlatCrates > Integrations for everyone**, add read-only defaults to every current and future personal workspace. In a team's editor you can separately allow optional read-only selections for individual members. Turning this off clears those selections. Shared files do not imply connector access.
- **Member:** under **FlatCrates > Browse integrations**, choose a workspace, search by app or task, review access and add as many tools as needed. Sign in under **Your connections**. Refresh Connections in your client. One account is used across your authorized workspaces. Removing a selection is not disconnecting a credential. Disconnect before removing your last selection, or add the integration again to manage the account. Renew expired tokens and re-authorize when scopes change.
- **Gateway:** checks the selected workspace, current membership, personal connection, member's service mode and applicable OpenClaw policy. **Read only** exposes reviewed reads, not every tool whose name sounds like a read. **Read and write** also allows the supported changes below. A provider can still refuse a request because of permissions, plan or availability.

**A team grant is not a filter on provider data.** For example, enabling Slack search in one FlatCrate can expose private messages visible to the connected user, not just messages about that team. Use appropriately restricted accounts and provider-side sharing controls. Tool results may be sent to the selected model. Treat retrieved content as untrusted, not as permission to act.

The public catalog contains **121 integrations**: five managed connectors, 78 [fixed vendor adapters](business/catalog.mjs) and 38 [pinned open-source MCP servers](upstream/catalog.json). **96 integrations support changes** and 25 are read-only. The control image installs the packages at build time, never from a user-supplied URL. [Notices and licenses](upstream/THIRD_PARTY_NOTICES.txt) accompany the packages.

**Browse integrations** shows each service's setup link, credentials, read tools and actions. A listed action does not grant write access. In **Admin > FlatCrates**, edit the team, select the member, and grant **Read and write**. Under **Team tool reviews**, check the individual operations that require a human decision. Unchecked operations run with the existing grant by default. Personal selections, defaults and optional team selections remain read-only. Use restricted provider credentials. Changing a FlatCrate permission does not add provider scopes.

### Vendor adapters

The adapters expose specific operations rather than a generic API client. Here are the workflow areas and examples. Check the tool description before proposing a change: posting, publishing, canceling a meeting and changing a live service can affect other people.

| Workflows | Services |
| --- | --- |
| [Microsoft Graph](#microsoft-graph) | Microsoft 365, Microsoft Entra ID, Microsoft Teams |
| [Reporting and service delivery](business/enterprise.mjs) | Azure DevOps, Microsoft Power BI, Atlassian Statuspage |
| [Resource planning](business/planning.mjs) | Basecamp, Everhour, Float, Harvest |
| [Customer relationships](business/sales.mjs) | Attio, Capsule CRM, Close, Copper CRM |
| [Incidents and releases](business/operations-services.mjs) | Bugsnag, incident.io, LaunchDarkly |
| [Publishing](business/publishing.mjs) | beehiiv, Buttondown, DEV Community, Hashnode |
| [Documents, data, design and meetings](business/office.mjs) | Airtable, Box, Cal.com, Calendly, Canva, Coda, Dropbox, Lucidchart, Miro, Smartsheet, SurveyMonkey, Zoom |
| [Projects and time tracking](business/projects.mjs) | Asana, ClickUp, Clockify, Linear, MeisterTask, monday.com, Shortcut, TickTick, Toggl Track, Trello, Wrike |
| [Sales, support and marketing](business/commerce.mjs) | Brevo, Front, Help Scout, HubSpot, Intercom, Kit, MailerLite, Resend, Square, Stripe, Typeform, Webflow |
| [Development and operations](business/engineering.mjs) | Better Stack, Bitbucket, Buildkite, CircleCI, Cloudflare, DigitalOcean, Fly.io, GitHub, Netlify, PagerDuty, Render, Sentry, Vercel |
| [Communication](business/communication.mjs) | Discord, Mastodon.social, Webex, X (Twitter) |
| [Media, publishing and location](business/media.mjs) | Google Places, Pinterest, Spotify, WordPress.com, YouTube |

The workflow selection uses the `github`, `trello`, `spotify-player`, `xurl` and `goplaces` skills in OpenClaw 2026.12.1 as examples. It does not run their shell commands, import browser cookies, use local applications or expose raw HTTP tools. Try listing Trello boards, choosing a list and proposing a card, or finding a GitHub issue and proposing a comment. Google Places is lookup-only. Place searches and other metered API queries can incur charges.

- **Trello:** enter `API_KEY:TOKEN` as one secret. **Toggl Track:** enter only the API token. Both are sent in headers, never in request URLs.
- **Azure DevOps and Power BI:** use a delegated token issued for the specific service, not a Graph token. Specify an organization slug and project ID for Azure Boards. Refreshes in Power BI are asynchronous and can consume capacity. Check refresh history before retrying.
- **Statuspage:** use a management API key, not an Atlassian Jira token. Incident changes are visible on the page even when subscriber notifications are suppressed.
- **Harvest:** enter `ACCOUNT_ID:TOKEN`. **Copper:** enter `EMAIL:API_KEY`. **Close:** enter just the API key. The connector builds the required authentication headers.
- **Discord:** an OAuth bearer token with `identify` and `guilds` still exposes only profile and server reads. Use `bot:` followed by the token of an installed bot for messaging. Restrict the bot's channels and permissions. Never enter a Discord session token.
- **Other adapters:** follow the setup instructions on the service card. These connections take a member's API key or access token, not a refresh token. Renew expired tokens manually. A saved credential may be unverified when the provider has no suitable free probe.

### Microsoft Graph

Add each service independently in **Browse integrations**. In **Your connections**, enter a [delegated Microsoft Graph access token](https://learn.microsoft.com/graph/auth-v2-user) for the intended work account, not an app secret or refresh token. All three use Graph v1.0 on the global Microsoft cloud. The `/me` check requires `User.Read` and verifies the account, not consent for every tool. Renew expired tokens manually. Use separate credentials for each service, check the organization before making changes and do not reuse a directory administrator token for everyday work.

| Service | Reads | Reviewed actions | Workflows |
| --- | ---: | ---: | --- |
| Microsoft 365 (`microsoft365`) | 64 | 86 | [Outlook](business/outlook.mjs), [OneDrive, SharePoint and Excel](business/microsoft-files.mjs), [To Do, Planner and OneNote](business/productivity.mjs) |
| [Microsoft Entra ID](business/entra.mjs) (`entra`) | 17 | 20 | Reporting lines, memberships, license inventory, profile updates, private groups and administrative units |
| [Microsoft Teams](business/teams.mjs) (`teams`) | 20 | 23 | Channels, chat, messages, replies, reactions and tags |

Request only the [delegated permissions](https://learn.microsoft.com/graph/permissions-reference) needed by the member. Tenant consent, licenses and resource permissions still apply. Examples:

- **Outlook:** `Mail.Read` or `Mail.ReadWrite` for messages and drafts. `Mail.Send` is separate. Use the relevant contacts, mailbox settings or calendar read/write scopes. Meeting suggestions require `Calendars.Read.Shared` or `Calendars.ReadWrite.Shared`.
- **Files and lists:** `Files.Read` or `Files.ReadWrite` for OneDrive. Excel workbook APIs can need `Files.ReadWrite` even for reads. SharePoint requires appropriate site permissions, such as `Sites.Read.All` or `Sites.ReadWrite.All`; list creation can require `Sites.Manage.All`. Excel writes take literal values, at most 50 rows by 26 columns per range.
- **Tasks and notes:** `Tasks.Read` or `Tasks.ReadWrite` for To Do and basic Planner plans. For Planner changes first read the resource and provide its exact `@odata.etag`; a task and its details have different versions. OneNote uses `Notes.Read`, `Notes.Create` or `Notes.ReadWrite` for organization and metadata, not page HTML.
- **Entra:** start with `User.ReadBasic.All` for directory lookups. Add `User.Read.All`, `GroupMember.Read.All`, `LicenseAssignment.Read.All` or `AdministrativeUnit.Read.All` only when needed. Self-profile changes use `User.ReadWrite`. Limit `User.ReadWrite.All`, `Group.ReadWrite.All` and `AdministrativeUnit.ReadWrite.All` to authorized operators. Changes to attributes can affect dynamic group membership. There are no password, role, membership or license assignment tools.
- **Teams:** use `Team.ReadBasic.All`, `Channel.ReadBasic.All`, `ChannelMessage.Read.All` or `Chat.Read` as applicable. Sending needs `ChannelMessage.Send` or `ChatMessage.Send`. Use additional scopes only for the required edits, channels or tags. Check the target team, channel or chat before approving a message.

### Pinned MCP servers

The following table covers the 30 kits added after the original eight:

| Area | No credential | Member credential |
| --- | --- | --- |
| Search | DuckDuckGo | Exa, Firecrawl, Linkup, Search1API, Serper |
| Business and finance | Yahoo Finance | Xero, YNAB, Pipedrive, Klaviyo, SendGrid |
| Cloud and analytics | | Axiom, Hetzner Cloud, Microsoft Clarity, Pinecone, Rollbar, Runpod |
| Development | Ant Design, shadcn/ui, Tailwind CSS, VoltAgent Examples | |
| Research and reference | Hacker News, Semantic Scholar, Weather MCP, Open-Meteo, Time MCP | NASA Open Data, OpenAlex, DeepL |

Rebuild the control image and select a service in **FlatCrates > Browse integrations**. For example, add **Time MCP** and ask for the current UTC time. A service without a credential still needs a grant and cannot make changes. A member connects keys under **Your connections**. Xero uses a short-lived bearer token; only use a token authorized for one organization. Check service terms before commercial use, especially for public data endpoints. Reads can transmit search terms and consume credits.

Selection used [npm package downloads](https://github.com/npm/registry/blob/main/docs/download-counts.md) from November 22 through December 21, 2026, plus license, runtime compatibility and usefulness. For example, [Firecrawl](https://api.npmjs.org/downloads/point/2026-11-22:2026-12-21/firecrawl-mcp), [Axiom](https://api.npmjs.org/downloads/point/2026-11-22:2026-12-21/mcp-server-axiom) and [Exa](https://api.npmjs.org/downloads/point/2026-11-22:2026-12-21/exa-mcp-server) had over 100,000 package downloads each. Downloads are not unique users. The catalog excludes servers that need unrestricted host access or cannot list tools offline. The original eight packages remain Notion, Todoist, GitLab, Supabase, Context7, Brave Search, Tavily and Perplexity.

Notion, Todoist, GitLab, Supabase, Hetzner Cloud, Klaviyo, Pinecone, Rollbar, Runpod, SendGrid and Xero offer selected upstream actions. Pipedrive, YNAB and DeepL use their pinned readers plus [fixed vendor actions](business/vendor-actions.mjs) with the same credentials. These include CRM record changes, budget category edits and glossary updates, not payments. Before upgrading, review existing grants and provider scopes: an existing grant covers newly listed tools at its access level. No new service is assigned automatically.

GitLab repository paths use `repo_path` and `repo_file_path`. The bridge excludes host file transfers, credential management and unrestricted dispatch. Supabase SQL, notebooks and deployments require write access. Select these and paid operations for review if a human must confirm them. For paid creation, use `get_cost` and include the exact `cost` in the request. Cost confirmation runs internally at execution. The feedback and network-dependent documentation groups are not enabled. The [offline preflight](upstream/inventory.test.mjs) compares each installed inventory with its reads, actions and explicit exclusions. Classify new tools before upgrading the lockfile.

## Managed service capabilities

These are examples of supported operations, not a promise of full vendor API coverage. A supported write requires a write grant. The team's review list determines which tools also require a human decision. Self-service never grants writes.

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
| Supported write | The [Node client](google-workspace/src/google-client.ts) composes the REST change. The Python worker never performs it. After any required [Portal approval](#review-a-change), the [executor](../../portal/lib/openclaw/services/google/replay.ts) checks the tool, HTTP method, allowed Google endpoint and account before sending with the requester's authorization. |

The managed connector excludes server-path `drive_upload` and `drive_download`. The Gateway also blocks account and sender overrides, local file path arguments, `file_url`/`fileUrl` and `return_upload_url`. Select inline imports and edits for review when necessary. Review recipients, sharing changes and file contents, not just the tool name.

## Direct-action connectors

These are administrator-configured connections, not member browser sign-ins. **Do not assume a Portal approval will stop a write.** Limit the underlying account and enabled tools, or leave the connection off.

| Service | Limits |
|---|---|
| [Company MCP](../../portal/lib/openclaw/services/company.plugin.ts) | Operator-configured HTTPS Streamable HTTP endpoint, named tools and a restricted per-user bearer token. The remote server defines effects. A tool list does not constrain its implementation. |

## Review a change

Gateway team reviews are off by default. Set **Admin > FlatCrates > Edit FlatCrate > Team tool reviews** for each read or write that should wait for a decision. Otherwise an authorized call can run immediately. Separate role and connector restrictions still apply.

Open **Approvals** in the trusted Portal. Check the account, destination and proposed operation before approving. **Deny** sends nothing. Gateway proposals expire after seven days or when their FlatCrate is edited. Dispatch requires the originating authorization to remain valid and the requester to retain access for that operation. The Portal does not automatically retry a failed execution. Check the original request and destination before submitting a new proposal, especially for sends, deletions or changes to sharing. See the [Gateway approval queue](../../portal/lib/flatcode/approvals.ts).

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
