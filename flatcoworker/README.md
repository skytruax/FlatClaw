# FlatCoworker 0.3.4

FlatCoworker is a native desktop workspace for [FlatClaw Gateway](../flatcode/CONTRACT.md), direct provider chat and offline editing. This **source preview for FlatClaw v0.4.12** has no verified public installers. [Build locally](#build-from-source) and do not distribute unsigned builds.

## FlatClaw Gateway

1. Sign in to your organization's Portal in a browser. Open **FlatCrates** (`/me/flatcrates`). Under **Personal connections**, authorize the services you need. A connection can serve multiple teams, each with different permissions. No local connector configuration is needed.
2. Under **Device keys**, select **New key**, name this installation and choose **Create key**. Keep the dialog open. The full key is shown only once. Use a separate key for each installation, not each team.
3. In FlatCoworker, select **FlatClaw Gateway**. Enter the Portal origin (for example, `https://flatclaw.example`) in **Gateway address**, without a page or API path. Paste the entire key into **Device token**, not a Portal password or provider key. Select **Connect to Gateway**.
4. Start in Personal if available. Choose a team FlatCrate under **Projects** to open its files and tools. No team opens automatically. Use **Connections and account setup** to copy the Portal link. Refresh after authorizing a service. If access is still missing, ask your administrator to check [Gateway assignments](../portal/README.md#flatclaw-gateway).

**Uploading, attaching and reading are separate.** Uploading puts a file in the selected server workspace. Team members can see team uploads, including files added before they joined. Your administrator sets shared file access and each service grant separately for each member. Read-only members can download files but cannot upload. Revoking access cannot recall downloads or completed actions.

Choose a model marked **Tools** to use assigned services. The client can look up available tools without running them. Review the service and arguments before choosing **Allow once** or **Decline**. A connector may also require approval in Portal at `/me/approvals`. Pending does not mean completed.

## Work with files

1. Select **My files** (your personal server workspace) or a FlatCrate under **Projects**. With a **Tools** model, ask *What files are in this workspace?* or *Summarize the estimate PDF and cite page numbers.* You do not need to attach a file first. Review the scope, path and requested operation. **Allow once** shares the listing or extracted contents with the selected model. **Decline** stops the action.
2. To compare a shared file with a file on this computer, keep the team selected. Under **Local project**, choose **Open** to select an existing folder or **New** to name a project and choose its parent. Ask *Compare the team estimate with the notes in my local project.* Each source has its own approval. A local save does not upload the file. A read-only team member can still edit local text.
3. Linking a local folder lasts for this connection and applies to just the selected workspace. Save changes before switching. Unlinking removes access without deleting local files. Answers already in chat can contain earlier excerpts. Start a new session to leave that context behind.
4. To share a server file directly, click its name to attach it to your next message. To download a local copy instead, hover over the file or focus it with the keyboard, then choose the download arrow and **Save a copy**. Neither workspace automatically syncs with local folders.

## Direct or offline

- **Use another provider**: choose Synthetic or OpenAI and enter that provider's API key. Check the chat model ID under **Advanced settings**. For an OpenAI-compatible endpoint, enter the API base including its version (for example, `https://provider.example/v1`), not `/chat/completions`, the exact model ID and a key if required. HTTP is allowed only on loopback. Select **Start chatting**. Messages, attachments and approved tool results go directly to the provider, outside Gateway policy and budgets.
- **Work offline**: create or open a local project folder to edit text files and review changes against Git HEAD. Save edits before leaving the project. Sending a message requires a connection. With a compatible direct provider and an open folder, **Chat** and **Plan** can request read-only listing, text search and file reads. **Agent** can also propose text file creation or edits. Review each request. There is no shell or terminal.

## Models and privacy

- **Switch models** with the model button or `Ctrl+K` (`Cmd+K` on macOS). Direct connections can load provider models or use an exact ID. Gateway lists assigned models and shows reasoning options only when policy permits. Switching keeps your project, conversation, draft and attachments. It does not send them. The next send can share up to 20 recent question/answer pairs and the selected files with a different model or provider. Choose **New session** for a clean conversation.
- **Switch projects** to change the active sessions, drafts and attachments. Gateway assigns models to your account. FlatCoworker remembers which one you selected per project. Each FlatCrate has its own service permissions. Teams share files, not chats or credentials. Gateway chats stay in memory on this client until disconnect, provider switch, quit or detected loss of access. Direct connections do not inherit Gateway tools, files or credentials.
- **Remember this connection** is optional and uses the system keychain. This is separate from chat storage: direct chat history with a key is encrypted locally for that provider, endpoint and key, even if the key is not remembered. A different key opens a separate history. Forgetting the key does not delete that history. Keyless chat and unsent drafts are temporary. Revoke lost devices in Portal under **Device keys**.

## Build from source

Use the full FlatClaw source tree, Node.js 24 with npm, stable Rust, Git, tar and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS. On Linux include GTK 3, WebKitGTK 4.1 and D-Bus development files. Remembering connections needs an unlocked Secret Service on Linux.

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
xvfb-run -a npm run test:desktop
npm run test:project
npm run test:screenshots   # synthetic WebP images in out/screenshots/ for local review
```

## Preview limits

- Attach up to five files per message, 4 MiB combined after extraction and 256 KiB per plain text file. Gateway chat accepts TXT, Markdown (`.md`), JSON, CSV, TSV, text PDFs and, on image-capable models, JPEG, PNG, WebP and GIF. Convert spreadsheets to CSV first. Workspace uploads and downloads are limited to 50 MiB per file in the client.
- PDF sources may total up to 16 MiB per attachment batch. A tool read accepts one PDF up to 16 MiB. Extracted text is capped at 64,000 bytes with page labels and a truncation notice. Encrypted documents, OCR and images within PDFs are unsupported. PDF previews are read-only.
- `npm run dist:linux`, `dist:mac` and `dist:win` build private test packages on their respective platforms. Set `COWORKER_EXE` to test an extracted Linux executable. `npm run verify:core -- /path/to/executable` checks the app version, upstream pin and engine digest, **not** a publisher signature. Public downloads require trusted signing, native installer verification and checksum validation.
