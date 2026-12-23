# FlatCoworker 0.3.7

FlatCoworker is a native desktop workspace for [FlatClaw Gateway](../flatcode/CONTRACT.md), direct provider chat and offline editing. This **source preview** has no verified public installers. [Build locally](#build-from-source) and do not distribute unsigned builds.

## FlatClaw Gateway

1. Sign in to your organization's Portal in a browser. Open **FlatCrates** (`/me/flatcrates`). **Browse integrations** lets you add read-only services to your personal workspace or a team that allows it. Administrators can also set personal defaults for everyone. Under **Your connections**, authorize the services you need. One account can serve several workspaces. Adding a service does not grant team access, writes or automatic approval.
2. Under **Device keys**, select **New key**, name this installation and choose **Create key**. Keep the dialog open. The full key is shown only once. Use a separate key for each installation, not each team.
3. In FlatCoworker, select **FlatClaw Gateway**. Enter the Portal origin (for example, `https://flatclaw.example`) in **Gateway address**, without a page or API path. Paste the entire key into **Device token**, not a Portal password or provider key. Select **Connect to Gateway**.
4. Start in **Chat** if available, or choose a FlatCrate under **Team Projects**. No team opens automatically. The **Connections** badge counts external services in the current project only. For example, if Figma is missing from Chat, open **Connections** and select **Show services** beside a team. Select **Set up** or **Open** to use that team's services. Access levels appear when reported. Built-in tools are listed separately. After connecting a service in Portal, refresh the project. You do not need another device key. If access is still missing, ask your administrator to check [Gateway assignments](../portal/README.md#flatclaw-gateway).

### Check which tools are available

**Chat** and **Local Projects** use your personal service choices and administrator defaults. A team project uses that team's assignments. Previewing a team's connections does not switch projects or grant access. Signing in to a separate editor integration does not authorize the Gateway.

- Under **Connections**, expand **Show tools** beside a service in the current project. This lists permitted operations without running them. Use the filter on long lists. You can also inspect built-in tools.
- On Gateways that report setup status, **Needs attention** identifies assigned services that require sign-in, are disabled by an administrator or need a setup check. Older Gateways may omit these services. Check **Your connections** in Portal and select **Refresh** in the app after a change.
- With **Chat display > Show tool calls** enabled, expand the line below a new reply's heading. It distinguishes tools offered to the model from requests the model made. A large catalog starts with tool search. Search activity lists matches and selections. Neither a selection nor an approval request means an external action completed.

**Uploading, attaching and reading are separate.** Uploading puts a file in the selected server workspace. Team members can see team uploads, including files added before they joined. Your administrator sets shared file access and each service grant separately for each member. Read-only members can download files but cannot upload. Revoking access cannot recall downloads or completed actions.

## Approvals and scheduled tasks

Connect to **FlatClaw Gateway**, then use the buttons above **Sessions** or open **Commands** (`Ctrl+P`, `Cmd+P` on macOS). These account controls are not model tools. The lists use your device key and assigned agent across projects.

- **Approvals** shows pending requests and recent decisions. Choose **Sign in to Approvals** or **Review request** in a chat. Use the same Portal account as the connected device. The private sign-in window closes after verification. Inspect the requester, destination and proposed changes in the panel, then choose **Approve** or **Deny**. Signing in does not decide anything. The device key cannot approve requests.
- **Scheduled tasks** lets you create, edit, pause, resume, run and delete jobs, and inspect run history and available transcripts. A queued run is not a completed run. Jobs run on your agent with FlatCoworker closed. They cannot use computer-local or browser-local files, desktop command permissions or local auto-approvals.

The Approvals sign-in can last up to **30 days** across restarts, or less if the Portal session expires sooner. It is bound to your account and Portal address. The app uses a separate system keychain entry, independent of **Remember this connection**. If secure storage is unavailable, the panel says **Signed in until you quit**. Use **End Portal sign-in** in the panel or Commands to clear the session without losing drafts. Disconnecting also clears it.

Linux is the reference desktop. Windows and macOS use the same controls and expiration rules with their native keychains. Use **Close**, `Esc`, `Ctrl+W` (`Cmd+W` on macOS) or the window close button to dismiss sign-in. Closing a window does not cancel a request. If an older Gateway lacks either list, the app opens the corresponding Portal view instead. If it cannot verify the account, use `/me/approvals` or `/me/scheduled` in your browser.

### Chat permissions

Choose a model marked **Tools**. Open **Auto-approve** below the message box or through Commands (`Ctrl+P`, `Cmd+P` on macOS). Select **Apply** to save changes.

- **Lookups, calculations and direct service requests** starts on when supported. It applies to Gateway chats on this device. Turn it off to inspect these calls before submission. An older Gateway without approval metadata still prompts. Results go to the model.
- **Web search and page reading** are available in Chat and team projects without linking a folder. Ask for a search or give a public URL. Search sends the query to Exa by default. Page reading contacts the requested site. Use public information only. Administrators can disable either built-in.
- **File permissions** start off. Local reads, local writes, shared reads and new shared documents are independent. Only enable them for trusted projects. They apply across chats in the current project until the model, project, connection or access changes. Direct providers have only the local options and writes require **Agent** mode. Chat without a project has no project file permissions.
- **Team operations** use your existing read/write access. For example, Jira issue creation can run immediately with write access. If the administrator has selected the tool in [Team tool reviews](../portal/README.md#human-approvals), decide the request once in **Approvals**. No additional **Allow once** prompt is needed. Tool reviews are off by default and never grant access.
- **Follow up in the original chat.** Ask “Did it go through?” or use the request reference. The app checks the original approval instead of submitting the action again. Approval alone does not confirm execution. A confirmed Jira issue can include its key and link. If the outcome is missing, failed or uncertain, check the service before making another request.

## Work with files

Open or create a folder under **Local Projects**, or choose a team under **Team Projects** and select a separate local folder for it. **Chat** has no project files. A team project shows its shared folder alongside your local files. Local edits do not sync to the team, and read-only team access does not prevent local edits.

FlatCoworker remembers folder links on this device for each verified Gateway account and server. Offline projects have their own list. Direct providers with an API key use that key's encrypted history. Keyless providers and older Gateways without an account ID keep links only for the current session. Reopening a project does not restore file approvals. If you see **Unavailable** after moving a folder or upgrading, select the original folder again. **Forget folder** removes a link without deleting files. It clears that project's drafts and Gateway conversations. Saved direct conversations move to Chat.

With a **Tools** model, ask for changes in plain language, for example *Find the calculation in total.ts, fix the rounding and update the example*. Review each request by default. The model can create local UTF-8 files in existing folders and make several edits, including precise text replacements. It must read or save a local file in the current turn before editing it. Unsaved editor changes disable local writes for that turn. **Undo edit** restores the last local edit, not a newly created file. Edits and undo stop if the saved version has changed.

Example: *Compare the team estimate with the notes in my local project.* Each source has its own permission. Reads share contents with the model. Shared creation requires current write access, never overwrites and makes the new document visible to everyone on the team. Download a copy with the download arrow next to a shared file. Choose a new filename when saving. Earlier answers may contain excerpts.

On a compatible Gateway, ask for a private PDF, review the request and choose a new file in the native save dialog. Canceling does not create a file. To publish a reply instead, use **Save to team** and choose Markdown or PDF where enabled. PDF creation supports simple formatting and Western European text, up to 64,000 UTF-8 bytes, 40 pages and 1 MiB. It does not require Poppler.

## Project tools

Select a **Tools** model. In Linux **Chat**, select **Auto-approve > Enable computer use in a temporary workspace > Apply**. Offline programs share a fresh `/project` for one reply. No user folder or attachment is mounted. Stopping or finishing ends the private display and discards temporary files. To keep files, link a trusted folder under **Local Projects** or a Linux team project, save editor changes and select **Auto-approve > Enable project tools > Apply**. Direct-provider projects require **Agent** mode. Commands in a team project see only the selected local working folder, not the team's server files. Managed workspaces need the recognized Gateway Bash policy. Scheduled tasks and remote services cannot acquire these device permissions.

FlatCoworker uses the pinned Kilo Code model client (`LLMClient.generate`) and tool dispatcher (`ToolRuntime.dispatch`). The native app sequences provider rounds, enforces permissions and owns credentials, cancellation and workspace state. It does not start a second Kilo CLI session or inherit its host permissions.

What a system offers depends on the sandbox it has. No system runs a command outside a sandbox.

| System | Commands | Web search | Chrome | Computer use |
|---|---|---|---|---|
| Linux | Bash in bubblewrap | Yes | With Chrome installed | With Xvfb installed |
| macOS | Experimental Bash in the system sandbox | Yes | No | No |
| Windows | No | Yes | No | No |

Example: *Run the project's tests, fix the failing calculation, run the tests again and check the diff.*

- **Bash** runs installed CLI tools in `/project` or a relative subdirectory. Approved commands search system paths first, then `/project/node_modules/.bin` for tools such as `tsc`. Install dependencies beforehand. User-home installations such as `nvm` are not mounted. Each call has a fresh environment, no network, no host desktop and a two-minute maximum. A command can read, overwrite or delete **any file in that project**, including hidden files, even without file auto-approval. Use a working copy without secrets. Changes persist, but **Undo edit** cannot restore them. Stopping a command does not roll back partial changes.
- **Permissions**: Chat and team projects ask before running local computer commands. In a local project, exact `git status` and `git diff` run with a read-only mount. `sudo` is denied. Choose **Allow once**, **Decline** or, for eligible local commands, **Allow exact command for project**. Matching includes arguments, timeout and working directory, not script contents. Even a remembered test can run changed code. To forget command approvals, turn off project tools and select **Apply**. Changing project, connection, access or model also clears remembered commands. Grants are not saved across restarts.
- **Chrome** checks a relative project page offline with a read-only folder, or visits a public HTTPS origin with no project mount. Each request starts a disposable headless profile. Up to 12 CSS-selector clicks, text entries and waits can run in one request. Local pages also support key presses (arrows, letters, digits, Space, Enter and Escape) and an optional 1024 x 768 viewport screenshot sent to a vision model after approval. Chrome runs inside the outer bubblewrap sandbox with nested user namespaces and Chromium's own sandbox disabled. It never uses your signed-in profile.
- **Direct provider web search** sends an approved query to DuckDuckGo. Gateway sessions use the managed built-ins instead. Review online requests: a model can include private text in them even when the browser cannot access local files. Public sites may block automated requests.
- **Computer use** launches a GUI command on an offline 1024 x 768 virtual display. The model can inspect the result, then click, scroll, type, send key chords and wait in the same app during a reply. Window information and, for vision models, a screenshot go back to the model. It cannot operate your real desktop.

**On Linux**, use a system with user namespaces, `close_range`, bubblewrap 0.8 or later, Bash and Python 3 in `/usr/bin`. Install the relevant command-line tools system-wide. Chrome needs `/opt/google/chrome/chrome`; GUI automation needs Xvfb, libX11 and libXtst. The app does not fall back to an unrestricted host shell. Projects with nested mounts, special files, unreadable directories or a file that is hard-linked to a place outside the project are refused. Files linked to each other inside the project are accepted. Commands that do not name Git get the project's existing `.git` folder or worktree pointer file read-only. This does not prevent creating a new repository in a folder without one. Commands that name Git ask every time except for the two automatic reads above. The automatic `git diff` leaves out environment, key and credential files.

Before distributing any macOS build, run `cargo test --locked --manifest-path src-tauri/Cargo.toml` on both Apple silicon and Intel Macs. Cross-compilation does not verify sandbox confinement.

**On macOS**, Bash commands run under the system sandbox (`/usr/bin/sandbox-exec`) with the system's Bash 3.2. The project keeps its real path. The sandbox rules let a command read and write the project folder and a private temporary folder that is removed afterward, and read the operating system and the tools installed for the whole computer, including Homebrew. They close your home folder, disks under `/Volumes`, the shared `/tmp` and other temporary files, the terminals of your other windows, your preferences and keychain, and the list of your running programs. Use `$TMPDIR` in place of `/tmp`. Folders that you keep outside those places, for example under `/opt`, stay readable. The rules open no network address, local ones included, so a test that connects to `localhost` fails there. For a command that does not name Git they also close every `.git` folder, in the project or below it, to changes and to being created, and no command may move or remove the project folder itself. The same project checks apply as on Linux. When a command returns, times out or is stopped, the app ends everything it started, including programs that left its process group. A program that also cleared its environment stays inside the sandbox but is not ended. Before the first command of a session the app runs a test command inside the same rules, and it keeps commands off if that test could read, write or reach anything it should not. Git comes from Xcode Command Line Tools or Homebrew. Web search runs in the app and needs no Python.

**On Windows**, web search is available. Bash commands, Chrome and computer use are not offered.

## Chat controls

- **Queue** up to ten follow-ups per chat while a reply is running. Edit, remove, pause or resume them in the composer. **Stop**, interruptions and pending approvals pause the queue. Queued messages and drafts are in memory only.
- **Chat display** has separate switches for tool calls and provider-supplied reasoning summaries. Both start on unless you previously turned them off. Approval prompts and errors remain visible. A higher effort setting does not guarantee a summary. Summaries appear with new replies and are not saved with chat history.
- **Built-in tools** can count text, summarize numbers, run short sandboxed Python calculations or generate PDFs. These require a compatible Gateway but no separate service login. Python has no access to local files, networks or a persistent interpreter. Administrators can toggle individual tools under **Settings > Built-in tools**.

## Direct or offline

- **Use another provider**: choose Synthetic or OpenAI and enter that provider's API key. Check the chat model ID under **Advanced settings**. For an OpenAI-compatible endpoint, enter the API base including its version (for example, `https://provider.example/v1`), not `/chat/completions`, the exact model ID and a key if required. HTTP is allowed only on loopback. Select **Start chatting**. Messages, attachments and approved tool results go directly to the provider, outside Gateway policy and budgets.
- **Work offline**: create or open a local project folder to edit text files and review changes against Git HEAD. Save edits before leaving the project. Sending a message requires a connection. With a compatible direct provider and an open folder, **Chat** and **Plan** can request read-only listing, text search and file reads. **Agent** can also propose text file creation or edits and use [project tools](#project-tools) when enabled. There is no interactive terminal.

## Models and privacy

- **Switch models** with the model button or `Ctrl+K` (`Cmd+K` on macOS). Direct connections can load provider models or use an exact ID. Gateway lists assigned models and shows reasoning options only when policy permits. Switching keeps your project, conversation, draft and attachments. It does not send them. The next send can share up to 20 recent question/answer pairs and the selected files with a different model or provider. Choose **New session** for a clean conversation.
- **Switch projects** to change the active sessions, drafts and attachments. Gateway assigns models to your account. FlatCoworker remembers which one you selected per project. Each FlatCrate has its own service permissions. Teams share files, not chats or credentials. Gateway chats stay in memory on this client until disconnect, provider switch, quit or detected loss of access. Direct connections do not inherit Gateway tools, files or credentials.
- **Remember this connection** is optional and uses the system keychain. This is separate from chat storage: direct chat history with a key is encrypted locally for that provider, endpoint and key, even if the key is not remembered. A different key opens a separate history. Forgetting the key does not delete that history. Keyless chat and unsent drafts are temporary. Revoke lost devices in Portal under **Device keys**.

## Build from source

Use the full FlatClaw source tree, Node.js 24 with npm, stable Rust, Git, tar and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS. On Linux include GTK 3, WebKitGTK 4.1 and D-Bus development files. Remembering connections needs an unlocked Secret Service on Linux.

- **macOS:** Use macOS 13 or newer and Xcode Command Line Tools. The approval window uses a nonpersistent WebKit data store. System AutoFill may still be offered.
- **Windows:** Use current Evergreen WebView2 (minimum 105.0.1343.27). Approvals fail closed without InPrivate support. Building for ARM64 also requires the ARM64 MSVC tools, Windows SDK and LLVM/Clang. For local Git review, install Git for Windows under the system Program Files directory. Use local folders without junctions or reparse points. Creation requires persistent ACLs. Git review requires NTFS or ReFS.

For local PDF text extraction install **Poppler** separately. On Debian or Ubuntu install `poppler-utils` (`/usr/bin/pdftotext`). On macOS use `brew install poppler` (`/opt/homebrew/bin/pdftotext` or `/usr/local/bin/pdftotext`). On Windows have an administrator install `pdftotext.exe` and its matching DLLs in `Program Files\poppler\Library\bin`. The app does not search your PATH or send the original PDF to the model.

From `flatcoworker/`:

```sh
npm ci --ignore-scripts
npm test          # build the UI, test the shared adapter and run locked Rust tests
npm run build     # release executable with embedded core verification, no installer
```

Run `npm start` for development. The release executable is `src-tauri/target/release/flatcoworker` (`.exe` on Windows). The first build needs public npm and Cargo dependencies and the [pinned Kilo Code source](../flatcode/upstream.json). The builder checks the Git commit and license, extracts the reviewed engine sources from Git objects and generates assets and notices in `out/native/`. It also reads the repository license, branding notices and public web logos. No Portal deployment, provider key, VSIX, Electron or Kilo Desktop installation is needed.

Linux smoke tests use disposable profiles and loopback fixtures. Install `webkit2gtk-driver`, `xvfb`, `xauth` and `xdotool` (plus ImageMagick's `import` for screenshots), then run:

```sh
xvfb-run -a -s '-screen 0 1440x960x24' npm run test:desktop  # all seven suites
npm run test:project       # project tests only
npm run test:screenshots   # synthetic WebP images in out/screenshots/ for local review
```

On Linux, run `python3 -I -B -m unittest discover -s test -p '*_test.py'` for offline helper checks. After building the UI, run `cargo test --locked --manifest-path src-tauri/Cargo.toml live_project_sandbox -- --ignored` on a host with the sandbox dependencies, Node, Git and `xmessage` to test the actual native launcher. This fixture needs user namespaces and is excluded from the standard container suite. On macOS the Rust tests include a live test of the sandbox launcher, which needs Git from Xcode Command Line Tools. The web search has one live test for any system: `cargo test --locked --manifest-path src-tauri/Cargo.toml live_search -- --ignored`.

The private preview workflow also runs a native approval smoke test on macOS and Windows. It builds a disposable copy with a unique application ID and a loopback Gateway. The test checks automatic transcript lookup, opt-out, review of a mislabeled write and isolation of the Portal sign-in. The test script is not part of the installer.

## Preview limits

- Attach up to five files per message, 4 MiB combined after extraction and 256 KiB per plain text file. Gateway chat accepts TXT, Markdown (`.md`), JSON, CSV, TSV, text PDFs and, on image-capable models, JPEG, PNG, WebP and GIF. Convert spreadsheets to CSV first. Workspace uploads and downloads are limited to 50 MiB per file in the client.
- PDF sources may total up to 16 MiB per attachment batch. A tool read accepts one PDF up to 16 MiB. Extracted text is capped at 64,000 bytes with page labels and a truncation notice. Encrypted documents, OCR and images within PDFs are unsupported. PDF previews are read-only.
- `npm run dist:linux`, `dist:mac` and `dist:win` build private test packages on their respective platforms. Set `COWORKER_EXE` to test an extracted Linux executable. `npm run verify:core -- /path/to/executable` checks the app version, upstream pin, engine and renderer digests, **not** a publisher signature. Public downloads require trusted signing, native installer verification and checksum validation.
