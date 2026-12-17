# FlatCode: architecture

FlatCode is the coding agent of FlatClaw, as an extension for VS Code. It works with any model provider. When a person
chooses **FlatClaw** as the provider and enters the address of their company's FlatClaw server and a key, the server
takes over: the models, the connections to the company's systems and the rules come from there, set by an administrator
in the same pages that set up the person's FlatClaw agent.

The extension itself is Kilo Code (MIT license) with our name and a thin layer of our own. We do not maintain a coding
agent. Kilo keeps developing it, and we take over each release.

Read next: [CONTRACT.md](CONTRACT.md) for the interface and [UPSTREAM.md](UPSTREAM.md) for how we follow Kilo.

**What exists.** The panel side is built and in use. The server side (sections 4 and 8) is designed, its two hardest parts
were proven with the prototypes in this folder, and it comes with one of the next releases of FlatClaw. Until then FlatCode
works with a provider of your own.

## 1. The picture

```
 The developer's computer                         The FlatClaw control server (the Portal)
 ┌──────────────────────────────────────┐         ┌───────────────────────────────────────────────┐
 │ VS Code                              │         │  Admin pages: users, connections, FlatCode     │
 │  ┌────────────────────────────────┐  │         │                                               │
 │  │ FlatCode = Kilo Code + layer   │  │  HTTPS  │  /api/flatcode/v1                              │
 │  │                                │  │ one key │   session   who this is, and their rules       │
 │  │  our files      connect page,  │  │ ──────► │   openai    models ─► provider key added here │ ─► SGLang, or a
 │  │                 provider, relay│  │         │   mcp       connections ─► approvals          │    hosted provider
 │  │  Kilo's panel   chat, diffs    │  │         │                                               │
 │  │  Kilo's engine  files, shell   │  │         │  Vault, tool rules, approvals, audit log      │ ─► Google, Jira,
 │  └────────────────────────────────┘  │         │  OpenClaw gateway: the person's agent         │    the company's
 └──────────────────────────────────────┘         └───────────────────────────────────────────────┘    own systems
   Files and commands stay here.                    Keys and tokens stay here.
```

## 2. Two ways to use it

| | With a provider of your own | With FlatClaw |
|---|---|---|
| Models | any provider, with your own key | the ones the administrator allows |
| Connections (MCP servers) | set up by you | the company's, run on the server. Your own are switched off unless the administrator allows them |
| What the agent may do | your choice | the administrator's rules |
| Approval before something leaves for another system | the question in the panel | the approvals page in FlatClaw |
| How you start | pick a provider in the settings | the connect page, or FlatClaw in the list of providers |

FlatClaw is the first entry in Kilo's own list of providers. Choosing it opens Kilo's own dialog, which asks for the
server's address and the key. On the first start, FlatCode shows a connect page with the same two fields and a link for
people who use a provider of their own.

Nothing of a person's own settings is changed. FlatClaw's rules lie in a separate place that the engine reads last.
Disconnecting takes them away, and the person's own settings count again.

## 3. Rules that settle arguments

1. **The server decides.** What must hold is checked on the server. A rule that only the panel applies is a help for an
   honest user and no protection: the laptop belongs to the person sitting at it.
2. **One key, and it opens only what the administrator allowed.** No provider key, no Google or Jira token and no
   FlatClaw password ever reaches the laptop.
3. **The layer stays thin.** In this order: a setting Kilo already has, a value in the rules from the server, a file
   of our own, and only then a change to something of Kilo's. Every change we make is one we carry through every
   release.
4. **One person, one set of rules.** FlatCode uses the users, the connections, the tool rules, the approvals and the
   audit log that FlatClaw already has. Nothing is set up twice.
5. **No text is kept.** Prompts, code and answers pass through the server and are not stored or logged. We count
   requests and tokens.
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
| The server side | `portal/lib/flatcode/`, `portal/app/api/flatcode/v1/` | Keys, rules, the model route, the connections route, counting. To be built |
| The admin pages | `portal/app/(admin)/admin/` | A FlatCode card on each user, and the list of models in the settings. To be built |
| The user's page | `portal/app/(user)/me/approvals/` | Waiting approvals, from the agent and from FlatCode. To be built |
| The website page | `web/app/flatcode/` | What it is, how to start, the downloads |

## 5. What happens

**A person starts.** The administrator opens the user's page, switches FlatCode on, chooses the models and
connections, and creates a key for "laptop". They give the person the server's address and the key. The person
installs FlatCode, opens it, enters both, and sees the chat with the company's default model.

**A message.** The engine calls the model through the relay. The server checks the key, the model and the limit, waits
for a free place, adds the provider's key and streams the answer back. The engine reads and changes files and runs
commands on the laptop, and asks first where the rules say so.

**A connection.** The model calls `google_gmail_send`. The call goes to the server, which checks the same tool rules
that hold for the person's agent, starts the same MCP server with the same credentials, and gets back a composed
request that has not been sent. The server stores it and tells the model that it waits for approval. The person
approves it on their approvals page, or an administrator does, and the server sends it.

**The administrator changes a rule.** The panel notices within five minutes, or at once when the server refuses
something. It writes the new rules and has the engine read them again as soon as no session is running. What the server
checks holds immediately.

**A key is revoked.** The next request is refused, the rules are forgotten, and the connect page is back.

**Kilo publishes a release.** A job applies the layer, builds it, runs the tests and opens a pull request with the
list of changes to look at. A person reads it and merges. The Marketplace delivers the update. See
[UPSTREAM.md](UPSTREAM.md).

## 6. Who enforces what

| Rule | On the server | In the panel |
|---|---|---|
| Who may use FlatCode, and until when | yes | |
| Which models, how many tokens a week, how many requests at once | yes | shows only the allowed models |
| Which connections and which of their tools | yes | shows only the allowed tools |
| Approval before something is sent, shared or deleted in another system | yes | |
| Asking before a file is changed or a command is run | | yes |
| Commands that are never run, files that are never read | | yes |
| No other providers, no connections of one's own | | yes, when the administrator says so |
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

## 8. The server side

It is built into the Portal, in the one control container. The four new tables go into the public migration sequence,
after `0010_portal_settings.sql`.

**`flatcode_keys`**: `id` (the public part), `user_id`, `secret_hash`, `label`, `created_by`, `created_at`,
`expires_at`, `revoked_at`, `last_used_at`, `last_panel`, `last_device`. Never in `agent_capabilities`: those tokens
are in plain text, one for each scope, and only for calls from inside the container.

**`flatcode_access`**, one row for each user: `enabled`, `model_ids`, `default_model_id`, `services`,
`weekly_token_limit`, `own_providers`, `own_connections` (may the person add their own), `rules` (what this user's
rules change in the standard ones), `updated_at`, `updated_by`.

**`flatcode_usage`**: `day`, `user_id`, `key_id`, `model_id`, `requests`, `refused`, `input_tokens`,
`cached_tokens`, `output_tokens`. One row for a day, a key and a model.

**`approvals`**: `id` (FC-…), `user_id`, `origin` (`flatcode` now, `agent` later), `service`, `kind`, `title`,
`composed_request` (sealed with the vault key), `status`, `created_at`, `decided_at`, `decided_by`, `expires_at`,
`confirmation_ref`, `result`. The request is cleared 30 days after the decision.

The list of models for the whole server is a setting like the inference endpoint (`portal/lib/settings/`), with its
key in the vault: our short id, the name people see, the endpoint, the provider's model id, the API key, the window,
where to summarize, the longest answer, whether it reads pictures, how many requests the provider takes at once, how
many of those to leave for the agents, and which model writes the titles.

The standard rules are code, in `portal/lib/flatcode/baseline.ts`, because policy is code in FlatClaw. An administrator
changes what one person may use. That is data, like a connection: every change goes to the audit log.

**The model route** does what CONTRACT.md section 4 says. Places at a model are counted in memory, which is right
for one container. The agents call the provider without passing through this route, so it always leaves the
configured number of places free for them.

**The connections route** starts the same stdio server the gateway starts, with the same environment
(`provisionManagedMcpForUser` in `portal/lib/openclaw/managed-mcp.ts`), and offers it over HTTP.
`prototypes/mcp-bridge.mjs` shows it working. It keeps one process for a user and a service and stops it after ten
idle minutes. With one gateway per user, it starts the process under that user's Unix account, as the gateway does.
The gateway enforces tool rules today. This route has to apply them itself: it reads the agent's deny list and tests
the name the gateway would use (`gatewayToolName(managedServerName(prefix, agentId), tool)`). A service that is a
remote MCP server is passed on with the server's own token.

## 9. Dangers, and what answers them

| Danger | Answer |
|---|---|
| The agent is talked into printing the key | The key never reaches the engine, its environment or a file. Only the extension has it. Tested: the agent's shell searched every program's environment and every file of the user and found it nowhere |
| The agent calls the relay by itself, from its shell | It can, and gets only what its tools already give it: the server applies the same rules and approvals |
| A stolen laptop or key | Keys are for one device, can end by themselves, and are revoked with one click. Last use and device are shown |
| A text the agent reads tells it to send something out through Google or Jira | Sending, sharing and deleting need a person's approval on the server |
| A tool that reads files on the server gets a path from a laptop | These tools are left out in FlatCode: the plugin names them, and the route refuses them. Today: Drive upload and download, Jira attachments, cPanel files |
| One person uses up the shared model | A weekly limit for each user, places left free for the agents, and the counts on the user's page |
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
