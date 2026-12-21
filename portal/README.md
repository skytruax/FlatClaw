# FlatClaw Portal

**v0.4.12 | December 21, 2026**

The Portal runs the browser interface and the FlatClaw Gateway preview. It stores users, settings, credentials, assignments, approvals and audit data in SQLite. OpenClaw manages browser chat sessions, schedules, agent settings and per-agent memory. A desktop conversation does not become an OpenClaw chat.

## FlatClaw Gateway

Use the **v0.4.12 Portal** with the [FlatCode 7.9.5 VSIX from v0.4.11](../flatcode/README.md) or [FlatCoworker 0.3.4 from source](../flatcoworker/README.md). The Portal enforces the new permissions. Updating a client alone does not change an older server's grants. There is no separate Gateway installer. Direct provider connections do not use Gateway controls.

### Connect your apps

1. Sign in to your organization's **HTTPS Portal** in a browser. Open **Your apps and teams** (`/me/flatcrates`, or **My apps** for administrators). Check the team names and permissions. You can use assigned models without a team or a connected service.
2. Under **Personal connections**, authorize each assigned service you need **once**. Check the account and requested scopes before consenting. Use **Connect with Google** for [Google Workspace](#google-workspace). Other services may offer a personal credential form. Both apps reuse your connection wherever permitted. [Figma Canvas](../mcp/public/README.md#pair-figma-canvas) pairs separately to one open document.
3. Under **Device keys**, check **Starting model** and the provider list. Choose **New key**, name the installation, set an optional expiration and choose **Create key**. Use a different key for each app installation, even on the same computer. Do not make a key per team or project. Keep the dialog open until connected: the full key is shown only once.
4. Use the **Portal address** shown there, without an API path. In FlatCode use **Connect to FlatClaw** and the device key field. In FlatCoworker choose **FlatClaw Gateway**, enter the address and **Device token**, then **Connect to Gateway**. Never put a key in chat, a project file, a URL or a screenshot. This is not your Portal password or a model provider key.
5. Start in **Personal** with a non-sensitive question. Check the displayed provider, then choose the intended FlatCrate for a read-only trial. FlatCode's status bar offers **Switch FlatClaw workspace**; finish active work before reloading the window. In FlatCoworker choose the project and check **Connections**. Do not upload a file just to test the connection.

**Switching models** keeps the project and conversation. Select another assigned model in the app for the next turn. Earlier messages, attachments and tool results may go to the new provider. Start a fresh chat and review project memory and attachments if material should not cross providers. Reasoning choices vary by model and may be locked. A missing default blocks session startup; the Gateway does not fail over to another provider.

**Switching teams** changes the available connections and shared files, not your model grant. FlatCode keeps local chat profiles separate by account and workspace. FlatCoworker keeps managed sessions in memory by workspace during the connection. Neither app shares chats or sign-ins with teammates. A FlatCrate does not restrict a service to team records or isolate a local project directory.

**Sharing files.** Under **My FlatCrates**, expand **Shared files** to list or download files. Only writers can upload. Uploading shares the file with all members, including future members. Attaching it to a question or approving a file read in FlatCoworker sends content to the selected model. A linked local folder stays separate from the team's storage.

**Review actions** in **Approvals** (`/me/approvals`). A local permission prompt is separate. A pending request has not run. Check the account, destination and changes before approving. If an outcome is unclear, verify it in the service before proposing it again. [Service capabilities and exceptions](../mcp/public/README.md) explain which tools can act directly.

### Remove access

| Need | Action |
|---|---|
| Lost device or exposed key | In **Device keys**, choose **Revoke** and confirm. That key fails on the next request. Create a replacement only for a trusted installation. Forgetting a key locally does not revoke it. |
| Wrong service account | Disconnect or replace the personal connection. This affects both apps and all teams using it. Revoke the grant or token at the provider as well if compromised. |
| Team change | In **FlatCrates**, reduce the member's file or service access, or remove the member to stop all team access. Previous downloads and completed actions remain. |
| All managed devices | Disable the person's Gateway access and save. Revoke outstanding keys before re-enabling. Portal sign-in, team membership and direct providers are separate. |

## Administrator setup

Use the [Linux control image](../infra/control/README.md) with a persistent `/data` volume and one Portal process. Team files use Linux procfs; live Canvas pairings and in-flight token reservations are process-local. Put only the Portal behind the trusted HTTPS ingress. Set `PORTAL_PUBLIC_URL` to its exact public origin. Keep OpenClaw RPC, the credential bridge and private inference off the public network. Protect `AUTH_SECRET`, `PORTAL_SECRETS_KEY` and bootstrap admin credentials in the control service's secret store. Do not reuse example values.

1. **Admin > Settings > Inference**: configure a trusted OpenAI-compatible base URL (including `/v1` if required), served model ID and credential. Choose **Chat completions** and **Save and apply**. A Responses-only endpoint is not a Gateway route. A primary endpoint change can affect Portal chat too. For a separate private SGLang route configure `FLATCLAW_PRIVATE_INFERENCE_URL` and `FLATCLAW_PRIVATE_MODEL_ID` together, plus `FLATCLAW_PRIVATE_INFERENCE_API_KEY` if required.
2. **Settings > FlatClaw Gateway catalog**: add named models actually served by the endpoint. Check context, output, image support and concurrency. A preset or Synthetic import registers choices with OpenClaw, not proof of provider entitlement or a user grant. Unassign an alias before changing its destination.
3. **Admin > Users**: provision the person's OpenClaw agent and check **Tool access**. Under **FlatClaw Gateway**, refresh, select permitted models, star one available default, enable access and **Save access**. **Assign models** alone does not enable access. For private-only managed inference, assign only a verified private model. The optional weekly limit covers uncached input plus output across the person's devices, models and teams and resets Monday at 00:00 UTC. It is not a provider billing cap.
4. **Admin > OAuth apps**: for browser sign-in, register the displayed callback and scopes with the provider and save the app credentials. Follow the [Google setup](#google-workspace) or the [connector guide](../mcp/public/README.md) for prerequisites. Under **Admin > Settings > Service connection visibility**, show the service. Under **Admin > Users > Service connections** on a user's page, turn on the **tenant** switch. Saving an OAuth app does neither. Hiding a card is not revocation.
5. **Admin > FlatCrates**: [set permissions for each member](#flatcrate-permissions). Have each person authorize their own accounts and create their own device keys.
6. **Admin > Gateway > Check access** explains saved assignments, not provider connectivity. Confirm the default, an allowed model switch, team boundaries, a harmless read and a denied proposal with test accounts. Revoke a test key and verify the next request is refused. Check the audit log before rolling out more broadly.

### FlatCrate permissions

Choose **New FlatCrate** or **Edit FlatCrate**. Check a member to add them. Choose **Edit** next to a member and check **Permissions for** before changing their settings. New and re-added members start with **Read only** shared files and every service **Off**. Repeat for each person, then choose **Create FlatCrate** or **Save changes**.

![A FlatCrate with two members, one with read-only access and another with permission to upload and propose Atlassian changes](../web/public/gateway/flatcrates.webp)

| Setting | Read only | Read and write |
|---|---|---|
| Shared files | List and download, including files uploaded before joining. | Also upload new files. Uploads never replace existing files. |
| Each MCP service | Use only the reviewed read tools, where supported. | Also request supported changes. Tool policy, provider permissions and applicable approvals still apply. |

**Off** means no grant for that service in this team. Files have no Off setting. For example, a member can upload reports but only read Google Workspace, while another can propose Google changes but cannot upload. Saving an edit expires pending Gateway proposals for the whole FlatCrate. Refresh the apps after changes.

The Gateway uses only the selected team's service grants. Once a service is managed by FlatCrates it cannot fall back to Personal for anyone, even after the last grant is removed. **Company connections** and **Shared folders** on a user's Gateway card are separate personal assignments. Check browser agent access separately: FlatCrate service modes apply to managed apps, not to OpenClaw chat.

### Google Workspace

Members connect their own Google accounts **after** signing in to the Portal. Use a Google OAuth **Web application**, not a Desktop client, a CLI login or a JSON file from a workstation. The Portal does not import local `workspace-mcp` credentials.

1. Set `PORTAL_PUBLIC_URL` to the public HTTPS origin. In **Admin > OAuth apps > Google Workspace** (`/admin/settings/oauth-apps#oauth-google`), locate the redirect URI and expand **Required scopes**. HTTP is for loopback development only.
2. In one Google Cloud project enable the Gmail, Calendar, Drive, Docs, Sheets, Slides, Forms, Chat, Tasks and People APIs. Configure the Chat app for user access. In Google Auth Platform set up the consent screen, branding, audience and data access. Add test users if testing. Restricted scopes may require Workspace administrator approval and Google verification.
3. Register the exact Portal URI under **Authorized redirect URIs** on the Web client, for example `https://portal.example/api/portal/oauth/google/callback`. Do not add a trailing slash or use a CLI loopback callback. Save the matching client ID and secret in the Portal. If the origin changes, update the registration and save the app again.
4. Check the visibility and tenant switches from [administrator setup](#administrator-setup). Grant **Google Workspace** to each intended member in at least one FlatCrate. Membership alone does not make the connection available. Check the member's OpenClaw agent and **Tool access** as well.
5. Each member opens **Your apps and teams > Personal connections** (`/me/flatcrates#connections`), chooses **Connect with Google**, selects the intended account and reviews all permissions. Finish in the same browser with cookies enabled. Check the connected identity, select the team in the app and refresh before trying a read.

The Portal uses the authorization code flow with [S256 PKCE and browser-bound state](lib/credentials/oauth-browser.ts). It requests consent and offline access (`prompt=consent`, `access_type=offline`) so the server can refresh tokens. A new connection requires a refresh token, a verified Google email and [all 18 scopes](lib/openclaw/services/google.plugin.ts). A read-only FlatCrate grant limits Gateway operations, not Google consent. Review write-capable scopes such as `gmail.modify`, `gmail.settings.basic` and `drive` even for readers. Form responses, Chat spaces and memberships, other contacts and the directory have read-only scopes.

If Google reports `redirect_uri_mismatch`, compare the client type and exact callback. For an expired or incomplete grant, choose **Reconnect with Google**. External apps in Testing can require consent again after seven days. If Google withholds offline access, remove the app from the Google account's connections and reconnect. Disconnect existing Google accounts before replacing or clearing the client ID. You can rotate the secret for the same client. See the [Google Workspace reader](../mcp/public/README.md#google-workspace-reader) for server requirements and write safeguards.

### Access checks

The [v1 API](../flatcode/CONTRACT.md) lives at `/api/flatcode/v1`. The [minimum panel protocol](lib/flatcode/access.ts) is `7.9.1`, not a guarantee of team support in older clients. FlatCoworker's wire version is independent of its app version.

| Symptom | Check |
|---|---|
| No **New key**, or session returns 503 | Verify enabled access, live OpenClaw agent, saved default and its Chat Completions route. Revocation is still available. |
| Missing connection or tool | Check the selected team, that member's service grant, visibility during setup, tenant enablement, account authorization, provider scopes, model tool support and OpenClaw tool policy. |
| File upload refused | Check **Shared files** for this member, not the service mode. Use a new filename and a file no larger than 50 MiB. |
| 401 / 403 / 426 | Check key expiry or revocation / current permissions / client update respectively. Never send a key to support. |
| 429 | Distinguish `busy` from `limit_reached`. Check the weekly balance before retrying. |

## Upgrade and migration

1. Schedule downtime, finish or stop active work and review pending approvals. Back up the **whole control volume** with writers stopped, including SQLite, OpenClaw state, device identity and workspaces. Preserve the matching secrets separately, especially the vault key. Test restoration in an isolated environment.
2. Rebuild the [control image](../infra/control/README.md#build) from v0.4.12 so Portal, Node connectors and the Python reader match. Keep the [OpenClaw pin](lib/openclaw/version-pin.ts) at `2026.12.1` on Node 24. An older OpenClaw state upgrade by `doctor --fix` is one-way. Roll back with the previous image **and** its matching backup, not an older image against migrated data.
3. Start one instance. [Portal boot](instrumentation.ts) applies pending [SQLite migrations](lib/db/migrations/) in order. `0011` through `0013` introduced Gateway access, teams and policy. [0014_flatcrate_member_grants](lib/db/migrations/0014_flatcrate_member_grants.sql) gives **existing members** file write access, including in files-only teams, and copies each team's previous service modes to each member. Previously managed services stay reserved, even for empty teams. Do not reapply SQL by hand.
4. Review the migrated permissions before admitting traffic. The [new-member defaults](#flatcrate-permissions) are not retroactive. Legacy `FLATCLAW_CRATES` deployment seeds still assign file write and the seed's services to each listed member on first creation only. Check old personal grants and replace any legacy `default` model assignment that should have a fixed destination.
5. Check startup logs, Google callback registration and existing account grants. Ask members to reconnect if the verified identity or required scopes are missing. Test a reader and a writer in the same team, including an upload refusal, a denied proposal and a membership change. Repeat the device and model checks before restoring normal use.

**Changing OpenClaw isolation is separate.** The default shared process is for mutually trusted users. For an existing tenant, follow the [two-phase migration](scripts/migrate-to-per-user-gateways.ts): export while the shared gateway runs, stop it, then apply in `FLATCLAW_GATEWAY_MODE=per-user` and restart the Portal. Verify distinct Unix accounts, file ownership, sessions, schedules and tools. The switch alone does not copy state. A non-root supervisor or `FLATCLAW_GATEWAY_ISOLATION=none` does not provide OS isolation. See [Security](../SECURITY.md).

## Local development

Use Node 24 as pinned in the [control Dockerfile](../infra/control/Dockerfile), a disposable database and a separate test OpenClaw environment. Use the Portal settings from [the environment example](../.env.example) in `portal/.env.local`, with fresh secrets, explicit test paths and built MCP entry points. Never aim a developer instance at a live tenant. From `portal/`:

```sh
npm ci
npm run typecheck
npm test
npm run dev
```

The pre-scripts generate the service plugin registry. `npm run build` builds the Portal. The separate [OpenClaw contract probe](scripts/gateway-contract-probe.ts) (`npm run test:gateway`) requires a running, disposable test gateway. It is not a live provider or desktop compatibility test.
