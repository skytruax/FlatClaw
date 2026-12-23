# FlatClaw Gateway API contract

**Preview in v0.4.13.** FlatClaw Gateway is the Portal API for FlatCode, FlatCoworker and browser chat.
See [administrator setup](README.md#flatclaw-gateway-setup) and [service permissions](../mcp/public/README.md).
Both clients use `/api/flatcode/v1`. Use a different revocable key for each installation. The desktop
uses the same headers and protocol version as the panel. A device key is not an email login or federated SSO.
The panel track and the server track are built against this file. Change it here first, then in both places, in
the same pull request.

`prototypes/control-stub.mjs` speaks this contract with one made-up user. The files in `panel/` are the client, and
`prototypes/connect.mjs` is the same client without VS Code. All were run with the real engine on December 16, 2026.

## 1. The key

- Form: `flatcode_<id>_<secret>`. `id` is 10 characters and public: it is what the admin pages and the log show.
  `secret` is 32 random bytes in base64url.
- The server stores the `id` and the SHA-256 of the secret. The whole key is shown once, when it is created.
- An administrator issues a named key per installation, with an optional expiration date. Revoking a key blocks
  its next request. Access settings and the weekly token limit apply across the user's keys.
- The panel keeps it in VS Code's SecretStorage and nowhere else. It never goes into `settings.json`, a config
  file, the engine's environment, a URL or a log line.

Every request carries:

```
Authorization: Bearer flatcode_…
X-FlatCode-Panel: 7.9.5          FlatCode version or desktop protocol compatibility version
X-FlatCode-Device: <random id>   made by the panel when it connects, so that two laptops can be told apart
```

Use the Portal's HTTPS origin without an API path. The panel accepts HTTP only for local development on loopback.

## 2. Errors

Every error, on every route, has the OpenAI shape, because the engine shows `message` to the user:

```json
{ "error": { "type": "policy", "code": "model_not_allowed", "message": "Kimi K3.1 Pro is not on your list. Ask your administrator." } }
```

| HTTP | `code` | When | What the panel does |
|---|---|---|---|
| 401 | `unknown_key` | unknown, ended or revoked key | forgets the rules, shows the connect page |
| 403 | `flatcode_off` | FlatClaw Gateway is disabled for this user | shows the message |
| 403 | `model_not_allowed`, `tool_not_allowed` | a request for something that is not on the user's list | shows the message, fetches the rules again |
| 426 | `panel_too_old` | the panel is older than the server accepts | asks the user to update FlatCode |
| 429 | `limit_reached` | the user's token limit is used up; `Retry-After` says when it comes back | shows the message |
| 429 | `busy` | no free place at the model; `Retry-After` in seconds | the engine tries again by itself |
| 502 | `upstream_error` | the model or the MCP server failed | shows the message |
| 503 | `inference_unavailable` | the OpenClaw agent or its assigned default is unavailable | check with the administrator |

Messages are written for the user. They never carry a provider's name for an account, a key or an inner address.

## 3. `GET /api/flatcode/v1/session`

Who the key belongs to, and the rules for that user. The panel calls it when it starts, when VS Code gets the
focus after ten minutes or more, every five minutes while it is open, and after any 401 or 403.

The answer carries an `ETag`. With `If-None-Match` and nothing new, the server answers 304 with no body.

```json
{
  "server": { "name": "FlatClaw", "approvalsUrl": "https://control.example/me/approvals", "minimumPanel": "7.9.1" },
  "user": { "name": "Ana Reyes", "id": "5ef0993e4d31c6bfaad54ee7b52e42db2f814b08dd977b0901c21182cb45fed1" },
  "workspaceId": "personal",
  "modelSources": { "ergo": "synthetic", "kimi": "synthetic" },
  "notice": null,
  "managed": { "providers": true, "mcp": true, "rules": true },
  "instructions": "Our code style is in docs/style.md. Ask before you add a dependency.",
  "config": {
    "enabled_providers": ["flatclaw"],
    "model": "flatclaw/ergo",
    "small_model": "flatclaw/ergo",
    "share": "disabled",
    "autoupdate": false,
    "provider": {
      "flatclaw": {
        "name": "FlatClaw Gateway",
        "npm": "@ai-sdk/openai-compatible",
        "options": { "baseURL": "${FLATCODE}/openai", "apiKey": "held-by-the-panel" },
        "models": {
          "ergo": { "name": "Amazon Ergo", "reasoning": true, "tool_call": true,
                    "limit": { "context": 524288, "input": 262144, "output": 32000 } },
          "kimi": { "name": "Kimi K3.1 Pro", "reasoning": true, "tool_call": true, "attachment": true,
                    "modalities": { "input": ["text", "image"], "output": ["text"] },
                    "limit": { "context": 524288, "input": 262144, "output": 32000 } }
        }
      }
    },
    "mcp": {
      "google": { "type": "remote", "url": "${FLATCODE}/mcp/google", "enabled": true, "oauth": false }
    },
    "permission": {
      "edit": "ask",
      "external_directory": "ask",
      "read": { "*": "allow", "*.env": "ask", "*.env.*": "ask" },
      "bash": { "*": "ask", "git status": "allow", "git diff": "allow", "sudo *": "deny" }
    }
  }
}
```

- `config` is a configuration of Kilo's engine, in the engine's own format. The panel writes it into a folder of its
  own that the engine reads last, after the user's and the project's files. The server builds it and is the only place
  that knows the format, so a change of format upstream is a change on the server. It looks at `X-FlatCode-Panel` when
  two formats have to be served at once.
- `${FLATCODE}` is what the panel fills in: the address of its relay (section 6).
- `managed` says what the administrator has reserved. The panel then refuses changes to it and says who manages it.
  `providers`: no providers besides FlatClaw. `mcp`: only the connections in `config`; the person's own are switched
  off. `rules`: what is asked and what is forbidden, and no switch that answers every question with yes.
- `instructions` is text for the agent, from the administrator. It comes on top of the project's `AGENTS.md`.
- Model ids (`ergo`) are ours. The provider's own id, address and key never leave the server.
- The Portal sets `model` and `small_model` to the same assigned default. FlatCode uses it for titles too.
- `limit.context` is the model's real window. `limit.input` is where the panel summarizes the session. A smaller
  `context` in its place makes the engine cut answers to 1,024 tokens near the end (measured).
- `notice` is one short line the panel shows once, for example about planned maintenance.

## 4. Models: `/api/flatcode/v1/openai`

`GET /models` lists the assigned aliases allowed by the user's OpenClaw agent in the OpenAI shape.
`POST /chat/completions` is OpenAI Chat Completions,
streamed or not. Other OpenAI routes answer 404.

For each request the server, in this order:

1. finds the user by the key and refuses if FlatClaw Gateway is disabled for them;
2. checks `model` against the user's list and the current OpenClaw model policy, and resolves that alias to one provider;
3. checks the user's weekly limit across devices (uncached input plus output, resetting Monday at 00:00 UTC);
4. takes a place at that model, or answers `busy` with `Retry-After` before starting the response;
5. builds the request to the provider from the fields on this list and drops every other one:
   `messages`, `tools`, `tool_choice`, `parallel_tool_calls`, `temperature`, `top_p`, `stop`, `seed`,
   `response_format`, `reasoning_effort`, `stream`, `max_tokens`, `max_completion_tokens`.
   It puts in the provider's model id and key, lowers the answer limit to the model's, and asks for usage;
6. passes the answer on as it comes, and stops the provider's request when the panel goes away;
7. adds the counts to the user's day: requests, input, cached input, output. Nothing else is written down.

The Portal forwards directly to the alias's Chat Completions endpoint (including SGLang), never to an
OpenClaw chat session. A device cannot supply the backend, address or provider credentials. There is no
automatic failover. A removed or disallowed route disappears from the session and model list. If the agent or
its default is unavailable, session refresh returns 503. An unassigned or disallowed model returns 403 on
completion. An unavailable provider returns 502. Retrying a brief
429 uses the same destination. The model routes never store or log prompts or answers, even on an error.

## 5. Connections: `/api/flatcode/v1/mcp/<service>`

MCP over Streamable HTTP. Each device POST is stateless. `<service>` identifies a managed service such as `google`, `jira` (including Confluence), `slack`, `fireflies`, `figma` or `figma_canvas`. The Portal stores a member's service grant once. Each request is authorized against the selected workspace. A personal credential, a hosted OAuth connection and a paired Canvas document may offer different operations.

- `tools/list` filters tools against current OpenClaw policy and connector restrictions, including excluded
  server file operations (section 9 of the architecture).
- `tools/call` checks the same list again. A refused call is a normal MCP result with `isError: true` and one
  sentence for the user.
- A tool that needs approval is not carried out. The server stores the composed request and answers:

  ```
  Not done yet. This action needs approval (FC-0123456789ABCDEF0123). Tell the user to review it at
  https://control.example/me/approvals, and do not try again.
  ```

  The Portal records the reviewer's decision. Before dispatching an approved action with the user's credentials,
  it rechecks the device key and current access. For a `flatcrate.action` the Gateway also checks the credential binding and current tool definition. A consumed approval cannot dispatch a second time. A pending response is not proof of execution. Permitted reads can run immediately.

### Team tool reviews

The team grant controls access. Review defaults to off. An administrator can select individual reads or
writes for review on public or private team services. Listed aliases of one Jira operation share a rule.
The Gateway builds `tools/list` metadata from its own policy, never a connector's annotations. It sends
at most one of these booleans set to `true` in each tool's `_meta`:

- `flatclaw/automatic`: an eligible lookup or built-in. `flatclaw/authorized`: an authorized direct operation.
  Browser chat and FlatCoworker respect the user's lookup preference for both.
- `flatclaw/requiresApproval`: submit for review without an extra client prompt. Echo this expectation
  in `tools/call.params._meta` so removing a rule cannot turn a review submission into an automatic write.
  The server applies the review even when clients omit the marker. A reviewed direct tool is sealed as
  `flatcrate.tool` and rechecked at dispatch. Only the deciding member receives its output.
- `flatclaw/automaticWrite`: an authorized managed write. Browser chat and FlatCoworker generate a
  fresh random `tools/call.params._meta["flatclaw/writeId"]` (32 lowercase hexadecimal characters) per
  invocation. Never take it from the model. The server generates a claim ID for ordinary MCP clients
  without one. Only clients supplying their own ID can deduplicate across separate requests.

`toolRevision` changes when applicable team rules change. Recheck the session and exact tool before
dispatch. Missing or conflicting markers are not permission to suppress a client prompt.

The Gateway checks the current team grant, credentials, tool and administrator policy, then records a
single-use claim before execution. This does not decide an existing approval. A lost reply, rejection or
unconfirmed outcome must not trigger a retry. Query the original approval for status, never a new mutation.

### Account activity in FlatCoworker

`GET /approvals` uses the device key without a workspace header or query parameters. It lists the member's
OpenClaw and managed Gateway requests using the same routing as Portal. `pending` and `resolved` each contain
up to 50 newest entries: `source` (`agent` or `gateway`), `service`, `at` (Unix milliseconds), optional managed
`reference` (`FC-` and 20 uppercase hexadecimal digits) and, for resolved entries, `decision`. An authorized
requester may receive `executionSummary` on a completed Gateway Jira create only, for example
`Created Jira issue [DEMO-42](https://example.atlassian.net/browse/DEMO-42).` A rejected Jira creation can
return `rejection` (`jira_project`, `jira_type`, `jira_access`, `jira_fields` or `jira_limit`); automatic
calls use `result._meta["flatclaw/rejection"]`. No raw error or generic result text is returned. `incomplete`
indicates a partial scan and `truncated` indicates more entries in Portal. No request arguments, session keys,
agent IDs or decision endpoint are available here. Only a human Portal session can decide an approval.

The desktop verifies the human session against the connected account and origin before showing request details.
The native host can retain it separately in the OS keychain until its expiry, at most 30 days, or in memory
if secure storage is unavailable. Dismissing the private window does not decide a request. A panel decision
rechecks the pending item and sends only `toolCallId` and `decision` to `POST /api/portal/approvals/resolve`
with the human session and matching Origin. Never send the session to a model, renderer or device endpoint.

`/scheduled-tasks` uses the same device identity and existing member scheduler, without a workspace header or
owner override. Older Gateways can return 404 on either list; only then does the desktop open the corresponding
Portal view instead. The private window reuses one human sign-in for this connection and checks the session
against the Gateway account before showing a protected page. Without an account ID, use a separate browser.
Never replay a mutation or send a device credential to a Portal page.

## 6. The relay in the panel

The engine never gets the key. The panel runs a small HTTP relay on `127.0.0.1`, on a free port, and gives the
engine `http://127.0.0.1:<port>/<nonce>` in place of `${FLATCODE}`. `nonce` is 24 random bytes, new for every start.

The relay
- answers only paths that begin with the nonce, and only requests whose `Host` is `127.0.0.1:<port>`;
- passes on `/openai/…` and `/mcp/…` to `<server>/api/flatcode/v1/…`, and nothing else;
- removes any `Authorization` header from the engine and adds the key and the two `X-FlatCode` headers;
- streams both ways and keeps nothing;
- tells the panel when the server answers 401 or 403, so that it asks for the rules again.

Why: on Linux, any program of the same user can read another process's starting environment. With the key in the
engine's environment, the agent's own shell could print it. Tried on December 16, 2026: it could, and with the
relay it found nothing in the environment, the process or the files.

## 7. Versions

`v1` in the path changes only when an old panel would break. New fields may be added at any time, and both sides
ignore fields they do not know. The server keeps serving the panels it lists as accepted, from `minimumPanel` on.

## 8. Workspace files

`GET /api/flatcode/v1/workspaces` returns `{ workspaces: [{ id, name }] }`. The id `personal` is the user's
own file area. Other ids are administrator-assigned shared folders. `GET /api/flatcode/v1/workspaces/<id>?path=…`
lists a directory as `{ files: [{ name, path, directory, size }] }`. Paths are relative to that space.
`GET` with `&download=1` returns file bytes. `POST` with `?path=<relative-file>` uploads a new file as the raw
body, never overwriting an existing file. Every request uses the device key and rechecks the user's membership.
Uploading to a shared space makes a file visible to its members. The desktop app shares explicit attachments and authorized file listings and reads with the selected model. Scoped automation is optional and separate from service lookup consent. It extracts PDF text locally. A linked local project stays on the device and is never part of the server workspace listing.

## 9. FlatCrates

Send `X-FlatClaw-FlatCrates: 1` on workspace discovery to include entries with `kind: "flatcrate"`, `id` matching `crate-[0-9a-f]{32}`, `name` and the caller's `files` grant (`read` or `write`). Older servers omit `files` and give every member upload access. Older clients retain their folder list. File operations specify the workspace ID in the path. The Gateway checks membership on every request and requires write permission both before receiving and before publishing an upload. Maximum raw upload: 50 MiB. Maximum download: 500 MiB.

For a FlatCrate send `X-FlatClaw-Workspace: <id>` on session, model and MCP requests. Omission means personal; an unknown or inaccessible crate returns 403, never a fallback. An app must not open a crate on a server that does not confirm its `workspaceId`. The `user.id` on the session is opaque, stable across key rotation and scoped to the Portal origin. Separate history, drafts, timers and active connections by origin, identity and workspace. A workspace selects one tool policy, not the union of all groups.

`modelSources` is optional display metadata keyed by model alias (`synthetic`, `sglang`, `primary`). The server verifies routing independently. Do not interpret provider names as model IDs or grant a model merely because it exists in the catalog. A device holding the legacy `default` alias keeps it until its administrator updates the profile.

## 10. Reasoning and service permissions

`reasoning` is an optional map of assigned aliases to `{ levels, default, locked }`. For example, `{ "ergo": { "levels": ["max"], "default": "max", "locked": true } }`. A null default means the provider decides. Only offer levels in the selected model's list. An explicit unlocked choice sends `reasoning_effort` on each completion, including tool continuations. Omit it for automatic or locked use. The Gateway always applies the locked value, rejects unsupported choices and checks current policy again before dispatch. These options do not change private or standalone providers.

Each member has a separate grant for each service: Off (no grant), Read only (reviewed reads), or Read and write (subject to all other policies). Service access does not grant file uploads. Disabled services do not reappear in a personal session when the last FlatCrate removes them. `workspaceRevision` changes on group edits, including changes that leave the list of service IDs unchanged. Refresh the tool list before reuse.

**Browse integrations** is a catalog, not an access list. Personal selections and administrator defaults apply to personal sessions. A team can separately allow member selections. These selections grant reviewed reads only, never writes or automatic approval. Clients use the validated `config.mcp` for the current workspace, not the union of the catalog and team grants.

`toolRevision` is an optional opaque value for the active connection inventory. Invalidate discovery on changes to either revision, even if the relay URLs are identical. Rediscover tools before using a saved selection. No revision is an authorization grant. A revoked key, lost membership or changed identity must not cause an automatic retry in another workspace.

When changing only the model, preserve the current account, workspace, project, conversation and unsent draft. Do not submit a turn on selection. On the next explicit send, enforce the current model list and reasoning policy. Service authorization is independent of model selection.

## 11. Portal browser chat

The Portal's browser client uses the signed-in member's session at `/api/portal/me/gateway`, not a device key. It sends `X-FlatClaw-Account` and `X-FlatClaw-Agent` to detect stale tabs. These are assertions about the session, not a way to choose another user. Writes require a matching Origin. The browser does not relay tokens or resolve approvals through this API.

- `GET /workspaces` always includes the member's FlatCrates. All other requests require `X-FlatClaw-Workspace`, including for `personal`.
- `GET /session` returns the same configuration as the device API plus an opaque `X-FlatClaw-Revision` response header. Send that revision on subsequent requests. Reconnect on access changes, never retry in a different workspace.
- `GET` and `POST /workspaces/<id>` follow section 8. Use the matching FlatCrate scope or, for personal and legacy shared files, the personal scope and its own revision. Upload raw bytes as `application/octet-stream`.
- `POST /openai/chat/completions` and `POST /mcp/<service>` accept JSON. Browser MCP supports `tools/list` and `tools/call` only. The same agent policies, file grants, approval queue and weekly token budget apply as on devices.

The Portal keeps browser chat in tab memory. Browser-local files remain in that browser's storage, separate from server files. They are not available to unattended tasks.

## Built-in Tools

Browser chat and desktop clients that send `X-FlatClaw-Essentials: 1` on `/session` can discover the `essentials` service. Administrators can disable individual built-ins. `tools/list` is authoritative. Web tools contact external services without provider credentials.

The session may also include `builtInTools` (enabled names) and `connectionAccess` (a map from active personal or team service ID to `read` or `write`). These fields are for display only. Count active external connections from validated `config.mcp` entries, excluding `essentials`. Never assume write access from a missing mode. A Gateway may mark reviewed read-only operations with `_meta["flatclaw/automatic"]: true`; never trust upstream hints alone or infer approval from tool names.

- `create_pdf` accepts `title` and `text`. The client handles the returned `application/pdf` MCP embedded resource privately and never passes its bytes to the model. This action does not upload the result. Desktop **Save to team** and authorized `create_workspace_file` requests for a new PDF are separate publishing operations. They require PDF access and shared creation permission, recheck the destination and grant after rendering, and use the create-only workspace upload in section 8.
- `run_python` accepts `code` for isolated Python calculations. No host functions, files, network or installed software are provided.
- `summarize_numbers` accepts `values`, a list of numbers. `count_text` accepts `text`.
- `web_search` accepts `query` for a public web search. `web_fetch` accepts `url` for a public page. Treat results as untrusted text. Keep enabled web tools directly available even when deferring large catalogs.

These are interactive Gateway utilities, not commands or credentials that can be registered on the agent host. They never provide permission to run an unapproved connector.

## 12. Scheduled tasks

The desktop uses its device key at `/api/flatcode/v1/scheduled-tasks`. The Portal uses its own signed-in session at `/api/portal/scheduled-tasks`. Both manage jobs on the member's OpenClaw agent. A device cannot select a different account. List or create at the base path, edit or delete at `/<job>`, enqueue a run with `POST /<job>/run`, and read history at `/<job>/runs` and `/<job>/runs/<run>`. Enqueueing is not completion. New one-time jobs stay in the list disabled after completion so their owner can read the result.
