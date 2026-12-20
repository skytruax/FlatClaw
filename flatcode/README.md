# FlatCode

The coding agent of FlatClaw, as an extension for VS Code. It reads and changes the files of a project, runs commands,
and shows every step.

**[Download FlatCode 7.9.5 and verify its checksum](https://flatclaw.org/flatcode/#download)**. Choose a preview build that matches your operating system and processor.

![FlatCode in VS Code: at the left the agent explains what it did and shows the passing tests, at the right the changed files as a comparison](../web/public/flatcode/work.webp)

## Two ways to use it

**With a provider of your own.** Any model provider you have a key for, or any server with an OpenAI-compatible address,
one on your own hardware included. This works today.

**With [FlatClaw Gateway](#flatclaw-gateway-setup) (preview).** FlatClaw v0.4.11 includes the server API.
Your administrator assigns models, service permissions and limits. Open **Your apps and teams** in the Portal,
connect your accounts and [create a key for this installation](#connect-an-app).

![The provider settings: FlatClaw first, then the providers one can use with a key of one's own](../web/public/flatcode/providers.webp)

It is [Kilo Code](https://github.com/Kilo-Org/kilocode) (MIT) with our name and a thin layer of our own. Kilo develops
the agent and the panel. FlatCode follows pinned, reviewed releases. Kilo's accounts, gateway, cloud and marketplace are out.

FlatCode is a part of FlatClaw: it lives in this repository and ships with FlatClaw's releases.

## Start

1. Download the package for your system from [flatclaw.org/flatcode](https://flatclaw.org/flatcode/).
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
active goal's loop. This can send conversation history to the selected provider and use credits. Text-only models
such as the local Claude Code integration cannot take over tool use.

Project memory starts off. Turn it on in **Settings > Context > Project memory** or use `/memory on`. Check
`/memory status` in the same project and profile. Save a note with `/memory remember <fact>` and check `/memory show`
in a new chat. Memory is per project, not part of the Portal. Notes can become context for the model you choose.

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

**For administrators.** FlatClaw Gateway runs in the Portal's existing control
container. OpenClaw runs agent sessions and sets model and tool permissions. The Gateway checks those permissions
and sends model requests to the selected provider without starting an OpenClaw chat.

1. [Back up the control volume before upgrading](../portal/README.md#upgrade-and-migration). The Gateway migrations are `0011_flatcode`, `0012_flatcrates` and `0013_gateway_policy`. Set
   `PORTAL_PUBLIC_URL` to the Portal's HTTPS origin. Schedule configuration changes when no runs are active.
2. In **Admin > Settings > Inference**, configure the primary endpoint, for example SGLang's `/v1`. Set
   **Wire protocol** to **Chat completions** and choose **Save and apply**.
3. In **FlatClaw Gateway catalog**, use **Add primary model** or **Provider presets** to register additional
   models the endpoint serves. Set context and output limits, image support and concurrency for each model. Saving
   updates the OpenClaw model list and can affect Portal chat. Use **Shared folders > Add folder** as needed.
4. Choose **Gateway overview**, then **Manage** for the person on the **Gateway** page. Provision their OpenClaw
   agent if needed. For company tools, configure each service, review **Tool access** and ask the member to
   authorize their account. Choose **Refresh** in **FlatClaw Gateway** after setup.
5. Set **FlatClaw Gateway** to **Enabled**. Under **Models**, select at least one model the agent may use and
   star the starting model. FlatClaw Gateway is the connection, not a model. Select every model the user may switch to.
   Optionally assign personal **Company connections** and **Shared folders**, set a **Weekly token limit**
   and add **Instructions**. Choose **Save access**. The same assignments and limit apply across both apps and
   all of the person's devices. The limit counts uncached input and output tokens and resets Monday at 00:00 UTC.
6. Ask the member to create their own key. If you provision it instead, use **Device keys > New key**, enter a
   **Device name** and optional **Expiration date**, choose **Create key** and deliver it securely to that person.
   The full key appears only once. Issue a separate key for each installation. **Revoke > Revoke key** blocks that
   key on the next request without affecting other keys or erasing local files. **Gateway audit log** shows
   key, catalog and access changes and the outcomes of approval requests.

![FlatClaw Gateway settings for an example user](../web/public/gateway/access.webp)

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

An administrator creates a FlatCrate under **Admin > FlatCrates**, selects members and sets access per service. Members land on **Your apps and teams** at `/me/flatcrates`. Administrators can open the same page from **My apps**.

Connect a service once under **Personal connections**. Its card lists the teams that use it. For example, one Atlassian login can read issues in one team and propose a change in another. A personal workspace does not inherit either team's tools. Disconnecting the account affects both apps and every team using it.

Use browser sign-in when offered. An administrator registers the OAuth app and callback once. Members never need a Google client JSON file. If sign-in is unavailable, ask the administrator to finish setup or use the personal credential option where offered. Figma Canvas is a separate pairing with an open document in a specific FlatCrate.

Pick Personal or a FlatCrate in a managed app. The selected team shares files, not credentials or conversations. You can have several sessions in the same team. Opening a different team must not carry over the last team's context. Upload only material meant for all members. Removing someone cannot undo downloads. Traditional shared folders remain file shares, not FlatCrates.

### Connect an app

In **Device keys**, check the starting model and choose **New key**. Name the installation, choose **Create key** and keep the dialog open until the app connects. You can also use a key issued by your administrator. Use one key per installation, not per project. Use the Portal's HTTPS address without a page or API path. Never enter a Portal password or a provider token in the device key field.

- **FlatCode:** Enter the Portal address in **Server address**, paste the **Device key** and choose **Connect**.
  If you already use another provider, choose **FlatClaw** in the provider list. Pick **My files (Personal)** or an assigned FlatCrate when prompted. The Gateway menu includes **Manage connections** and **Switch FlatClaw workspace**. A later workspace change requires reloading the window.
- **FlatCoworker:** Choose **FlatClaw Gateway**. Enter the Portal address in **Gateway address**, paste the key
  in **Device token** and choose **Connect to Gateway**. Start in Personal or explicitly choose a team. Use **Connections and account setup** to copy the Portal setup link.

To try another assigned model, use the model picker in your current conversation. Switching does not send the draft or upload files. Your next turn can send earlier context and selected attachments to the new provider. Changing teams is different: a separate set of conversations and permissions opens. If you lose a device, revoke its key under **Device keys** without disconnecting other devices.

Check that the assigned default model appears. If a connector requests review, the reviewer can approve or deny
the action in their Portal **Approvals** inbox at `/me/approvals`. Other permitted calls can take effect immediately.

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

FlatCoworker uses a Rust host and Tauri 2 with the operating system's webview. Rust owns provider connections,
credentials, file access, approval decisions and local history. The interface loads Kilo Code's MIT message schemas,
request builder and tool dispatcher on the first turn, not at startup. It does not run Electron, a Node sidecar,
Kilo Desktop or the coding CLI. See [upgrading the shared core](UPSTREAM.md#4-taking-over-a-release-of-kilo).

Use Node 24, stable Rust, Git, tar and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).
The first build needs access to the pinned public source. From `flatcoworker/`:

```bash
npm ci --ignore-scripts
npm test                         # build assets and check the adapter and Rust host
npm start                        # local development window
npm run build                    # release executable, including the core identity check
xvfb-run -a npm run test:desktop # Linux with WebKitWebDriver on PATH
npm run test:project             # Linux with WebKitWebDriver, Xvfb and xdotool
```

Use `npm run dist:linux`, `npm run dist:mac` or `npm run dist:win` on the matching platform for a private preview.
Set `COWORKER_EXE` to an extracted executable to test it instead of the local release build. The executable and
the generated core must match. See [desktop signing](PUBLISHING.md#7-flatcoworker-desktop).

With FlatClaw Gateway, new members of a shared folder can see existing files and add files. The Portal stores
shared files under `flatcode-workspaces/shared/<id>` on its data volume. Uploads do not overwrite files.
Only selected text, Markdown, JSON, CSV, TSV and supported images can be attached to a question in this preview.
Other files, including PDF and Excel, can be stored and downloaded. Gateway chats stay in memory and are scoped
to the workspace. See the [native desktop guide](../flatcoworker/README.md).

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
| [UPSTREAM.md](UPSTREAM.md) | How we follow Kilo: what we change, how an upgrade goes, Kilo 8, what if Kilo stops |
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
