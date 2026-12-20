# FlatClaw Portal

**v0.4.11 | December 20, 2026**

The Portal runs the browser interface and the FlatClaw Gateway preview. It stores users, settings, credentials, assignments, approvals and audit data in SQLite. OpenClaw manages browser chat sessions, schedules, agent settings and per-agent memory. A desktop conversation does not become an OpenClaw chat.

## FlatClaw Gateway

Use the **v0.4.11 Portal** with [FlatCode 7.9.5 for VS Code](../flatcode/README.md) or [native FlatCoworker 0.3.3 from source](../flatcoworker/README.md). The public server through v0.4.10 did not provide this API. There is no separate Gateway installer. An app using its own provider does not need a Portal and does not inherit Gateway controls.

### Connect your apps

1. Sign in to your organization's **HTTPS Portal** in a browser. Open **Your apps and teams** (`/me/flatcrates`, or **My apps** for administrators). Check the team names and permissions. You can use assigned models without a team or a connected service.
2. Under **Personal connections**, authorize each service you need **once**. Check the account and requested scopes before consenting. Use **Connect with** in the browser when offered, or the specified personal credential form. No local MCP configuration or OAuth client file is needed. Both apps reuse your account wherever permitted. [Figma Canvas](../mcp/public/README.md#pair-figma-canvas) pairs separately to one open document.
3. Under **Device keys**, check **Starting model** and the provider list. Choose **New key**, name the installation, set an optional expiration and choose **Create key**. Use a different key for each app installation, even on the same computer. Do not make a key per team or project. Keep the dialog open until connected: the full key is shown only once.
4. Use the **Portal address** shown there, without an API path. In FlatCode use **Connect to FlatClaw** and the device key field. In FlatCoworker choose **FlatClaw Gateway**, enter the address and **Device token**, then **Connect to Gateway**. Never put a key in chat, a project file, a URL or a screenshot. This is not your Portal password or a model provider key.
5. Start in **Personal** with a non-sensitive question. Check the displayed provider, then choose the intended FlatCrate for a read-only trial. FlatCode's status bar offers **Switch FlatClaw workspace**; finish active work before reloading the window. In FlatCoworker choose the project and check **Connections**. Do not upload a file just to test the connection.

**Switching models** keeps the project and conversation. Select another assigned model in the app for the next turn. Earlier messages, attachments and tool results may go to the new provider. Start a fresh chat and review project memory and attachments if material should not cross providers. Reasoning choices vary by model and may be locked. A missing default blocks session startup; the Gateway does not fail over to another provider.

**Switching teams** changes the available connections and shared files, not your model grant. FlatCode keeps local chat profiles separate by account and workspace. FlatCoworker keeps managed sessions in memory by workspace during the connection. Neither app shares chats or sign-ins with teammates. A FlatCrate does not restrict a service to team records or isolate a local project directory.

**Uploading and attaching are different.** Members can see existing uploads and add files, even when a service is read-only. Uploading shares a file with the team. Attaching content includes it in a model request when you send. A traditional shared folder is a file share, not a FlatCrate.

**Review actions** in **Approvals** (`/me/approvals`). A local permission prompt is separate. A pending request has not run. Check the account, destination and changes before approving. If an outcome is unclear, verify it in the service before proposing it again. [Service capabilities and exceptions](../mcp/public/README.md) explain which tools can act directly.

### Remove access

| Need | Action |
|---|---|
| Lost device or exposed key | In **Device keys**, choose **Revoke** and confirm. That key fails on the next request. Create a replacement only for a trusted installation. Forgetting a key locally does not revoke it. |
| Wrong service account | Disconnect or replace the personal connection. This affects both apps and all teams using it. Revoke the grant or token at the provider as well if compromised. |
| Team change | An administrator removes the member or turns off the service in **FlatCrates**. Editing a FlatCrate expires its pending Gateway actions. Previously downloaded files and completed actions remain. |
| All managed devices | Disable the person's Gateway access and save. Revoke outstanding keys before re-enabling. Portal sign-in, team membership and direct providers are separate. |

## Administrator setup

Use the [Linux control image](../infra/control/README.md) with a persistent `/data` volume and one Portal process. Team files use Linux procfs; live Canvas pairings and in-flight token reservations are process-local. Put only the Portal behind the trusted HTTPS ingress. Set `PORTAL_PUBLIC_URL` to its exact public origin. Keep OpenClaw RPC, the credential bridge and private inference off the public network. Protect `AUTH_SECRET`, `PORTAL_SECRETS_KEY` and bootstrap admin credentials in the control service's secret store. Do not reuse example values.

1. **Admin > Settings > Inference**: configure a trusted OpenAI-compatible base URL (including `/v1` if required), served model ID and credential. Choose **Chat completions** and **Save and apply**. A Responses-only endpoint is not a Gateway route. A primary endpoint change can affect Portal chat too. For a separate private SGLang route configure `FLATCLAW_PRIVATE_INFERENCE_URL` and `FLATCLAW_PRIVATE_MODEL_ID` together, plus `FLATCLAW_PRIVATE_INFERENCE_API_KEY` if required.
2. **Settings > FlatClaw Gateway catalog**: add named models actually served by the endpoint. Check context, output, image support and concurrency. A preset or Synthetic import registers choices with OpenClaw, not proof of provider entitlement or a user grant. Unassign an alias before changing its destination.
3. **Admin > Users**: provision the person's OpenClaw agent and check **Tool access**. Under **FlatClaw Gateway**, refresh, select permitted models, star one available default, enable access and **Save access**. **Assign models** alone does not enable access. For private-only managed inference, assign only a verified private model. The optional weekly limit covers uncached input plus output across the person's devices, models and teams and resets Monday at 00:00 UTC. It is not a provider billing cap.
4. **Admin > OAuth apps**: register the displayed redirect URI and requested scopes with each provider, then store the app credentials in the Portal. Show the service in **Settings** and enable it for the tenant under **Service connections** on a user's page. Hiding a service only affects setup, not existing access. Follow the [connector guide](../mcp/public/README.md) for prerequisites and account types.
5. **Admin > FlatCrates > New FlatCrate**: choose members and set each service to **Off**, **Read only** or **Read and write** where supported. Start with files only or a narrow read grant. Have each person authorize their own accounts and create their own device keys. Team grants replace personal Gateway service selections for that workspace. Once managed by a FlatCrate, a service no longer falls back to Personal for anyone, even if its last team grant is removed.
6. **Admin > Gateway > Check access** explains saved assignments, not provider connectivity. Confirm the default, an allowed model switch, team boundaries, a harmless read and a denied proposal with test accounts. Revoke a test key and verify the next request is refused. Check the audit log before rolling out more broadly.

![Creating a FlatCrate with two sample members and read-only access to Jira and Confluence](../web/public/gateway/flatcrates.webp)

Selecting a permission does not enable a disabled service. Enable it in Settings before testing access.

For file sharing without team tools, add a folder in the catalog and assign it under **Shared folders** on each user's Gateway card. **Company connections** on that card are personal grants, not team permissions. Review browser agent permissions separately: FlatCrate modes apply to managed app requests, not every way a user can access a service.

The [v1 API](../flatcode/CONTRACT.md) lives at `/api/flatcode/v1`. The [minimum panel protocol](lib/flatcode/access.ts) is `7.9.1`, not a guarantee of team support in older clients. FlatCoworker's wire version is independent of its app version. Update both clients and the Portal for this preview.

| Symptom | Check |
|---|---|
| No **New key**, or session returns 503 | Verify enabled access, live OpenClaw agent, saved default and its Chat Completions route. Revocation is still available. |
| Missing connection or tool | Check the selected team, membership, service visibility during setup, tenant enablement, member authorization, provider scopes and OpenClaw tool policy. Refresh after changes. |
| 401 / 403 / 426 | Check key expiry or revocation / current permissions / client update respectively. Never send a key to support. |
| 429 | Distinguish `busy` from `limit_reached`. Check the weekly balance before retrying. |

## Upgrade and migration

1. Schedule downtime, finish or stop active work and review pending approvals. Back up the **whole control volume** with writers stopped, including SQLite, OpenClaw state, device identity and workspaces. Preserve the matching secrets separately, especially the vault key. Test restoration in an isolated environment.
2. Rebuild the control image from the same v0.4.11 source as the Portal and MCP servers. Keep the [OpenClaw pin](lib/openclaw/version-pin.ts) at `2026.12.1` on Node 24. An older OpenClaw state upgrade by `doctor --fix` is one-way. Roll back with the previous image **and** its matching backup, not an older image against migrated data.
3. Start one instance. [Portal boot](instrumentation.ts) applies pending [SQLite migrations](lib/db/migrations/): `0011_flatcode` adds access, device keys, usage and approvals; `0012_flatcrates` adds teams, membership and service modes; `0013_gateway_policy` adds reasoning settings and records services already managed by teams. Do not reapply SQL by hand. Check startup logs for migration, gateway, baseline or model errors before allowing traffic.
4. Review old personal grants before moving services to FlatCrates. Check legacy `default` assignments that follow the agent's primary model; select and save a named default for a fixed destination. Recheck callback URLs and have users re-authorize expanded Google scopes. Review existing Atlassian credentials and connector permissions. Reconnect clients and repeat the access checks above before restoring normal use.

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
