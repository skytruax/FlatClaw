# FlatClaw Portal

**Portal 0.4.17 | FlatClaw v0.4.17 | December 23, 2026**

The Portal runs the browser interface and FlatClaw Gateway. It stores users, settings, credentials, assignments, usage, Gateway approvals and audit data in SQLite. OpenClaw owns its agent sessions and transcripts, schedules, agent settings and per-agent memory. Gateway chat does not create an OpenClaw session.

## FlatClaw Gateway

There is no separate Gateway installer. [Upgrade the control service](#upgrade-and-migration) for the browser and server changes. [FlatCoworker 0.3.7](../flatcoworker/README.md#build-from-source) is a desktop source preview. Unsigned installers remain private. [FlatCode for VS Code](../flatcode/README.md) has separate downloads by platform. Updating a client alone does not change an older server's permissions.

The Gateway checks the member's assignments against live OpenClaw policy and forwards chat to the selected model's Chat Completions endpoint. Browser and device clients share model access, the weekly token limit, workspace permissions and the approval queue. A direct provider connection bypasses these controls.

### Browser chat

Sign in to the Portal and go to **Chat** (`/me/chat`). With Gateway access enabled and an assigned agent, you use **Browser chat**. No device key is needed. Choose **Personal** or a **FlatCrate**, then check **Model** and **Tools & services**. Use a tool-capable model with **Use tools** checked for file and service requests. You can turn tools off and send a question without them.

| Where | What happens |
|---|---|
| **Chats in this tab** | Conversations are separate by project and kept in memory. Save important answers before leaving or reloading. A change in access can clear chat and require a reload. |
| **Local files** | Import a copy or create and edit text in this browser profile. Files use IndexedDB, scoped to account, agent and project. They can survive a reload but not clearing site data. Download a copy for safekeeping. |
| Server files | Personal server files and team uploads are separate from Local files. **Upload** copies to the chosen writable destination. Check the folder and who can read it. There is no automatic sync. |
| Chat attachments | **Send** shares the selected content with the model, not the team. Attach up to five files, 4 MiB total, with UTF-8 text up to 256 KiB per file or images on supported models. For an existing PDF, attach extracted text instead. |

File tools ask before listing, searching, reading or changing files. A search can send names and excerpts to the model. For a model to edit a local file, it must read or save the file in the same turn and match the text exactly once. Close the editor before allowing an edit. In the active server workspace, browser file tools can list files and read text. Use **Upload** yourself to publish a copy.

**OpenClaw history** opens earlier agent conversations read-only. It does not import them or switch the member back to the old composer. Members without Gateway access still use OpenClaw chat. Administrator **Chat As** is a separate OpenClaw path. Check its agent permissions separately.

### Connect your apps

1. Sign in to your organization's **HTTPS Portal** in a browser. Open **Your apps and teams** (`/me/flatcrates`, or **My apps** for administrators). Check the team names and permissions. You can use assigned models without a team or a connected service.
2. Use **Browse integrations** below your team tools to add read-only services to your personal workspace or an eligible team. Authorize each account **once** under **Your connections**. Check the account and requested scopes before consenting. See [service setup](#service-setup) for sign-in and token options. Replacing a connection affects the browser and both apps wherever permitted. For browser-only use, return to **Chat**.
3. For FlatCode or FlatCoworker, check **Starting model** and the provider list under **Device keys**. Choose **New key**, name the installation, set an optional expiration and choose **Create key**. Use a different key for each app installation, even on the same computer. Do not make a key per team or project. Keep the dialog open until connected: the full key is shown only once.
4. Use the **Portal address** shown there, without an API path. In FlatCode use **Connect to FlatClaw** and the device key field. In FlatCoworker choose **FlatClaw Gateway**, enter the address and **Device token**, then **Connect to Gateway**. Never put a key in chat, a project file, a URL or a screenshot. This is not your Portal password or a model provider key.
5. Start with a non-sensitive question. Check the displayed provider, then choose the intended FlatCrate for a read-only trial. FlatCode's status bar offers **Switch FlatClaw workspace**; finish active work before reloading the window. In FlatCoworker, use **Quick chat** without project files where available, or select a team under **Team Projects** and check **Connections**. Do not upload a file just to test the connection.

**Switching models** keeps the project and conversation. The next send may share earlier messages, including excerpts from attachments and tool results, with a different provider. Browser chat carries forward the visible questions and answers, not raw attachments or tool responses. Start a fresh chat and review project memory and selected files if material should not cross providers. Reasoning choices vary by model and may be locked. A missing default blocks session startup; the Gateway does not fail over to another provider.

**Switching teams** changes the available connections and shared files, not your model grant. FlatCode keeps local chat profiles separate by account and workspace. FlatCoworker keeps managed sessions in memory by workspace during the connection. Neither app shares chats or sign-ins with teammates. A FlatCrate does not restrict a service to team records or isolate a local project directory.

**Sharing files.** Under **My FlatCrates**, expand **Shared files** to list or download files. Only writers can upload. Uploading shares the file with all members, including future members. Attaching it to a question or approving a file read in FlatCoworker sends content to the selected model. A linked local folder stays separate from the team's storage.

### Human approvals

**Automatic lookups are on by default** in browser chat and FlatCoworker where supported. Both the Gateway and client must recognize the operation. Results can reach the model without a prompt. To review each lookup, uncheck **Tools & services > Auto-approve service lookups** for new messages in the browser tab, or turn off **Auto-approve > Service lookups and built-in calculations** in FlatCoworker and choose **Apply**. The desktop setting covers Gateway chats on that device. [Desktop file permissions](../flatcoworker/README.md#approvals) are separate, project-specific and off by default.

**Team tool reviews are off by default.** In **Admin > FlatCrates > Edit FlatCrate > Team tool reviews**, search the team's assigned services and check each public or private operation that should stop for a human. Save the team. For example, leave Jira issue creation unchecked and require review for deleting attachments. Both names of a Jira operation share the rule. Selected reads also stop for review. The rule applies to the entire team, independently of each member's read/write grant. It cannot turn on a service, grant access or approve an existing request. Changes are audited.

1. Gateway clients use the same server policy. Authorized tools can act immediately. Selected tools submit for human review without a second **Allow once** prompt in current browser chat and FlatCoworker. Legacy clients and local device permissions may still prompt. Connector-specific role reviews still apply.
2. **Pending means not performed.** Open **Review proposed action** in browser chat, **Review request** in FlatCoworker or **Approvals** (`/me/approvals`) in the trusted Portal. FlatCoworker uses a private window for human sign-in, then shows the decision controls in its Approvals panel. The reviewer's own permissions determine which requests they can decide, not a device key, a request link or **Chat As**.
3. **Deny** sends nothing. **Approve** permits one dispatch using the requester's credentials after current access checks. A reviewed read does not need a write grant. Check **Recent decisions**. An approval awaiting confirmation is not a completed action. If the outcome is unclear or failed, check the service before proposing again. The Gateway does not automatically retry a consumed approval.

Ask for status in the original chat to check the recorded decision and execution outcome. A completed Jira create may include a verified issue link. No new service operation is needed to check an approval.

Pending Gateway proposals expire after seven days or when the FlatCrate is edited. An expired proposal stays in the requester's Approvals list as expired. Each member can have 25 proposals waiting. A further one is refused until some are decided. If the service is busy with another request of the same member at the moment of approval, nothing is sent and the proposal stays pending to be decided again. Closing a window does not cancel a request. See [Security](../SECURITY.md) for retention and revocation.

### Scheduled tasks

Open **Scheduled tasks** (`/me/scheduled`) or the same control in managed FlatCoworker. Both manage the **same jobs on your personal OpenClaw agent**, not a copy per project. You can create, edit, pause, resume, run or delete a task. Choose a future time, daily, weekly, monthly, an interval or a custom five-field cron expression. Check the time zone and leave announcements off unless you have checked the configured destination.

New tasks run in isolated OpenClaw sessions even when the client is closed. They use the agent's model, tools and permissions, not the selected FlatCrate, chat history, browser-local files, linked desktop folder or local approvals. Review the agent separately before scheduling unattended work. Do not rely on an interactive Gateway budget or a workstation prompt to limit a job.

**Run now** can queue work. A queued run is not a completed run. Check **Run history** for the result and **View transcript** for available read-only user and agent text. Some runs have no transcript or show only part of one. New one-time tasks remain in the list as disabled after completion so you can review their history. Review results before deleting a task. A queued FlatCoworker follow-up or a FlatCode to-do reminder is not a server schedule.

### Remove access

| Need | Action |
|---|---|
| Lost device or exposed key | In **Device keys**, choose **Revoke** and confirm. That key fails on the next request. Create a replacement only for a trusted installation. Forgetting a key locally does not revoke it. |
| Wrong service account | Disconnect or replace the personal connection. This affects all managed clients and teams using it. Revoke the grant or token at the provider as well if compromised. |
| Team change | In **FlatCrates**, reduce the member's file or service access, or remove the member to stop all team access. Previous downloads and completed actions remain. |
| All Gateway clients | Disable the person's Gateway access and save. Revoke outstanding keys before re-enabling. This does not end Portal sign-in, disable OpenClaw chat, cancel jobs or revoke external grants. Review scheduled tasks and pending approvals separately. |

## Administrator setup

Use the [Linux control image](../infra/control/README.md) with a persistent `/data` volume and one Portal process. Team files use Linux procfs; in-flight token reservations are process-local. Put only the Portal behind the trusted HTTPS ingress. Set `PORTAL_PUBLIC_URL` to its exact public origin. Keep OpenClaw RPC, the credential bridge and private inference off the public network. Protect `AUTH_SECRET`, `PORTAL_SECRETS_KEY` and bootstrap admin credentials in the control service's secret store. Do not reuse example values.

1. **Admin > Settings > Inference**: configure a trusted OpenAI-compatible base URL (including `/v1` if required), served model ID and credential. Choose **Chat completions** and **Save and apply**. A Responses-only endpoint is not a Gateway route. A primary endpoint change can affect Portal chat too. For a separate private SGLang route configure `FLATCLAW_PRIVATE_INFERENCE_URL` and `FLATCLAW_PRIVATE_MODEL_ID` together, plus `FLATCLAW_PRIVATE_INFERENCE_API_KEY` if required.
2. **Settings > FlatClaw Gateway catalog**: add named models actually served by the endpoint. Check context, output, image support and concurrency. A preset or Synthetic import registers choices with OpenClaw, not proof of provider entitlement or a user grant. Unassign an alias before changing its destination.
3. **Admin > Users**: provision the person's OpenClaw agent and check **Tool access**. Under **FlatClaw Gateway**, refresh, select permitted models, star one available default, enable access and **Save access**. **Assign models** alone does not enable access. For private-only managed inference, assign only a verified private model. The optional weekly limit covers uncached input plus output across the person's Gateway browser chats, devices, models and teams and resets Monday at 00:00 UTC. It is not a provider billing cap.
4. **Admin > Settings**: review [Built-in tools](#built-in-tools) and [Service connections](#service-setup). For provider sign-in, register the callback and scopes shown in **Admin > OAuth apps**. Check both **Visible** and **Enabled** for each intended service.
5. **Admin > FlatCrates**: [set permissions for each member](#flatcrate-permissions). Have each person authorize their own accounts and create a key only for each installed client.
6. **Admin > Gateway > Check access** explains saved assignments, not provider connectivity. Confirm the default, an allowed model switch, team boundaries, a harmless read and a denied proposal with test accounts. Revoke a test key and verify the next request is refused. Check the audit log before rolling out more broadly.

### Built-in tools

Under **Admin > Settings > Built-in tools** (`/admin/settings#built-in-tools`), each switch applies to everyone on the next call. All six default **on** for Gateway members with an active agent, including in Personal and files-only FlatCrates. No external service login is required. Select a model that supports tools. Calls check the member's remaining weekly budget; the calculation itself does not add model tokens.

| Gateway tool | Use and limits |
|---|---|
| `count_text` | Count words, characters, lines and bytes in up to 64,000 UTF-8 bytes. |
| `summarize_numbers` | Count, sum, mean, median, minimum and maximum for 1 to 1,000 finite numbers. |
| `web_search` | Sends public search terms to the anonymous Exa MCP endpoint and returns up to five sources. Set `FLATCLAW_WEB_SEARCH_MCP_URL` to a compatible public HTTPS endpoint without credentials or query parameters to change providers. |
| `web_fetch` | Reads the requested public HTTP(S) page without cookies, scripts or subresources. Returns up to 12,000 characters of text. Private destinations and nonstandard ports are blocked. |
| `create_pdf` | Supply a title up to 120 characters and up to 64,000 UTF-8 bytes of Western European text. Simple headings and lists, up to 40 pages and 1 MiB. |
| `run_python` | Short calculations in an isolated Python subset. Simple `math`, `statistics` or `decimal` imports only. Up to 8,000 UTF-8 bytes of code, 0.5 seconds of execution and 16 KiB of output. No host files, network, installed packages or persistent interpreter. |

The browser and FlatCoworker ask before creating a private PDF. The Gateway renders the supplied text. The browser saves the result in **Local files**; FlatCoworker offers a native save dialog. The client does not send the PDF bytes back to the model or upload them automatically. **Upload** in the browser or **Save to team** on a desktop reply is a separate sharing action. Poppler is only for [desktop PDF reading](../flatcoworker/README.md#build-from-source).

Text counts and number summaries can run automatically in both clients. Python asks first in the browser and can run automatically in FlatCoworker under its lookup setting. The [calculation worker](lib/flatcode/python-worker.mjs) uses Monty WebAssembly in a disposable process, not system Python or the Google Workspace reader. The [essentials service](lib/flatcode/essentials.ts) is separate from OpenClaw's own tools.

Each calculation loads the interpreter in a new process, which takes about two seconds of processor time on a fast host and longer on a small or busy one. Loading has its own allowance of 30 seconds and does not count against the 0.5 seconds of execution. Two calculations run at a time. Up to eight more wait as long as 20 seconds for a free worker before the tool answers that Python is busy. A host that cannot load the interpreter in time answers "Python took too long to start", which points to processor capacity and not to the code.

### FlatCrate permissions

**Browse integrations** shows the [121 public connectors](../mcp/public/README.md) and their tools. A personal selection, an administrator default for everyone and a team self-service selection grant reviewed reads only. To assign a public service to a particular team member, use the team editor. Bundled vendor actions require a team write grant. [Team tool reviews](#human-approvals) add an optional per-operation check. [Microsoft 365, Teams and Entra ID](../mcp/public/README.md#microsoft-graph) have independent credentials and grants. Private integrations are separate and never available through the public catalog. The Gateway checks the current workspace grant on every request.

Choose **New FlatCrate** or **Edit FlatCrate**. Check a member to add them. Choose **Edit** next to a member and check **Permissions for** before changing their settings. New and re-added members start with **Read only** shared files and every service **Off**. Repeat for each person, then choose **Create FlatCrate** or **Save changes**.

![A FlatCrate with two members, one with read-only access and another with permission to upload and propose Atlassian changes](../web/public/gateway/flatcrates.webp)

| Setting | Read only | Read and write |
|---|---|---|
| Shared files | List and download, including files uploaded before joining. | Also upload new files. Uploads never replace existing files. |
| Each MCP service | Use only the reviewed read tools, where supported. | Also request supported changes. Tool policy, provider permissions and applicable approvals still apply. |

**Off** removes the assigned grant. If **Allow members to add public integrations to this team** is on, members may still choose public reads for themselves. Turn it off to clear those choices and limit the team to explicit grants. Files have no Off setting. Saving an edit expires pending Gateway proposals for the whole FlatCrate. Refresh the apps after changes.

The Gateway uses only the current workspace's permissions. **Integrations for everyone** on the admin FlatCrates page adds read-only choices to current and future personal workspaces, without granting team access or sharing credentials. Private tools never appear there. **Company connections** and **Shared folders** on a user's Gateway card are separate personal assignments. FlatCrate modes apply to Gateway browser and device requests, not OpenClaw chat or scheduled runs.

### Service setup

In **Admin > Settings > Service connections**, **Visible** shows the setup card and **Enabled** allows assigned members to use the service. Hiding a card is not revocation. Configure the provider where required, then have the member connect under **Your connections** (`/me/flatcrates#connections`). Refresh the client and try a harmless read in the intended workspace. See the [upgrade checklist](../mcp/public/README.md#upgrade) before replacing an older build.

For OAuth, use **Copy URI** in **Admin > OAuth apps**. Register the exact HTTPS callback (`/api/portal/oauth/{service}/callback`) and displayed scopes with the provider, then save the matching client ID and secret in the Portal. **Configured in Portal** does not mean the provider has registered the callback, the tenant enabled the service or a member granted consent. The setup cards link to the provider's settings.

| Service | What to configure |
|---|---|
| [Google Workspace](#google-workspace) | Web OAuth client, exact redirect URI, APIs and offline access. Each member selects and authorizes their own account. |
| Atlassian Cloud | Configure an OAuth 2.0 (3LO) app with the displayed scopes for Jira and Confluence and the exact Portal callback. Enable sharing for team members. Choose one site with both products during authorization. Existing unscoped API tokens remain supported. |
| Slack | For hosted MCP, use an MCP-enabled app with PKCE, **OAuth & Permissions > Redirect URLs** and user scopes. A personal user token, not a bot token, offers limited reads only. |
| Fireflies | Register a client supporting `client_secret_post` and the displayed scopes for hosted MCP. A personal API key allows only meeting, transcript and summary reads. |
| Figma | Register the redirect URL on a REST OAuth app or use a personal access token with the required scopes. Variables require Enterprise. |

Use the [connector guide](../mcp/public/README.md) to compare supported operations and administrator-managed connections. A team grant limits operations, not which records the connected account can see.

### Google Workspace

Members connect their own Google accounts **after** signing in to the Portal. Use a Google OAuth **Web application**, not a Desktop client, a CLI login or a JSON file from a workstation. The Portal does not import local `workspace-mcp` credentials.

1. Set `PORTAL_PUBLIC_URL` to the public HTTPS origin. In **Admin > OAuth apps > Google Workspace** (`/admin/settings/oauth-apps#oauth-google`), locate the redirect URI and expand **Required scopes**. HTTP is for loopback development only.
2. In one Google Cloud project enable the Gmail, Calendar, Drive, Docs, Sheets, Slides, Forms, Chat, Tasks and People APIs. Configure the Chat app for user access. In Google Auth Platform set up the consent screen, branding, audience and data access. Add test users if testing. Restricted scopes may require Workspace administrator approval and Google verification.
3. In **Google Cloud > Clients**, open the matching Web client. Register the exact Portal URI under **Authorized redirect URIs**, not JavaScript origins, for example `https://portal.example/api/portal/oauth/google/callback`. Do not add a trailing slash or use a CLI loopback callback. Save in Google Cloud, then save the matching client ID and secret in the Portal. If the origin changes, update the registration and save the app again.
4. Check **Visible** and **Enabled** in [service setup](#service-setup). Grant **Google Workspace** to each intended member in at least one FlatCrate. Membership alone does not make the connection available. Check the member's OpenClaw agent and **Tool access** as well.
5. Each member opens **Your apps and teams > Personal connections** (`/me/flatcrates#connections`), chooses **Connect with Google**, selects the intended account and reviews all permissions. Finish in the same browser with cookies enabled. Check the connected identity, select the team in the app and refresh before trying a read.

The Portal uses the authorization code flow with [S256 PKCE and browser-bound state](lib/credentials/oauth-browser.ts). It requests account selection, consent and offline access (`prompt=select_account consent`, `access_type=offline`) so the server can refresh tokens. A new connection requires a refresh token, a verified Google email and [all 18 scopes](lib/openclaw/services/google.plugin.ts). A read-only FlatCrate grant limits Gateway operations, not Google consent. Review write-capable scopes such as `gmail.modify`, `gmail.settings.basic` and `drive` even for readers. Form responses, Chat spaces and memberships, other contacts and the directory have read-only scopes.

If Google reports `redirect_uri_mismatch`, compare the client type and exact callback. For an expired or incomplete grant, choose **Reconnect with Google**. External apps in Testing can require consent again after seven days. If Google withholds offline access, remove the app from the Google account's connections and reconnect. Disconnect existing Google accounts before replacing or clearing the client ID. You can rotate the secret for the same client. See the [Google Workspace reader](../mcp/public/README.md#google-workspace-reader) for server requirements and write safeguards.

### Access checks

The [device API](../flatcode/CONTRACT.md) lives at `/api/flatcode/v1`. The [minimum panel protocol](lib/flatcode/access.ts) is `7.9.1`, not a guarantee of team support in older clients. FlatCoworker's wire version is independent of its app version. Compatible devices request `X-FlatClaw-Essentials: 1` on `/session` for built-in discovery. Use `tools/list` for the current roster, not cached display labels.

[Browser requests](lib/flatcode/browser.ts) use the signed-in session at `/api/portal/me/gateway`, not bearer tokens. The tab pins the account, agent, workspace and session revision. Writes require a matching origin. [Scheduling](lib/scheduler/tasks.ts) uses the Portal session at `/api/portal/scheduled-tasks` or a device key in personal scope at `/api/flatcode/v1/scheduled-tasks`. Only a Portal administrator can target another owner. A device never inherits administrator privileges.

| Symptom | Check |
|---|---|
| No **New key**, or session returns 503 | Verify enabled access, live OpenClaw agent, saved default and its Chat Completions route. Revocation is still available. |
| Missing connection or tool | Check the selected team, that member's service grant, visibility during setup, tenant enablement, account authorization, provider scopes, model tool support and OpenClaw tool policy. |
| File upload refused | Check **Shared files** for this member, not the service mode. Use a new filename and a file no larger than 50 MiB. |
| 401 / 403 / 426 | Check key expiry or revocation / current permissions / client update respectively. Never send a key to support. |
| 409 `access_changed` | Reload and confirm the account, model, workspace and permissions. Do not retry in another workspace. |
| 429 | Distinguish `busy` from `limit_reached`. Check the weekly balance before retrying. |
| A tool call fails | Read the sentence the model received. It says whether the arguments were refused, the provider refused the credential or its permissions, the item was not found, the provider is limiting requests, or the provider is unavailable. See [what a failed call says](../mcp/public/README.md#what-a-failed-call-says). |
| 502 with one generic sentence | Read the Portal log. Lines that start with `[portal]` name the request that failed and the type, system code or HTTP status of the error. They never contain a message, a credential or chat text. |

## Upgrade and migration

**Before reopening access:** [Migration 0016](lib/db/migrations/0016_flatcrate_tool_reviews.sql) starts every team with no tools checked. Existing read/write grants can take effect immediately. Review sensitive tools, including paid, destructive and private operations, in each team's editor. Check the web search and page reading switches before enabling member traffic if public network access is restricted.

**From v0.4.13:** [Migration 0015](lib/db/migrations/0015_bundled_addons.sql) adds public integration choices and retires the old mailbox, hosting and Canvas connectors. Review public reads, existing provider scopes and any team self-service settings before reopening access. Device keys can read approval summaries but cannot decide human approvals. No OpenClaw pin change.

1. Schedule downtime. Finish or stop active work, check scheduled runs and review pending approvals. With writers stopped, back up the **whole control volume**, including SQLite, OpenClaw state, schedules, device identity, workspaces and `flatcode-workspaces/crates/` under the Portal data directory. Preserve matching secrets separately, especially the vault key. Test restoration in isolation.
2. Rebuild the [control image](../infra/control/README.md#build) from v0.4.17 with the matching Portal lockfile, Node connectors and Google reader. Keep [OpenClaw 2026.12.1](lib/openclaw/version-pin.ts) and Node 24. For custom standalone builds, include the [traced Python worker and Monty dependencies](next.config.ts). If upgrading older OpenClaw state, `doctor --fix` is one-way. Roll back with the previous image **and** matching backup, not an older image against migrated data.
3. Start one instance. [Portal boot](instrumentation.ts) applies pending [SQLite migrations](lib/db/migrations/) in order. **From earlier releases**, include `0011` through `0013` for Gateway access, teams and policy, then [0014_flatcrate_member_grants](lib/db/migrations/0014_flatcrate_member_grants.sql). It preserves upload rights for existing members, even in files-only teams, copies previous service modes to each member and reserves managed services even for empty teams. Do not reapply SQL by hand.
4. Review device keys, default models, [built-in switches](#built-in-tools), agent schedules and member grants before admitting traffic. The [new-member defaults](#flatcrate-permissions) are not retroactive. Legacy `FLATCLAW_CRATES` deployment seeds still assign file write and the seed's services to each listed member on first creation only. Check old personal grants and replace any legacy `default` model assignment that should have a fixed destination.
5. Check startup logs, callback registrations and existing grants. Reconnect Google accounts if verified identity or scopes are missing. With synthetic data, compare a reader and writer in one team, deny a proposal, revoke a device key and check that browser access remains independent. Check PDF saving, a short calculation and a one-time task's history before normal use.

**Changing OpenClaw isolation is separate.** The default shared process is for mutually trusted users. For an existing tenant, follow the [two-phase migration](scripts/migrate-to-per-user-gateways.ts): export while the shared gateway runs, stop it, then apply in `FLATCLAW_GATEWAY_MODE=per-user` and restart the Portal. Verify distinct Unix accounts, file ownership, sessions, schedules and tools. The switch alone does not copy state. A non-root supervisor or `FLATCLAW_GATEWAY_ISOLATION=none` does not provide OS isolation. See [Security](../SECURITY.md).

## Local development

Use Node 24 as pinned in the [control Dockerfile](../infra/control/Dockerfile), a disposable database and a separate test OpenClaw environment. Use the Portal settings from [the environment example](../.env.example) in `portal/.env.local`, with fresh secrets, explicit test paths and built MCP entry points. Never aim a developer instance at a live tenant. From `portal/`:

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm run dev
```

The pre-scripts generate the service plugin registry. `npm run build` builds the Portal. The separate [OpenClaw contract probe](scripts/gateway-contract-probe.ts) (`npm run test:gateway`) requires a running, disposable test gateway. It is not a live provider or desktop compatibility test.
