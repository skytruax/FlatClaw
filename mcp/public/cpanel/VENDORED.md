# Vendored: cPanel MCP server

This folder is third-party code, copied into FlatClaw so that the control image
builds without fetching it, and changed to fit the platform.

| | |
|---|---|
| Upstream | https://github.com/0xHayd3n/cPanel-MCP-Server |
| Commit | 4d02ba65f67b4b7ee147d17930141ba3b9f1ca94 (April 17, 2026) |
| Copied | July 15, 2026 |
| License | ISC. Upstream declares it in `package.json` and ships no license file, so the ISC text is in `LICENSE` here with the upstream project named as the copyright holder. |

This folder stays under ISC, and the changes made here are offered under the
same terms. For other components, see the [repository license notes](../../../README.md#license).

## What was changed

- **Credentials come from the Portal.** `src/cpanel-api.ts` can fetch the
  account's user name, API token and server address through the Portal's
  capability-token bridge (`CAPABILITY_TOKEN` and `PORTAL_BASE_URL`). The
  Portal stores the credential and the server can cache it in memory. The
  three direct `CPANEL_*` credential variables still take precedence together;
  leave them unset in managed deployments.
- **A smaller tool set on request.** `CPANEL_MCP_TOOLSET=core` reduces the
  tool list for smaller contexts. It still includes write operations. See the
  [Gateway access limits](README.md#flatclaw-gateway-preview).
- **Shorter tool descriptions for the model.** `src/tool-compress.ts` trims
  descriptions and parameter text at registration. The source keeps the full
  wording.
- **A catalog mode.** `src/catalog-wrapper.ts` can expose three meta-tools
  (help, describe, call) in place of the full list (`CPANEL_MCP_MODE`).
- **File transfer with the agent's workspace** (`src/tools/files.ts`): ranged
  reads, search inside files, download to and upload from the workspace.
- **Smaller fixes** in `dnssec`, `email-auth`, `email-filters`, `features`,
  `metrics`, `php`, `security`, `ssl` and `wordpress` under `src/tools/`.
- **Removed:** upstream's `.clinerules`, a note for one coding assistant.

`diff -r` against the commit above shows every line.

## Updating

Clone upstream at the commit you want into a scratch folder, compare it with
the commit above to see what upstream changed, apply those changes here, and
update the commit and date in the table.
