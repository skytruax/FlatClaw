# FlatCode: architecture

FlatCode is the coding agent of FlatClaw, as an extension for VS Code. It can connect directly to a model provider.
Choosing **FlatClaw** as the provider connects it to **FlatClaw Gateway** with the Portal address and a device key.
An administrator assigns the models, company connections and limits for each person in the Portal.

The extension itself is Kilo Code (MIT license) with our name and a thin layer of our own. We do not maintain a coding
agent. Kilo keeps developing it, and we follow reviewed releases.

Read next: [CONTRACT.md](CONTRACT.md) for the interface and [UPSTREAM.md](UPSTREAM.md) for how we follow Kilo.

**Gateway preview.** FlatClaw v0.4.12 enforces per-member grants in the Portal API. It uses
the OpenClaw gateway for agent policy. Each app runs its own conversation and the Portal forwards authorized
model requests directly to the provider. There is no separate Gateway service or second OpenClaw chat.
FlatCoworker uses the same API and can also connect directly to a provider. It keeps the device key in
OS-protected storage when available. See [FlatClaw Gateway setup](README.md#flatclaw-gateway-setup).

## 1. The picture

```
 The developer's computer                         The FlatClaw control server (the Portal)
 ┌──────────────────────────────────────┐         ┌───────────────────────────────────────────────┐
 │ VS Code                              │         │  Admin pages: users, connections, catalog     │
 │  ┌────────────────────────────────┐  │         │                                               │
 │  │ FlatCode = Kilo Code + layer   │  │  HTTPS  │  FlatClaw Gateway: /api/flatcode/v1           │
 │  │                                │  │ one key │   session   who this is, and their rules      │
 │  │  our files      connect page,  │  │ ──────► │   openai    models ─► provider key added here │ ─► SGLang, or a
 │  │                 provider, relay│  │         │   mcp       connections, review if requested  │    hosted provider
 │  │  Kilo's panel   chat, diffs    │  │         │                                               │
 │  │  Kilo's engine  files, shell   │  │         │  Vault, tool rules, approvals, audit log      │ ─► Google, Jira,
 │  └────────────────────────────────┘  │         │  OpenClaw gateway: the person's agent         │    the company's
 └──────────────────────────────────────┘         └───────────────────────────────────────────────┘    own systems
   Local edits and commands run here.               Provider keys and service credentials stay here.
```

## 2. Two ways to use it

| | With a provider of your own | With FlatClaw Gateway |
|---|---|---|
| Models | supported providers and compatible endpoints | assigned models allowed by the user's OpenClaw agent |
| Connections (MCP servers) | set up by you | company connections run on the server; managed mode turns off your own |
| What the agent may do | your choice | the Portal checks company tools; panel rules guide local actions |
| Approval | the question in the panel | the approvals page for tools selected for team review or held by a connector |
| How you start | pick a provider in the settings | the connect page, or FlatClaw in the list of providers |

FlatClaw is the first entry in Kilo's own list of providers. Choosing it opens Kilo's own dialog, which asks for the
server's address and the key. On the first start, FlatCode shows a connect page with the same two fields and a link for
people who use a provider of their own.

Nothing of a person's own settings is changed. FlatClaw's rules lie in a separate place that the engine reads last.
Disconnecting takes them away, and the person's own settings count again.

The member connects a service once in `/me/flatcrates`, then uses a separate device key for each installation. The apps do not repeat OAuth for each project. Each member uses their own credentials. Canvas pairing is scoped more narrowly to a member, a FlatCrate and an open document.

FlatCode offers the workspace picker before starting the managed engine on first connection. A new project reuses the account and starts in Personal unless the user chooses a team. FlatCoworker shows team shortcuts beside Personal. A model switch stays in the same conversation; a workspace switch changes the session namespace. Clients refresh discovery on permission or credential changes. The Gateway checks authorization again on each dispatch.

## 3. Rules that settle arguments

1. **The server decides.** What must hold is checked on the server. A rule that only the panel applies is a help for an
   honest user and no protection: the laptop belongs to the person sitting at it.
2. **One key per installation.** The managed extension receives a device key, not a provider key, Google or Jira
   token or Portal password.
3. **The layer stays thin.** In this order: a setting Kilo already has, a value in the rules from the server, a file
   of our own, and only then a change to something of Kilo's. Every change we make is one we carry through every
   release.
4. **One person, one set of rules.** FlatCode uses the users, the connections, the tool rules, the approvals and the
   audit log that FlatClaw already has. Nothing is set up twice.
5. **No inference transcript in the Portal.** The model routes count requests and tokens, not prompt or answer text.
   Uploaded files and sealed requests awaiting approval are separate. FlatCode keeps its own local session history.
6. **Part of FlatClaw.** The code lives in this folder and in `portal/`, ships in FlatClaw's releases, and has a page
   on the FlatClaw website. It is not a second product with its own repository.

## 4. The parts

| Part | Where | What it does |
|---|---|---|
| The layer | `layer/apply.py` | Turns a package of Kilo Code into a package of FlatCode: name, mark, our own ids, Kilo's account and services out, our files in. It stops when Kilo has moved something it expects |
| The source step | `build/source.py` | What needs Kilo's source: the name in the engine's instructions and code, no address of Kilo, folders of our own, and the engine's help on itself (`layer/WHERE.md`) |
| Our files in the panel | `panel/` | `extension.js` starts everything. `server.js` is the connection, `relay.js` holds the key, `engine.js` hands over the rules, `provider.js` puts FlatClaw among the providers, `display.js` adds font colors and reasoning height to Display, `connect.html` is the first page |
| The contract | `CONTRACT.md` | Everything the two sides say to each other |
| The stand-in server | `prototypes/control-stub.mjs` | Speaks the contract with one made-up user, so that the panel can be built and tested without a Portal |
| The server side | `portal/lib/flatcode/`, `portal/app/api/flatcode/v1/` | Keys, rules, inference, connections, shared files and usage |
| The admin pages | `portal/app/(admin)/admin/` | Per-user access and device keys, model and workspace catalog |
| The user's page | `portal/app/(user)/me/approvals/` | Waiting approvals from the agent and managed clients |
| The website page | `web/app/flatcode/` | What it is, how to start, the downloads |

## 5. What happens

**A person starts.** The administrator enables **FlatClaw Gateway** on the user's page, selects models and a
default, then chooses **Save access**. Team permissions are set in **FlatCrates**. The member creates a device
key for each installation, enters the Portal address and key in FlatCode and sees the assigned default model.

**A message.** The engine calls the model through the relay. The server checks the key, the model and the limit, waits
for a free place, adds the provider's key and streams the answer back. The engine reads and changes files and runs
commands on the laptop, and asks first where the rules say so.

**A connection.** A Google send requires write access in the selected FlatCrate and permission under the agent's
tool policy. The Node connector composes the request. By default the Gateway claims it once, rechecks access and
sends it. Administrators can select individual reads or writes under **Team tool reviews** for public and private
services. For a selected tool the Gateway seals the request and waits for a human decision before dispatch.
Saving a FlatCrate edit expires its pending Gateway requests. Turning review off never executes a pending request.
Independent connector policies still apply.
The [Workspace MCP reader](../mcp/public/README.md#google-workspace-reader) handles selected reads, never changes.

**The administrator changes a rule.** The panel notices within five minutes, or at once when the server refuses
something. It writes the new rules and has the engine read them again as soon as no session is running. What the server
checks holds immediately.

**A key is revoked.** The next request is refused, the rules are forgotten, and the connect page is back.

**Kilo publishes a release.** Maintainers [review the upstream changes](UPSTREAM.md#4-taking-over-a-release-of-kilo)
before changing the pin. Publishing a new VSIX is separate from releasing the Portal. A manually installed
package does not update itself. See [PUBLISHING.md](PUBLISHING.md).

## 6. Who enforces what

| Rule | On the server | In the panel |
|---|---|---|
| Who may use FlatClaw Gateway, and until when | yes | |
| Which models, how many tokens a week, how many requests at once | yes | shows only the allowed models |
| Which connections and which of their tools | yes | shows only the allowed tools |
| FlatCrate membership and file upload rights | yes | FlatCode can offer upload even when the server will refuse it |
| Team tool reviews and connector-required approvals | yes | FlatCoworker and browser chat submit for review without a second prompt |
| Asking before a file is changed or a command is run | | yes |
| Commands that are never run, files that are never read | | yes |
| No other providers, no connections of one's own | | while connected to FlatClaw Gateway |
| When a long session is summarized, how long an answer may be | caps the answer | yes |

Say this plainly to administrators: the right-hand column guides a person, and that person could get around it on
their own computer. For example, a project's own file can turn a command we forbid into one the panel asks about,
because the engine goes by the order in which rules are listed. It is there so that the agent asks, not to lock the
person out.

## 7. The panel side

Kilo's extension and its pages are left as they are, except for the layer. Our entry file starts first, then starts
Kilo's extension. Three seams connect the two:

1. **The engine's settings.** Kilo's code asks for extra environment values each time it starts its engine. The layer
   points that one question at `engine.js`, which answers with a folder of ours (`KILO_CONFIG_DIR`), our own session
   database, and the switches that turn Kilo's services off. The folder holds one file with the rules. The engine reads
   it after the user's and the project's files, so it wins. A project's `AGENTS.md` and `CLAUDE.md` still count.
2. **The pages.** Kilo's pages and its extension talk in messages. `provider.js` stands between them: it adds FlatClaw
   to the list of providers, takes over when a person connects or disconnects it, and answers "your administrator
   manages this" when a person tries to change something that is managed.
3. **The relay.** The engine gets the address `http://127.0.0.1:<port>/<random>` and nothing else. The relay adds the
   key and passes the request on to the server (CONTRACT.md section 6).

Because all ids are our own, FlatCode and Kilo Code can be installed and used side by side. Each has its own engine,
sessions, settings and, when built from source, its own folders ([layer/WHERE.md](layer/WHERE.md)). They share the files of a
project (`kilo.json`, `.kilo/`), so a project set up for one works in the other.

### Unfinished to-dos

Kilo stores the checklist in the local [session database](layer/WHERE.md), in `todo` rows keyed by session ID
and position. `todowrite` replaces the whole list in one transaction. Compaction summarizes messages, not these
rows. A queued user message can supersede a turn after the current step drains. Finishing the new reply does not
automatically resume the old task.

`panel/model-timer.js` tracks open views. `panel/todo-queue.js` keeps a short-lived, opt-in watch per root chat
in the extension host. It reads the board through `session.todo`, never by opening SQLite. A new send invalidates
checks in progress. A reminder requires a matching completed reply, idle status, unchanged board and session,
an available tool model and no pending decision, unfinished goal, wakeup or running job. It uses `promptAsync`
with a synthetic background part, not a new user instruction. No new Gateway endpoint or permission is involved.

The reminder includes terminal rows so the agent can preserve them when updating the list. The host does not
check off work, retry uncertain delivery or save a second copy of the board. Only the watch expires, not the list.

## 8. The server side

The Portal stores Gateway state in SQLite. [Migrations 0011 through 0014](../portal/README.md#upgrade-and-migration)
cover device and model access, usage, approvals, teams and permissions.

**`flatcode_keys`**: `id` (the public part), `user_id`, `secret_hash`, `label`, `created_by`, `created_at`,
`expires_at`, `revoked_at`, `last_used_at`, `last_panel`, `last_device`. Never in `agent_capabilities`: those tokens
are in plain text, one for each scope, and only for calls from inside the container.

**`flatcode_access`**, one row for each user: `enabled`, `model_ids`, `default_model_id`, `services`,
`weekly_token_limit`, `workspace_ids`, `instructions`, `reasoning`, `updated_at`, `updated_by`.

**`flatcode_usage`**: `day`, `user_id`, `key_id`, `model_id`, `requests`, `refused`, `input_tokens`,
`cached_tokens`, `output_tokens`. One row for a day, a key and a model.

**`flatcode_approvals`**: a request sealed with the vault key, its user, device, agent, service and tool, expiry,
decision and confirmation reference. Requests expire after seven days. Queue activity clears sealed contents
30 days after the decision. Existing agent approvals remain in OpenClaw transcripts.

`flatcode.catalog` holds shared folder names and aliases, without addresses or credentials. The Portal's existing
OpenClaw config writer publishes primary model IDs to `models.providers.openai`. A deployment can also register
one text model on `flatclaw-private`. Each provider has its own address, key and limits. Aliases without a provider
use `openai`. Legacy `default` assignments follow the agent's primary until replaced; new profiles select named models only. FlatCode uses the user's starred Gateway default for titles too.

**FlatCrates** scope managed requests to one membership. `flat_crate_members.files` controls shared files.
`flat_crate_member_services` records read or write access per team, user and service. An absent grant means Off.
`flat_crate_managed_services` prevents a fallback to Personal even when the last team grant is removed.
[Saving an edit](../portal/lib/flatcode/crates.ts) increments the revision, invalidates the team's scoped connector
tokens and expires pending team proposals. Models and weekly budgets still belong to the user.

The [file handler](../portal/lib/flatcode/workspaces.ts) keeps `flatcode-workspaces/crates/<id>` separate from
traditional shared folders and personal workspaces. Membership permits listing and downloading. Uploading requires
file write access at the start and again before publishing a new file. Older clients need not interpret the
[file mode](CONTRACT.md#9-flatcrates) for the server to enforce it. A linked FlatCoworker project remains local.

**Synthetic passthrough** uses this same primary provider. Admin import reads Synthetic's public model list
without credentials and rechecks the selected upstream IDs on save. It registers aliases marked
`passthrough: "synthetic"` with context and output capped by the tenant's settings. Registration and request
routing both require the Synthetic Chat Completions endpoint and a configured key. The model-only assignment
editor updates the user's aliases and default without enabling access or replacing other permissions.

**OpenClaw decides model permissions.** On session refresh, model discovery and completion, `model-policy.ts`
reads the user's gateway configuration and calls `models.list` with the agent ID and `view: "provider-config"`.
The connection requests `model-selection-policy`. Each assigned model must have `manualSelectionAllowed: true`,
a matching provider and model in the live configuration, and a Chat Completions address matching the server setting.
Gateway assignments can narrow the agent's choices. They cannot override a denial. Provider settings supply the credential because
OpenClaw redacts it in `config.get`. Neither a device request nor a fallback list chooses the destination.

The client already runs the conversation and tools. Calling OpenClaw's own chat endpoint would run a second agent
turn. Instead, after authorization, the Portal sends the completion straight to the selected provider. Only that
provider performs inference. A hosted model receives the prompt and any tool results included in the conversation.

The standard panel rules are in `portal/lib/flatcode/panel-config.ts`. An administrator
changes what one person may use. That is data, like a connection: every change goes to the audit log.

**The model route** does what CONTRACT.md section 4 says. Places at a model are counted in memory, which is right
for one Portal process. Weekly limits count uncached input and output across the user's device keys, starting
Monday at 00:00 UTC. Budget reservations also live in that process. Agents call the provider separately;
size client concurrency to leave capacity for the agents. No place is reserved automatically.

**The connections route** offers assigned MCP services over HTTP. It uses the same managed service configuration
as OpenClaw. With one OpenClaw gateway per user, local connectors run under that user's Unix account. For remote
services the Portal supplies the credential. The route checks the service assignment, the current OpenClaw global
and agent tool policies and connector restrictions when listing and calling tools. See `portal/lib/flatcode/connections.ts`.

## 9. Dangers, and what answers them

| Danger | Answer |
|---|---|
| The agent is talked into printing the key | The key never reaches the engine, its environment or a file. Only the extension has it. Tested: the agent's shell searched every program's environment and every file of the user and found it nowhere |
| The agent calls the relay by itself, from its shell | It can, and gets only what its tools already give it: the server applies the same rules and approvals |
| A stolen laptop or key | Issue one bearer key per device. Keys can expire and can be revoked individually. Last use is recorded |
| A text the agent reads tells it to send something out | Restrict write access and select sensitive tools for review. Team reviews are off by default |
| A connector receives a local path that would be used on the server | The Gateway excludes server-path Drive transfers, Jira attachment transfers and selected cPanel file tools. These restrictions are separate from workspace file access. |
| One person uses up the shared model | Optional weekly limit for each user, bounded model concurrency, and counts on the user's page |
| Prompts in a log | The routes log ids, counts and field names. A test sends a marked text and looks for it in the logs and the database |
| Kilo changes something we rely on | The layer stops when a piece it needs has moved. The panel tests run without internet and write down every name that is asked for. The upgrade job lists changes in the places that matter |
| Kilo stops, is sold or changes its license | We build from source at a pinned commit and keep a mirror, the last release under MIT stays ours to use, and there is a named second choice (UPSTREAM.md) |

## 10. What was tried, and what is not known

Tried on December 16, 2026, with the packages of FlatCode 7.9.3 in VS Code 1.151, on Linux in a container without internet:

- **New user**: connect page, a wrong key refused with a clear message, the right key, a question, a tool of a company
  connection, a model the administrator adds while VS Code is open, a revoked key. No address outside VS Code's own was
  asked for.
- **FlatClaw as a provider**: found first in the list, connected through Kilo's own dialog. The company's connection
  appears and the person's own one is switched off. After disconnecting, it is the other way round again. The person's
  own file is never changed. Connections of a Kilo Code on the same computer do not appear.
- **A provider of one's own**: added in the settings by a person without any settings before. A question is answered, and
  a command asks before it runs.
- **Side by side** with Kilo's official 7.9.0: both run, each with its own engine and sessions, and Kilo's engine gets
  none of our settings.
- **From source**: Kilo's own scripts build all eight packages on one Linux computer in about eleven minutes, and the
  layer fits on all of them. It also fits on the packages Kilo publishes.
- **Windows, macOS and ARM**: the new user and the provider of one's own, 11 checks, passed on Windows (x64 and ARM), on a
  Mac with an Apple chip and on Linux on ARM, with packages marked as downloaded from the internet. Windows Defender found
  nothing in the engine.
- **Several jobs at once**: three agents in three working copies, with a real model.
- **Real models**: Amazon Ergo and Kimi K3.1 Pro did three coding jobs on FlatClaw's own code and got all three right.
- **A real FlatClaw MCP server** (Google, 60 tools) works through the bridge, with two tools hidden and an email held
  for approval.

Not tried yet: many users at once, a person working for days in one session, Windows with Smart App Control switched on, VS Code on a remote
machine (SSH, WSL, containers), a company proxy, and an upgrade delivered by the Marketplace.
