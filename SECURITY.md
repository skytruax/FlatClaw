# Security

## Reporting a vulnerability

If you discover a security vulnerability in FlatClaw, email [hi@flatclaw.org](mailto:hi@flatclaw.org?subject=FlatClaw%20security) with the subject "FlatClaw security" to request a private reporting channel. Do not include credentials, customer data or sensitive technical details in that first message.

**Do not** open a public issue for security problems. Public issues let unrelated parties weaponize the report before a fix is available.

We aim to:
- Acknowledge receipt within 48 hours.
- Provide an initial assessment + remediation timeline within 5 business days.
- Issue a coordinated disclosure with a credit to the reporter once the fix is released.

## Scope

**In scope:**

- [FlatCode](flatcode/README.md), [native FlatCoworker](flatcoworker/README.md), the [FlatClaw Gateway preview](portal/README.md#flatclaw-gateway), browser and device access, local and team files, connector permissions, approvals, built-in tools and scheduled tasks.
- FlatClaw's changes and scripts for the separate source-only evaluation in `flatcoworker/kilo-eval/`. Its agent can run commands and change files. A separate profile is not a sandbox.
- This repository, including the Portal, public MCP integrations, website, infrastructure scripts, inference Dockerfile and entrypoint, branding and documentation.
- The published GHCR image [`ghcr.io/skytruax/flatclaw-inference:latest`](https://github.com/skytruax/FlatClaw/pkgs/container/flatclaw-inference).

**Out of scope** (please report upstream):
- Upstream OpenClaw — [github.com/steipete/openclaw](https://github.com/steipete/openclaw)
- Upstream SGLang — [github.com/sgl-project/sglang](https://github.com/sgl-project/sglang)
- Gemma model weights, distributed by Google under the [Apache 2.0 license](https://ai.google.dev/gemma/apache_2) (Gemma 4) or the [Gemma Terms of Use](https://ai.google.dev/gemma/terms) (Gemma 3)
- Amazon Ergo model weights, distributed by Amazon under the [Amazon Ergo Open-Weights License](https://huggingface.co/Amazon-FMR/Ergo/blob/main/LICENSE.md)
- Northflank or Kaggle — please use their respective vulnerability-reporting channels.

## Safe onboarding

**v0.4.17 (December 23, 2026):** [Migration 0016](portal/README.md#upgrade-and-migration) leaves team reviews off by default. Before restoring traffic, audit existing write grants, select sensitive operations for human review and check the web search and page reading settings.

[FlatCoworker 0.3.7](flatcoworker/README.md#build-from-source) is a desktop source preview. Unsigned installers remain private. The v0.4.9 ZIPs are historical builds of 0.2.0, not this preview. For FlatCode, check the [published VSIX version and SHA-256](https://flatclaw.org/flatcode/#download). Checksums detect byte changes but do not establish publisher identity. Keep OS protections enabled.

Enable [desktop project tools](flatcoworker/README.md#project-tools) only for trusted folders without secrets. Review repository configuration before allowing commands. Windows offers web search only. The experimental macOS shell requires a successful sandbox check and native testing on both Mac architectures before distribution.

Start with non-sensitive material and a trusted project. Review file changes, commands, service destinations and tool arguments. Treat instructions found in files and tool results as untrusted. Do not send device keys, provider tokens, pairing codes, temporary relay addresses, raw logs or customer data in a report.

## Security model, in brief

**Network and providers.** Expose the Portal through trusted HTTPS ingress. Keep OpenClaw RPC, the credential bridge, local MCP servers and private inference internal. Restrict outbound access separately. The selected model receives the submitted context, which can include project content, attachments, tool results and earlier turns. Switching to a hosted model in the same chat can disclose earlier private context. Direct providers bypass Gateway policy, and remote indexing can send code to an embedding provider independently of chat.

**Gateway access.** Browser sign-in, a service grant and an app device key are distinct. [Managed browser chat](portal/README.md#browser-chat) uses the signed-in Portal session, not a device key. The Gateway checks the tab's account, agent, workspace and policy revision and requires a matching origin for writes. Its browser accounting record has no usable secret. The browser and devices share the member's assigned models, weekly token budget and workspace policy. Reload and check the intended account and project after an access change.

**Device access.** A key is a bearer credential for a member, not a hardware lock or a key for one team. Use one per installation and set an expiration. The Portal shows it once and stores a hash of its secret with its ID and usage metadata. FlatCode uses VS Code SecretStorage; FlatCoworker can remember a connection in the system keychain. A device key can manage the member's scheduled tasks and read available run transcripts. It cannot approve a held action or act as a Portal administrator.

**Loss or compromise.** Revoke the affected key in **Your apps and teams > Device keys** or through the administrator's Gateway controls. Its next request is blocked. Forgetting it locally does not revoke it. Disabling Gateway access blocks managed browser and device requests but does not delete keys, end Portal login, disable OpenClaw chat, remove jobs or revoke external grants. Review schedules, pending actions and audit events. Disconnect or rotate exposed service credentials at the provider and in the Portal. Revocation cannot undo completed work, retract a request already dispatched or erase local copies.

### Files and chat history

**FlatCrate files.** Every member can list and download existing team uploads, including those made before they joined. Only members with file write access can add files. The server checks the grant before receiving and again before publishing an upload. Uploads do not overwrite files. [Migration 0014](portal/README.md#upgrade-and-migration) retains existing upload rights and copies prior service grants. Review them explicitly. The Portal defaults new members to read-only files and services off.

**Browser storage.** Gateway chats are held in tab memory by project, not saved as OpenClaw transcripts. Local files, including generated PDFs, use browser storage scoped to the account, agent and project. They can remain after sign-out. Use a separate browser profile on shared computers. Download needed copies before clearing site data. Local storage is not a backup or an OS security boundary. Sending an attachment, listing files or searching text can share names, content or excerpts with the model without a team upload.

**FlatCoworker storage.** [Gateway chats](flatcoworker/README.md#models-and-privacy) stay in client memory until disconnect, provider switch, quit or detected loss of access. Queued messages and drafts are temporary. Direct chats with a key have encrypted local history scoped to provider, endpoint and key, even if **Remember this connection** is off. Forgetting the key does not delete history. Keyless direct chats are temporary. Protect the OS account, local files, keychain and backups.

**Desktop file access.** Linking or editing a local folder does not sync it to the team. Review the path, operation and provider before allowing a read or write. FlatCoworker has separate switches for automatic local reads, local writes, shared reads and shared document creation. They start off, apply across chats in a project and reset when the model, project, connection or access changes. A read-only team grant does not protect local files from changes. Keep the local Poppler `pdftotext` installation updated. Allowing a PDF read or sending an attachment can share extracted text with the model.

### Agent and task access

**Scope of enforcement.** Gateway service calls require the selected team's grant or a permitted personal connection, subject to applicable agent policy. These checks do not sandbox a workstation or set policy for separate OpenClaw sessions. Gateway members see earlier OpenClaw conversations as read-only history. Members without Gateway access still use OpenClaw chat. Check administrator **Chat As** permissions separately. Report cross-member credential use or unauthorized access to another team's files or tools, regardless of OpenClaw deployment mode.

**Scheduled tasks.** The [Portal and FlatCoworker](portal/README.md#scheduled-tasks) manage the same personal OpenClaw jobs. A device cannot select a different owner or a FlatCrate for a job. New tasks run in isolated agent sessions. Do not rely on interactive model choices, Gateway budgets or client file permissions to constrain them. Session isolation does not imply OS isolation. Check the agent's model, tools, server files and announcement destination. Instructions, summaries and transcripts can contain sensitive data. Closing the app or revoking a key does not cancel scheduled jobs. Pause or delete unwanted jobs separately.

**Shared mode (the default).** All agents run inside one gateway process
under one operating-system account, so the separation between users is
OpenClaw's policy layer, not the kernel. A user who can make their agent run
an arbitrary shell command can reach files that belong to other users' agents
on the same host. Treat shared mode as suitable for a single team that
already shares a workspace, not for mutually untrusting users.

**Per-user mode (`FLATCLAW_GATEWAY_MODE=per-user`).** The Portal supervises a separate OpenClaw gateway, state directory, port and token for each user. For OS isolation, verify that the supervisor actually uses separate Unix accounts and strips Portal secrets from child environments. A non-root supervisor or `FLATCLAW_GATEWAY_ISOLATION=none` can run those processes as the same user. Do not use that configuration for mutually untrusted users. Review the [migration procedure](portal/README.md#upgrade-and-migration) before changing modes.

In shared mode, a report that shows one user reaching another user's data
through the shared account is the documented limit above; it is in scope
whenever it crosses OpenClaw's policy layer instead (for example a hidden
tool that an agent can still call). In per-user mode any cross-user reach —
another user's workspace, agent state or gateway token, or a Portal secret
visible to a gateway — is a vulnerability in the strict sense.

### Services and approvals

**Credentials.** The Portal seals service secrets in SQLite with AES-256-GCM. Protect the vault key separately from the data volume. Local managed connectors use scoped capabilities to obtain the credentials they need; hosted services receive authorization from the server. [Register callbacks and scopes](portal/README.md#service-setup) with the provider. Saving an OAuth app in the Portal does not register or verify the callback. Hiding a setup card is not revocation.

**Team services.** Each member's service permissions are independent of file access. A member authorizes an account once per service. Replacing or disconnecting it affects all managed clients and teams using it. Teammates do not share credentials. Grants limit operations, not which provider records match a team. Allowed searches can return private conversations, code, logs or other data visible to the account. Review provider scopes before upgrading. Self-service and organization defaults grant reads only. Some reads incur charges.

**Google consent.** Review the [Web client, exact callback and scopes](portal/README.md#google-workspace). The Portal binds consent to the browser with signed state and S256 PKCE, verifies the Google email and requests offline refresh. Google scopes can authorize writes even when a member has read-only Gateway access. Protect the app secret and refresh tokens on the server. The [Workspace reader](mcp/public/README.md#google-workspace-reader) receives the member's access token for a read, not the client secret, refresh token or a workstation login.

**Automatic lookups.** Browser chat and FlatCoworker default to automatic approval of eligible service reads and calculations when both the Gateway and client recognize the exact operation. Results can go to the model without a prompt. Turn this off in **Tools & services** for the browser tab or **Auto-approve** for Gateway chats on the desktop device. This does not authorize external changes. Review private searches and treat returned content as untrusted.

**Gateway writes.** Team read/write grants apply immediately. [Team tool reviews](portal/README.md#human-approvals) default to off for each public or private service operation. Before enabling access, check sensitive tools in each team, including destructive operations and actions that spend money or share private data. A review rule never grants access, removes a connector role requirement or decides an earlier request. The Gateway rechecks access before dispatch and claims each managed write before execution. Never retry a write whose outcome is uncertain.

**Web and computer tools.** Built-in web search sends queries to a public search provider and page reading contacts the requested site. Disable either under **Admin > Settings > Built-in tools** if data must not leave your environment. Treat pages and search results as untrusted. On Linux, computer use requires a separate device grant. Chat uses temporary storage and a private display, not the logged-in desktop. In a linked project, commands and GUI applications can change the entire local working folder independently of team file grants.

**Human decisions.** A local **Allow once** is not a Portal decision. Open the trusted Portal or FlatCoworker's Approvals panel, not a link from model output. Check the reviewer account and full request, including SQL, code, costs and destinations. A request link grants no authority to approve it. FlatCoworker retains the verified human session separately in the OS keychain for up to 30 days, or only in memory when storage is unavailable. Use **End Portal sign-in** to clear it on this device. Closing the window does not sign you out.

**Pending actions.** The Portal encrypts proposed arguments and records decisions and outcomes. It checks the originating member, agent, current service permission and, for device proposals, the key again before dispatch with the requester's credentials. A team reviewer also needs service write access. Denial does not dispatch. Approval is not confirmation of execution. The Gateway does not automatically retry a consumed proposal. Check the destination before resubmitting after an uncertain outcome.

Pending Gateway proposals expire after seven days or when their FlatCrate is edited. Queue maintenance clears retained payloads 30 days after a decision or expiry. This is not a retention policy for audit records, jobs, backups, client histories or external providers.

**Built-in tools.** [Gateway utilities](portal/README.md#built-in-tools) default on for members with an active agent, independent of service sign-in. Disable individual tools under **Admin > Settings > Built-in tools**. PDF creation sends the title and text to the Gateway for rendering. The browser and FlatCoworker keep the returned bytes out of model context and do not upload the document automatically. Saving to a team is a separate disclosure. Python runs in a disposable, resource-limited Monty WebAssembly worker without access to host files, network, credentials or installed packages. Results can reach the model. This is not a restriction on OpenClaw shell tools or a direct provider.

## Supported versions

FlatClaw is pre-1.0. Only the latest released tag is supported with security fixes. As the project moves through subsequent releases, only the most recent minor version will receive backports.

## Disclosure expectations

We follow coordinated disclosure. Please give us a reasonable window (typically 90 days, or sooner if a fix is already in flight) before public disclosure. We will credit reporters who follow this process in the release notes for the patched version.
