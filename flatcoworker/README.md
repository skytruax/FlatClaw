# FlatCoworker 0.3.5

FlatCoworker is a native desktop workspace for [FlatClaw Gateway](../flatcode/CONTRACT.md), direct provider chat and offline editing. This **source preview** has no verified public installers. [Build locally](#build-from-source) and do not distribute unsigned builds.

## FlatClaw Gateway

1. Sign in to your organization's Portal in a browser. Open **FlatCrates** (`/me/flatcrates`). Under **Personal connections**, authorize the services you need. A connection can serve multiple teams, each with different permissions. No local connector configuration is needed.
2. Under **Device keys**, select **New key**, name this installation and choose **Create key**. Keep the dialog open. The full key is shown only once. Use a separate key for each installation, not each team.
3. In FlatCoworker, select **FlatClaw Gateway**. Enter the Portal origin (for example, `https://flatclaw.example`) in **Gateway address**, without a page or API path. Paste the entire key into **Device token**, not a Portal password or provider key. Select **Connect to Gateway**.
4. Start in **Quick chat** if available, or choose a FlatCrate under **Team Projects**. No team opens automatically. **Connections** shows the services available in the current project and the access level when reported. Built-in tools are listed separately. Use **Connections and account setup** to copy the Portal link. Refresh after authorizing a service. If access is still missing, ask your administrator to check [Gateway assignments](../portal/README.md#flatclaw-gateway).

**Uploading, attaching and reading are separate.** Uploading puts a file in the selected server workspace. Team members can see team uploads, including files added before they joined. Your administrator sets shared file access and each service grant separately for each member. Read-only members can download files but cannot upload. Revoking access cannot recall downloads or completed actions.

## Approvals

Choose a model marked **Tools**. Open **Auto-approve** below the message box or through Commands (`Ctrl+P`, `Cmd+P` on macOS). Select **Apply** to save changes.

- **Service lookups and built-in calculations** starts on when supported. The preference applies to Gateway chats on this device. For example, a Fireflies transcript lookup can proceed without a prompt. Both the desktop and the Gateway must recognize the exact operation as eligible. Discovery alone never runs it. An older Gateway without approval metadata still prompts. Turn this off to review every request. Results are sent to the model.
- **File permissions** start off. Local reads, local writes, shared reads and new shared documents are independent. Only enable them for trusted projects. They apply across chats in the current project until the model, project, connection or access changes. Direct providers have only the local options and writes require **Agent** mode. Quick chat has no file permissions.
- **External changes** never use the lookup preference. Review the operation and arguments before selecting **Allow once** or **Decline**. If the Gateway holds a request, use **Review request** to sign in to the separate private Portal window, or visit `/me/approvals`. Check the account before deciding. The device token cannot approve an action. Pending does not mean completed. Do not resubmit it.

## Work with files

Open or create a folder under **Local Projects**, or choose a team under **Team Projects** and select a separate local folder for it. **Quick chat** has no project files. A team project shows its shared folder alongside your local files. Local edits do not sync to the team, and read-only team access does not prevent local edits.

With a **Tools** model, ask for changes in plain language, for example *Find the calculation in total.ts, fix the rounding and update the example*. Review each request by default. The model can create local UTF-8 files in existing folders and make several edits, including precise text replacements. It must read or save a local file in the current turn before editing it. Unsaved editor changes disable local writes for that turn. **Undo edit** restores the last local edit, not a newly created file. Edits and undo stop if the saved version has changed.

Example: *Compare the team estimate with the notes in my local project.* Each source has its own permission. Reads share contents with the model. Shared creation requires current write access, never overwrites and makes the new document visible to everyone on the team. Download a copy with the download arrow next to a shared file. Choose a new filename when saving. Closing a project removes the link without deleting its files. Earlier answers may contain excerpts.

On a compatible Gateway, ask for a private PDF, review the request and choose a new file in the native save dialog. Canceling does not create a file. To publish a reply instead, use **Save to team** and choose Markdown or PDF where enabled. PDF creation supports simple formatting and Western European text, up to 64,000 UTF-8 bytes, 40 pages and 1 MiB. It does not require Poppler.

## Chat controls

- **Queue** up to ten follow-ups per chat while a reply is running. Edit, remove, pause or resume them in the composer. **Stop**, interruptions and pending approvals pause the queue. Queued messages and drafts are in memory only.
- **Chat display** has separate switches for tool calls and provider-supplied reasoning summaries. Both start off. Approval prompts and errors remain visible. Click a web link in a reply to open it in the default browser without leaving the chat.
- **Built-in tools** can count text, summarize numbers, run short sandboxed Python calculations or generate PDFs. These require a compatible Gateway but no separate service login. Python has no access to local files, networks or a persistent interpreter. Administrators can toggle individual tools under **Settings > Built-in tools**.
- **Scheduled tasks** run on your assigned agent even after you close FlatCoworker. Review run history there. A queued run is not a completed run. Jobs cannot read files that exist only on this computer.

## Direct or offline

- **Use another provider**: choose Synthetic or OpenAI and enter that provider's API key. Check the chat model ID under **Advanced settings**. For an OpenAI-compatible endpoint, enter the API base including its version (for example, `https://provider.example/v1`), not `/chat/completions`, the exact model ID and a key if required. HTTP is allowed only on loopback. Select **Start chatting**. Messages, attachments and approved tool results go directly to the provider, outside Gateway policy and budgets.
- **Work offline**: create or open a local project folder to edit text files and review changes against Git HEAD. Save edits before leaving the project. Sending a message requires a connection. With a compatible direct provider and an open folder, **Chat** and **Plan** can request read-only listing, text search and file reads. **Agent** can also propose text file creation or edits. Review each request by default. There is no shell or terminal.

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
xvfb-run -a -s '-screen 0 1440x960x24' npm run test:desktop  # all six suites
npm run test:project       # project tests only
npm run test:screenshots   # synthetic WebP images in out/screenshots/ for local review
```

The private preview workflow also runs a native approval smoke test on macOS and Windows. It builds a disposable copy with a unique application ID and a loopback Gateway. The test checks automatic transcript lookup, opt-out, review of a mislabeled write and isolation of the Portal sign-in. The test script is not part of the installer.

## Preview limits

- Attach up to five files per message, 4 MiB combined after extraction and 256 KiB per plain text file. Gateway chat accepts TXT, Markdown (`.md`), JSON, CSV, TSV, text PDFs and, on image-capable models, JPEG, PNG, WebP and GIF. Convert spreadsheets to CSV first. Workspace uploads and downloads are limited to 50 MiB per file in the client.
- PDF sources may total up to 16 MiB per attachment batch. A tool read accepts one PDF up to 16 MiB. Extracted text is capped at 64,000 bytes with page labels and a truncation notice. Encrypted documents, OCR and images within PDFs are unsupported. PDF previews are read-only.
- `npm run dist:linux`, `dist:mac` and `dist:win` build private test packages on their respective platforms. Set `COWORKER_EXE` to test an extracted Linux executable. `npm run verify:core -- /path/to/executable` checks the app version, upstream pin, engine and renderer digests, **not** a publisher signature. Public downloads require trusted signing, native installer verification and checksum validation.
