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

- [FlatCode](flatcode/README.md), [native FlatCoworker](flatcoworker/README.md), the [FlatClaw Gateway preview](portal/README.md#flatclaw-gateway), device authentication, team files, connector permissions and approvals.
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

For **v0.4.12 (December 21, 2026)** use the [FlatCode 7.9.5 VSIX published with v0.4.11](https://flatclaw.org/flatcode/#download) or [build FlatCoworker 0.3.4 from source](flatcoworker/README.md#build-from-source). There are **no new native installers**. The v0.4.9 ZIPs are historical, unsigned builds of FlatCoworker 0.2.0; the Mac app was not notarized. Checksums detect byte changes but do not establish publisher identity. Keep OS protections enabled.

Start with non-sensitive material and a trusted project. Review file changes, commands, service destinations and tool arguments. Treat instructions found in files and tool results as untrusted. Do not send device keys, provider tokens, pairing codes, temporary relay addresses, raw logs or customer data in a report.

## Security model, in brief

**Network and providers.** Expose the Portal through trusted HTTPS ingress. Keep OpenClaw RPC, the credential bridge, local MCP servers and private inference internal. Restrict outbound access separately. The selected model receives the submitted context, which can include project content, attachments, tool results and earlier turns. Switching to a hosted model in the same chat can disclose earlier private context. Direct providers bypass Gateway policy, and remote indexing can send code to an embedding provider independently of chat.

**Device access.** Browser sign-in, a service grant and an app device key are distinct. A key is a bearer credential for a member, not a hardware lock or a key for one team. Use one per installation and set an expiration. The Portal shows it once and stores a hash of its secret with its ID and usage metadata. FlatCode uses VS Code SecretStorage; FlatCoworker can remember a connection in the system keychain. Protect the local user account and its chat and project data.

**Loss or compromise.** Revoke the affected key in **Your apps and teams > Device keys** or through the administrator's Gateway controls. Its next request is blocked. Disconnecting an app locally does not revoke the key. Disabling Gateway access blocks all devices but does not delete keys, end Portal login or revoke external grants. Review pending actions and audit events. Disconnect or rotate exposed service credentials at the provider and in the Portal. Revocation cannot undo completed work, retract a request already dispatched or erase local copies.

**FlatCrate files.** Every member can list and download existing team uploads, including those made before they joined. Only members with file write access can add files. The server checks the grant before receiving and again before publishing an upload. Uploads do not overwrite files. [Migration 0014](portal/README.md#upgrade-and-migration) retains existing upload rights and copies prior service grants. Review them explicitly. The Portal defaults new members to read-only files and services off.

**Team services.** Each member's service permissions are independent of file access. A member authorizes an account once per service. Both apps reuse it across permitted teams, but teammates do not share credentials. Grants limit operations, not which provider records match a team. Allowed searches can return private conversations visible to the account. Use provider-side restrictions for narrower data boundaries. Canvas pairing covers the entire open document for that member and FlatCrate. Disconnect the plugin separately when finished.

**Desktop files.** Linking or editing a local project in FlatCoworker does not upload it to the team. Normal chat can request a folder listing or file read without an attachment. Before approving, check the local or server location, path and model provider. Names and file contents can be sensitive. The app runs a locally installed Poppler `pdftotext` to extract PDF text. Keep it updated. Local extraction does not keep the text private from the model when you approve a read or send an attachment.

**Scope of enforcement.** FlatClaw Gateway checks the current device, account, model assignments and applicable OpenClaw policy. Service calls also require the selected team's grant or a permitted personal connection. This does not sandbox a workstation, change permissions on a local repository, or impose desktop grants on OpenClaw browser chat. Report cross-member credential use or unauthorized Gateway access to another team's files or tools, regardless of OpenClaw deployment mode.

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

**Credentials and approvals.** The Portal seals service secrets in SQLite with AES-256-GCM. Protect the vault key separately from the data volume. Local managed connectors use scoped capabilities to obtain the credentials they need; hosted services receive authorization from the server. A service disconnect affects both managed apps and all teams using that account. Hiding a setup card is not revocation.

**Google consent.** Review the [Web client, exact callback and scopes](portal/README.md#google-workspace). The Portal binds consent to the browser with signed state and S256 PKCE, verifies the Google email and requests offline refresh. Google scopes can authorize writes even when a member has read-only Gateway access. Protect the app secret and refresh tokens on the server. The [Workspace reader](mcp/public/README.md#google-workspace-reader) receives the member's access token for a read, not the client secret, refresh token or a workstation login.

Managed Google Workspace, Atlassian Cloud, hosted Slack and Fireflies, Figma and Figma Canvas writes require Portal approval. Mailbox, cPanel and company tools can act directly. Local prompts are not a substitute for server-side enforcement. Gateway proposals can contain sensitive arguments. The Portal encrypts them, checks access again on approval and records outcomes. Pending Gateway proposals expire after seven days or when their FlatCrate is edited. Queue maintenance clears retained payloads 30 days after a decision or expiry. This is not a retention policy for audit records, backups, client histories or external providers.

## Supported versions

FlatClaw is pre-1.0. Only the latest released tag is supported with security fixes. As the project moves through subsequent releases, only the most recent minor version will receive backports.

## Disclosure expectations

We follow coordinated disclosure. Please give us a reasonable window (typically 90 days, or sooner if a fix is already in flight) before public disclosure. We will credit reporters who follow this process in the release notes for the patched version.
