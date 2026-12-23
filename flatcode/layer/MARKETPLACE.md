# FlatCode

The coding agent of [FlatClaw](https://flatclaw.org), the open-source Private AI Platform. It reads and changes the
files of your project, runs commands, and shows you every step. You decide whether it asks before each one.

FlatCode is open source. It has no account and no cloud of its own.

![FlatCode in VS Code: at the left the agent explains what it did and shows the passing tests, at the right the changed files as a comparison](https://flatclaw.org/flatcode/work.webp)

**Preview.** Check [available packages](https://flatclaw.org/flatcode/#download) for your operating system and processor.

## With a model provider of your own

1. Open FlatCode from the bar at the left and press "Use my own provider". The settings open on the list of providers.
2. Connect a provider with your key. For any other server with an OpenAI-compatible address, one on your own computer
   included, choose "Custom provider".
3. Pick the model under the message field and ask for something, for example "Explain how this project is built" or "The
   test for one item fails. Find out why and fix it."

FlatCode asks how you want to work: "Review first" asks before every edit and every command, "High autonomy" works inside
the project without asking. You can change it at any time.

## With FlatClaw Gateway

Ask your administrator for your Portal address and access. Per-member permissions require the v0.4.12 Portal.
Connect your accounts in the Portal and create a separate device key for this installation. In FlatCode, choose
**FlatClaw**, enter the HTTPS address and device key, then choose **Connect**. Select **My files (Personal)**
or a FlatCrate assigned to you. All members can read team files. Uploading requires file write access.
Service access is separate for each member. Your credentials and chats are not shared with the team.
Use **Manage connections** to review access. Revoke a lost device's key in the Portal.

## What data goes where

- Your model provider receives messages and any file contents or tool results included in a request. FlatClaw Gateway
  forwards requests to the assigned model, which may be hosted outside your company. Connected services receive the
   inputs needed for their tools. Authorized tools can act directly. Your administrator can require Portal review
   for individual team tools. A connector may also require approval.
- Project memory is off by default. In **Settings > Context > Project memory**, you can keep notes in private
  storage, in `.flatcode/memory` in your project, or in a file or folder you choose. Notes can go to your model.
  Choose trusted files without secrets and check whether Git ignores them before sharing the project.
- Codebase indexing is off until you enable it for a project in Settings > Indexing. For local search, start Ollama,
  run `ollama pull nomic-embed-text` and use LanceDB. If you select a remote embedding provider, it receives code
  fragments and search queries, independently of your chat provider.
- FlatCode sends nothing to its makers. It has no usage reporting.
- Web pages the agent opens are fetched by your own computer. When your provider cannot be reached, FlatCode opens
  example.com or cloudflare.com to find out whether you are online.
- VS Code keeps your FlatClaw Gateway device key in secret storage. Provider and service credentials for the Gateway
  stay in the Portal. Keys for direct providers are kept in a file in your home folder. Sessions stay on your computer.

## Problems and wishes

Please write them down at [github.com/skytruax/FlatClaw/issues](https://github.com/skytruax/FlatClaw/issues). More about
FlatCode is at [flatclaw.org/flatcode](https://flatclaw.org/flatcode/).

## Credits

FlatCode is made by the FlatClaw project. It is built from [Kilo Code](https://github.com/Kilo-Org/kilocode) (MIT),
which is built from [opencode](https://github.com/anomalyco/opencode) (MIT). It is not made or supported by either of
them. The licenses are in the package: `LICENSE.txt`, `NOTICE.md` and `THIRD_PARTY_NOTICES.txt`.
