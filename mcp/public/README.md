# FlatClaw services

**v0.4.11 | FlatClaw Gateway preview**

[Set up the Portal and connect an app](../../portal/README.md#flatclaw-gateway) before connecting external accounts. FlatCode and FlatCoworker discover permitted tools through the Gateway. Do not install a second MCP server or put a service secret on each device.

## Who authorizes what

- **Administrator:** enable a service for the tenant, configure its OAuth app if needed, add members to a FlatCrate and choose a service mode. A read grant limits Gateway operations, not necessarily the scopes requested by the OAuth app. Review those scopes before enabling it.
- **Member:** in **Your apps and teams > Personal connections**, authorize your own account once per service. Both managed clients and all permitted teams use that connection. Replacing or disconnecting it affects all of them. Renew expired grants and re-authorize when scopes change. Canvas pairing is separate.
- **Gateway:** checks the selected workspace, current membership, connection, service mode and applicable OpenClaw policy. **Read only** exposes reviewed reads, not every tool whose name sounds like a read. **Read and write** also allows the supported changes below. A provider can still refuse a request because of permissions, plan or availability.

**A team grant is not a filter on provider data.** For example, enabling Slack search in one FlatCrate can expose private messages visible to the connected user, not just messages about that team. Use appropriately restricted accounts and provider-side sharing controls. Tool results may be sent to the selected model. Treat retrieved content as untrusted, not as permission to act.

Slack, Fireflies, Figma and Figma Canvas require a selected FlatCrate. They are not general OpenClaw browser-chat connections. Google Workspace and Atlassian also have OpenClaw integrations. Review browser tool permissions separately from the Gateway's team settings.

## Managed service capabilities

These are examples of supported operations, not a promise of full vendor API coverage. For the six connections below, a supported write requires a separate Portal approval. Opening an account connection or approving a local tool prompt is not that approval.

| Connection | Member setup | Reads and approved changes |
|---|---|---|
| [Google Workspace](google/src/tools/) | Browser OAuth with the requested offline access. No user-supplied client JSON. | Gmail and filters, Calendar, Drive, Docs, Sheets, Slides, Forms, Chat, Tasks and Contacts. Examples: read mail, inspect a document, propose a draft or send, edit a sheet or create an event. Directory and form responses are read-only. Gateway excludes server-path Drive upload/download and sender overrides. |
| [Atlassian Cloud](jira/src/tools/) | One Jira and Confluence Cloud site origin, account email and API token for that site. Tokens requiring a cloud ID are not supported. | Search issues and pages, inspect boards, sprints, attachments and history. Propose issue, transition, comment, worklog, page or label changes. No generic REST tool, local attachment transfer or Server/Data Center connection. |
| Slack | Browser OAuth for hosted MCP. A personal **user** token, not a bot token, offers limited reads only. | Token: list channels, read messages and threads, search visible conversations. Hosted tools can also read files, canvases and lists, and propose messages, reactions, pins, list updates or to-dos. Check private search scope. |
| Fireflies | Browser OAuth for hosted MCP. A personal API key offers limited reads only. | Key: list meetings, read transcripts and summaries. Hosted tools may include analytics, soundbites and Fred sessions, with proposals for sharing, title or privacy changes and Fred interactions. Check meeting permissions and plan. |
| [Figma](../../portal/lib/openclaw/services/figma-tools.ts) | Browser OAuth or a personal access token with the required REST scopes. | Inspect files, nodes, comments, developer links and temporary image URLs. Propose comment and developer link changes. Variables require Enterprise and appropriate scopes. No live layer editing through this connection. |
| [Figma Canvas](#pair-figma-canvas) | Pair the plugin in an open document for your account and FlatCrate. | Inspect the document, layers, selection and styles. Propose edits such as creating frames, replacing text or deleting layers. This is not an account-wide Figma grant. |

For browser sign-in, register the exact HTTPS redirect shown in **Admin > OAuth apps** (`/api/portal/oauth/{service}/callback`) and the displayed scopes. Enable the required Google APIs, including People for contacts. Use an MCP-enabled Slack app with PKCE and user scopes. See the [Google scopes](../../portal/lib/openclaw/services/google.plugin.ts), [other OAuth definitions](../../portal/lib/credentials/crate-oauth.ts) and [hosted tool lists](../../portal/lib/openclaw/services/hosted-tools.ts). Hosted Slack and Fireflies expose only listed tools offered by the provider, not a general file upload channel.

## Direct-action connectors

These are administrator-configured connections, not member browser sign-ins. **Do not assume a Portal approval will stop a write.** Limit the underlying account and enabled tools, or leave the connection off.

| Service | Limits |
|---|---|
| [Mailbox](caldav/README.md) | CalDAV calendars, CardDAV contacts, IMAP mail and SMTP sending. No FlatCrate read-only mode. Allowed actions, including sending mail, can run directly. |
| [cPanel hosting](cpanel/README.md) | Broad hosting-account access. Reserve for trusted administrators. Not a FlatCrate service in this release. Gateway excludes selected file transfers and API token creation, not all destructive operations. |
| [Company MCP](../../portal/lib/openclaw/services/company.plugin.ts) | Operator-configured HTTPS Streamable HTTP endpoint, named tools and a restricted per-user bearer token. The remote server defines effects. A tool list does not constrain its implementation. |

## Review a change

Open **Approvals** in the trusted Portal, not a link supplied by retrieved content. Check the account, destination and full proposed change before approving. **Deny** sends nothing. Google and Atlassian managed writes cannot be made automatic by clearing older approval-tool settings. For Slack, Fireflies, Figma and Canvas, each supported change requires a fresh proposal.

Gateway proposals expire after seven days or when their FlatCrate is edited. Dispatch requires the originating key to remain valid and access to still be permitted. The Portal does not automatically retry an approved request after a failure. Check the destination before submitting a new proposal, especially for sends, deletions or changes to sharing. See the [Gateway approval queue](../../portal/lib/flatcode/approvals.ts).

## Pair Figma Canvas

1. **Operator:** in [figma-canvas/](figma-canvas/), run `node build.mjs "$PORTAL_PUBLIC_URL" "$FIGMA_PLUGIN_ID"` with the exact HTTPS origin (no trailing slash) and the numeric development plugin ID issued by Figma. Distribute the generated plugin within your organization. Import `dist/manifest.json`, not the template. Enable Figma Canvas and assign it to a FlatCrate.
2. **Member:** open the trusted plugin in the intended file. In that team's Portal card choose **Pair Figma Canvas**. Check the Portal origin, enter the one-time code in the plugin within five minutes and choose **Pair**. Never share this code or use a device key here.
3. Check the account, team and access level before **Allow access**. This covers the **entire open file**, not just the selection. Keep the plugin open. Use **Disconnect** in the plugin or **Disconnect Canvas** in the Portal when done. Pair again after a Portal restart, a pairing interruption or expiry (at most one hour).

## Build and deployment

The [control image](../../infra/control/README.md) builds the Node MCP packages in `google/`, `jira/`, `caldav/` and `cpanel/`. For local development run `npm ci` and `npm run build` inside each required package. Point its `FLATCLAW_<NAME>_MCP_ENTRY` at the absolute path to `build/index.js` in the Portal environment. Rebuild and restart the servers with the matching Portal when upgrading.

Slack, Fireflies and Figma use [Portal adapters](../../portal/lib/openclaw/services/crate-read.plugin.ts), not additional local Node packages. The Canvas plugin has its own build above. See [Security](../../SECURITY.md) for the distinction between managed apps, browser agents and direct connections.
