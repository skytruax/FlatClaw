# FlatCode

The coding agent of FlatClaw, as an extension for VS Code. It reads and changes the files of a project, runs commands,
and shows every step.

**[Download FlatCode and verify its checksum](https://flatclaw.org/flatcode/#download)**. Use VS Code 1.105.1 or later.
The [FlatClaw v0.4.17 preview](https://github.com/skytruax/FlatClaw/releases/tag/v0.4.17) includes FlatCode 7.9.8 for Linux x64.
In this version, you can choose a project memory file or folder and see how many notes load into chat.
Windows, Apple silicon and Linux ARM64 remain on [7.9.5](https://github.com/skytruax/FlatClaw/releases/tag/v0.4.11). See
[checksums](../web/data/flatcode.json). Install the matching VSIX over your current extension and reload the window.

![FlatCode in VS Code: at the left the agent explains what it did and shows the passing tests, at the right the changed files as a comparison](../web/public/flatcode/work.webp)

## Two ways to use it

**With a provider of your own.** Choose a supported provider or a compatible endpoint, including one on your own hardware.

**With [FlatClaw Gateway](#flatclaw-gateway-setup) (preview).** Use the v0.4.17 Portal for team tool reviews and per-member permissions.
Your administrator assigns models, service permissions and limits. Open **Your apps and teams** in the Portal,
connect your accounts and [create a key for this installation](#connect-an-app).

![The provider settings: FlatClaw first, then the providers one can use with a key of one's own](../web/public/flatcode/providers.webp)

It is [Kilo Code](https://github.com/Kilo-Org/kilocode) (MIT) with our name and a thin layer of our own. Kilo develops
the agent and the panel. FlatCode follows pinned, reviewed releases. Kilo's accounts, gateway, cloud and marketplace are out.

FlatCode is a part of FlatClaw: it lives in this repository and ships with FlatClaw's releases.

## Start

1. Choose the package for your operating system and processor.
2. In VS Code, open the Extensions view, choose "Install from VSIX…" in its menu, and pick the file. In a terminal:
   `code --install-extension flatcode-<version>-<system>.vsix`.
3. Open FlatCode from the bar at the left. Choose **Use my own provider** and connect a provider, or
   [connect to FlatClaw Gateway](#connect-an-app) with your device key. Pick a model under the message field.

| | |
|---|---|
| ![FlatCode shows the change it wants to make, with the buttons Allow once and Deny](../web/public/flatcode/asks.webp) | ![The Agent Manager with three jobs, each with the number of lines it has changed](../web/public/flatcode/agents.webp) |
| "Review first" asks before every edit and every command. "High autonomy" works inside the project without asking. | The Agent Manager runs several jobs at once, each in its own working copy of the repository. |

Text colors and the height of the reasoning window are settings of FlatCode's own, on the Display page:

![The display settings, with text colors and the height of the reasoning window](../web/public/flatcode/display.webp)

Where it keeps your sessions, settings and keys: [layer/WHERE.md](layer/WHERE.md).

In **FlatCode Settings > Models > Session model timer**, choose an open chat, a connected model and either
a delay in minutes or a local date and time. Set, replace or cancel one timer per session. You can close Settings
or change chats. Closing or reloading the VS Code window cancels its timers.

The switch changes the model for the next message, not your defaults. **Continue a running task** also queues
one follow-up if the session is busy. It does not interrupt a request, start work in an idle chat or change an
active goal's loop. This can send conversation history to the selected provider and use credits. The timer does
not queue automatic continuations for the local Claude Code integration.

**Continue unfinished to-dos** is a separate option in the same section. The watch stays active across follow-ups and manual compaction.
Select the open chat and check the box. You do not need to set a timer or switch models.
If you just reopened an old chat, send a message such as "Continue the unfinished work" so the watch has a new
turn to check. The option requires a connected model with tools and excludes the local Claude Code integration.

Your checklist survives compaction, but it does not start another turn by itself. A follow-up can take priority
and leave earlier items open. The watch checks every 15 seconds for up to an hour. It waits for a checklist and
a normal, idle reply. It can send up to three reminders with the checklist and chat context to the same model.
These turns can use credits and run tools under your existing permissions. They do not grant approval.

The agent is asked to verify completed work before updating the list. The watch ends when the list is resolved
or cleared, or when a reminder fails to reduce the number of open items. Uncheck the box or use **Stop** to
cancel. Changing agents or models, leaving the last view of the chat or reloading VS Code also cancels it.
The watch does not scan other chats or delete their history.

In a normal chat, the optional [local plugin](local-packages/claude-code/) runs the installed `claude -p` with
your Claude subscription sign-in, not an API key. FlatCode keeps the session, checks permissions and runs tools.
Each step sends recent chat text, enabled project memory, available tool and skill names, tool definitions and
current-turn tool results to Claude Code. Large catalogs list less common tools by name. Claude can request their
definitions with `claude_code_describe` before using them. Each model step can use credits. Subagents are unavailable.

The plugin keeps recent chat and answered clarification questions within `historyChars` (32,000 by default).
If a follow-up or Stop interrupts a tool run, that budget also covers a short record of recent actions, outcomes,
file paths, read ranges and the latest checklist. This helps Claude resume without replaying old file contents,
shell commands or connector results. Set `historyChars` to zero to omit prior turns.
No separate Claude Code session is saved. Automatic memory summaries still
require a separate `memory_model`. The plugin handles text only and does not inspect tool images or PDF attachments.

The activity log records when response chunks arrived and whether Claude returned tool requests or a final
reply. Times are seconds from the start of that step. At higher effort a single step can take several minutes.
FlatCode checks the complete response before displaying the answer or running tools. Stop cancels the process.
Five minutes without generation activity ends the step without automatically submitting a new one.

A completed checklist is not a final reply. For the next step, the plugin gives recent checks and user decisions
priority over earlier file contents. Claude can still request missing checks. If it does, the next step uses the
normal tool history budget again.

Project memory starts off. In **Settings > Context > Project memory**, choose where the notes are kept and confirm
to enable it, or use `/memory on` for the default private store. The card names the project it acts on, where its
notes are, how many of them load into each chat and when they last changed. In a window with several folders that
project is the first folder, the one the chat works in. The choice stays local to this project and profile.
Only select trusted notes without secrets. They can be sent to your model, and FlatCode says so when Git would
commit them.

- **Keep in this project** uses the folder `.flatcode/memory` of the project and makes it when it is missing.
- **Choose file** reads a UTF-8 `.md`, `.markdown` or `.txt` file of up to 256 KiB. FlatCode saves facts in marked sections and leaves your own text intact.
- **Choose folder** reads those file types at the top level, excluding hidden files. FlatCode writes only to `MEMORY.md` there. A folder holds up to 256 files, 1 MiB and 8,192 lines of notes, with up to 128 KiB in one file.
- **Use default** returns to your original notes without moving or deleting anything. Session summaries stay in private project storage regardless of the selection.

Each line of your own text is one note, named by its file and line, such as `MEMORY.md:12`. A front matter block
gives only its `description`. Headings and lines without a word are left out. A file that is too large, is not
text, is a link or looks like it holds a secret is left out as a whole, and the card names it with the line. When
you choose a new place, FlatCode offers to copy the notes it has saved so far. A project that already has
`.flatcode/memory`, for example after a move or a new clone, offers that folder again.

About 8 KB of notes load into each chat. The rest is found by search. A note is cut to one short line on the way,
and the agent opens the named file for the rest.

Check `/memory status`, save a fact with `/memory remember <fact>` and inspect it with `/memory show`. Edit original
text in your editor. Changes apply on the next chat turn. `/memory auto off` stops automatic capture and `/memory off`
disables memory without deleting your notes.

For long chats, **Settings > Context > Auto Compaction Limit** sets when FlatCode summarizes older turns. Enter
a percentage to compact earlier. The gray `80` in an empty field is an example, not an active limit. Without a
percentage, automatic compaction uses the model's safety limit. The percentage is checked between turns, not
in the middle of a tool run. Use `/compact` to request a summary now. Compaction is separate from project memory.

## Local Code Search

Start [Ollama](https://ollama.com/) on the machine running the extension and run `ollama pull nomic-embed-text`.
In **FlatCode Settings > Indexing**, check the project, leave **Ollama (local)** and **LanceDB** selected, then
turn on **Enable indexing**. Wait for **IDX Complete** before asking the agent to search the codebase by meaning.
The first run may download the database library. Indexing is off until you enable it for the project.

The embedding provider receives code fragments and search queries. If you select a remote provider, those requests
leave your machine. This setting is separate from your chat model.

## FlatClaw Gateway setup

**Administrators:** [Back up and upgrade the control service](../portal/README.md#upgrade-and-migration), then follow
the [Portal setup](../portal/README.md#administrator-setup) to configure inference, grant models, star a default and enable access.
The assignments and weekly limit apply across the person's devices. Set file and service permissions separately
in **Admin > FlatCrates**. Check a test member's access before issuing keys more broadly.

For custom HTTPS MCP services, configure trusted destinations and tool names at deployment. See
`FLATCLAW_COMPANY_MCP` in [the environment example](../.env.example). Supply each person's restricted bearer token
on their service card. FlatClaw Gateway filters tools but cannot constrain a remote server itself.

### Synthetic passthrough

1. Open **Admin > Gateway**. If you see **Import from Synthetic**, keep the existing provider settings. Otherwise,
   choose **Set up Synthetic**. This changes the tenant's primary endpoint, including Portal chat and unpinned
   primary models. Review the model, enter the provider key in the Portal, then choose **Save and apply**.
2. In **Settings > FlatClaw Gateway catalog** or **Gateway**, choose **Import from Synthetic**. Select the models to register with OpenClaw. The public list
   shows compatible models, not what your subscription covers. Importing does not grant app access.
3. In the catalog, choose a person under **Models by user**, then **Assign models**. Select the permitted models,
   star one default and choose **Save models**. For fixed assignments, select only
   named models. For example, select Amazon Ergo for one person and Kimi K3.1 Pro for another. The **Gateway**
   overview shows each user's assignments. **Manage** controls enablement, budgets, connections and device keys.
4. **Check access** shows how the saved assignments apply to a device. It does not send a prompt or check billing.
   Connect the app and confirm its model list. Use a non-sensitive test prompt to check the account with Synthetic.

The Gateway sends prompts, attached content and included tool results to Synthetic. The provider key stays on the
server. Imported aliases stop working if the primary provider changes. They never switch to a different endpoint.

### FlatCrates

In **Your apps and teams** (`/me/flatcrates`), check [your permissions](../portal/README.md#flatcrate-permissions) under
**My FlatCrates**. Connect each assigned account once under **Personal connections**. For [Google Workspace](../portal/README.md#google-workspace),
choose **Connect with Google** in the Portal. You do not need a local MCP server, client JSON or CLI login.
The same account can read in one team and propose changes in another. Disconnecting affects every team that uses it.

In VS Code, choose **FlatClaw Gateway > Browse FlatClaw files**. Browsing and downloading do not add files to chat.
Every member can read team files. Only file writers can add new ones. FlatCode may offer **Upload a file** even
to readers, but the Portal refuses unauthorized uploads. A service write grant does not change that. Switching teams
changes the managed chat profile, not your local project files or their permissions.

### Connect an app

In **Device keys**, check the starting model and choose **New key**. Name the installation, choose **Create key** and keep the dialog open until the app connects. You can also use a key issued by your administrator. Use one key per installation, not per project. Use the Portal's HTTPS address without a page or API path. Never enter a Portal password or a provider token in the device key field.

In FlatCode, enter the Portal address in **Server address**, paste the **Device key** and choose **Connect**.
If you already use another provider, choose **FlatClaw** in the provider list. Pick **My files (Personal)** or an assigned FlatCrate when prompted. The Gateway menu includes **Manage connections** and **Switch FlatClaw workspace**. A later workspace change requires reloading the window.

To try another assigned model, use the model picker in your current conversation. Switching does not send the draft or upload files. Your next turn can send earlier context and selected attachments to the new provider. Changing teams is different: a separate set of conversations and permissions opens. If you lose a device, revoke its key under **Device keys** without disconnecting other devices.

Check that the assigned default model appears. Authorized tools can act directly. Administrators can require
review for individual team reads or writes, and a connector may require approval too. If a request is held,
use **Open my approvals** to review it in the Portal. A VS Code permission prompt is not Portal approval.

### Private and hosted models together

If one endpoint serves every model, use the primary provider for all catalog entries. To keep a separate text model on a private SGLang server,
set `FLATCLAW_PRIVATE_INFERENCE_URL` and `FLATCLAW_PRIVATE_MODEL_ID` on the control service. See
[the example](../.env.example) for limits and the optional separate credential. After restart, choose the
**Private SGLang** preset in **FlatClaw Gateway catalog** and save it. This registers an alias for OpenClaw's
`flatclaw-private` provider. The primary `openai` provider keeps its own key, address and default. The preset name does not verify
network isolation. Check that the address really is private and restrict who can reach it.

For private inference through FlatClaw Gateway, select only the private alias and star it as the default. FlatCode
uses that default for titles too. A hosted model receives the request content. Review connected tools separately:
tool calls can send data to other services. Gateway assignments do not restrict Portal chat or direct provider
connections. Review the agent's policy and use per-user OpenClaw gateways for mutually untrusted users.

If a model is missing, verify that the OpenClaw gateway is running, the user has an agent and OpenClaw allows that model.
Check the provider and sync status in Settings, then refresh the user page. The Portal refuses unavailable routes
instead of trying another provider. Unassign an alias before changing its model ID or removing it.

## Desktop preview

[FlatCoworker 0.3.7](../flatcoworker/README.md) is a separate native source preview, not part of the VSIX.
It can open a local project alongside a team and request [file listings and reads in normal chat](../flatcoworker/README.md#work-with-files).
Review each request. PDF text extraction needs Poppler installed on the workstation. See [build instructions](../flatcoworker/README.md#build-from-source),
[upgrading the shared core](UPSTREAM.md#4-taking-over-a-release-of-kilo) and [desktop signing](PUBLISHING.md#7-flatcoworker-desktop).

## Build it yourself

Needs Docker, Python 3 and Node 22 or newer.

```bash
./build/from-source.sh linux-x64   # or any other platform, or none for all eight. The packages are in .work/out/
npm test                           # our own files, about a second
./tests/panel/run.sh .work/out/flatcode-linux-x64.vsix   # a new user in a real VS Code, in a container without internet
```

FlatCode and Kilo Code run side by side in the same VS Code, each with its own sessions and settings.
[PUBLISHING.md](PUBLISHING.md) has more on trying it locally, with a stand-in for the FlatClaw server.

For both managed clients, first run `npm run build` in `portal/` and `flatcoworker/`, then `xvfb-run -a npm run test:managed` in `flatcode/` on Linux with WebKitWebDriver on `PATH`.
This uses the standalone server, a temporary database, two local inference fixtures and a disposable instance of
the pinned OpenClaw on `PATH`. Set `FLATCODE_TEST_MCP=1` to exercise browser login, one service authorization across two teams, member-issued keys, native tool use and removal from one team. That path needs the `web/` development dependencies and Chrome (`CHROME_PATH` overrides the Linux default). Set `FLATCODE_TEST_ENGINE` to the
absolute path of a FlatCode engine to exercise the coding runtime. Do not supply tenant credentials.

## What to read

| File | What it is for |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | How it works, who enforces what, the dangers, what was tried |
| [CONTRACT.md](CONTRACT.md) | The FlatClaw Gateway API for FlatCode and FlatCoworker |
| [Kilo upgrade checklist](UPSTREAM.md#upgrade-checklist) | Change inventory, client boundaries, tests, review record and rollback |
| [PUBLISHING.md](PUBLISHING.md) | Trying it locally, how a release is made, what every package must contain |
| [AGENTS.md](AGENTS.md) | Rules for everyone who changes something here |

## What is in the folder

| Folder | |
|---|---|
| `panel/` | Our own files inside the extension: the first page, FlatClaw as a provider, the relay that keeps the key, the display options |
| `layer/` | The script that turns a package of Kilo Code into one of FlatCode, the marks, and the texts for the package |
| `build/` | From Kilo's source, or from the package Kilo published. The checks, and the files for a release |
| `prototypes/` | The stand-in server, the panel's client without VS Code, and the bridge to FlatClaw's MCP servers |
| `tests/` | Quick tests of our own files (`npm test`), and the panel tests in a real VS Code |
| `upstream.json` | The release of Kilo we build from |
| `.work/` | Downloads, packages and pictures. Not in git |

## License

Our files are under the Apache License 2.0, like the rest of FlatClaw. Kilo Code and opencode are under the MIT
License. The notices that go into every package are in [layer/NOTICE.md](layer/NOTICE.md).
