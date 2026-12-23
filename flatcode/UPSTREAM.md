# Following Kilo Code

Start each review with the [upgrade checklist](#upgrade-checklist). Copy it into the candidate PR, including
the evidence table. Update the inventory in section 3 whenever a customization is added, moved or retired.

FlatCode is a fork of Kilo Code, but not a changed copy that we merge into. There is no branch of ours with Kilo's code
in it. Each release of FlatCode is made anew from a release of Kilo:

```
 Kilo's source at a pinned commit
   │  build/source.py      the engine's name for itself, no address of Kilo, folders of our own
   │  Kilo's build scripts unchanged, in a container, for all eight platforms
   ▼
 eight packages of Kilo Code
   │  layer/apply.py       name, mark, ids, Kilo's account and services out, our files in
   ▼
 eight packages of FlatCode
```

So there is never a merge conflict. What can happen is that Kilo moves something a change of ours looks for. Then the
run stops and names it.

**How often that will be.** Checked on December 16, 2026: the layer as it is now fits all 30 packages that Kilo
published between October 1 and December 15, from 7.8.1 to 7.9.0. Kilo publishes two or three releases a week, about
one of them stable.

## 1. The pin: `upstream.json`

`tag` and `commit` say what we build. The build stops when the tag no longer points to that commit. `layer` counts our own
versions on the same Kilo release and goes back to 1 with each new one: raising it makes a new version (PUBLISHING.md section 2).
`publish` lists the platforms selected for distribution. `packages` holds the checksums of the packages Kilo published,
for the quick way (below).

## 2. Two ways to make a package

| | `build/from-source.sh` | `build/from-release.sh <platform>` |
|---|---|---|
| Starts from | Kilo's source at the pinned commit | the package Kilo published |
| Takes | about 11 minutes for all eight platforms, 6 for one | under a minute |
| Includes the source step and the license texts | yes | no: the model's visible reasoning says "You are Kilo", and the folders are shared with Kilo Code |
| Use it for | everything we give to other people | trying a change in the layer or the panel, and checking a new Kilo release |

Why we publish only what we built: the MIT license covers Kilo's source without any doubt. Kilo's published package
carries the same license text, but Kilo's terms of service also restrict changes to its software, and only say that an
open source license may override that. Building from source leaves nothing to argue about, and it proves that we can go
on without Kilo.

The engines we build carry no certificate. Macs need at least a simple signature that matches the file. The build tool
gives one to the engine for Apple chips, and not to the one for Intel chips (PUBLISHING.md section 6).

## 3. What we change, and why

In the source (`build/source.py`):

| Change | Why |
|---|---|
| "You are Kilo …" becomes "You are FlatCode …" in 22 instruction files, with our addresses for help | The agent says who it is, and the model's visible reasoning quotes these lines |
| The name in the engine's code: pages after a sign-in, titles of tools, errors, and the headers sent to providers such as OpenRouter and to connections one signs in to | We are not Kilo Code, and must not say so to others |
| Kilo's website is not asked whether this computer is online. The document that describes us to connections is on our own website | Nothing contacts Kilo |
| Folders of our own in the user's home (`flatcode`, `flatcode-uts`, `.flatcode`) and for a whole computer (`/etc/flatcode`). The storage of Kilo's older extension is not read | Settings, logins, connections with their tokens and a Kilo account on the same computer stay apart. Kilo 8 will also move and change its folder |
| A settings file that exists before the first start does not get "run commands without asking" written into it | Kilo does that for its older users, and we have none |
| In `kilocode/memory/ports.ts`, look up a missing parent in the same session and use low OpenAI reasoning effort when supported for background capture only | After 24 tool steps the user request can fall outside the recent message window. Keep that window bounded and leave more of the capture timeout for the answer. |
| Refresh the memory snapshot each turn. In source builds, add Keep in this project and file and folder choices to Context and use `panel/memory-files.js` for selected Markdown sources in `kilo-memory`. | Read ordinary notes and external changes in the same chat. Keep the engine's project identity, state, session digests and purge operations in private storage. |
| The memory status names the project, the selected location, the number of notes, their last change, the files left out, a problem with the location and the project's own `.flatcode/memory`. The Context card shows them, counts the notes that load into a chat and reads the status again when the tab opens. While the page waits for the engine it says so, and its memory controls are off | A person could not tell which project the switch acts on, whether memory works or how much of it reaches a chat. A location that cannot be read is reported and does not fail the status, so that another one can still be chosen. Kilo's switch takes a click without a connection and drops it. |
| The engine's help on itself names our folders and says where things are (`layer/WHERE.md`) | The agent reads it when a person asks about FlatCode. With Kilo's folders in it, it would change the settings of a Kilo Code beside it |
| With project consent, use local Ollama when no embedding provider is configured. Stop for a new choice if the saved provider is Kilo | Keep existing independent providers and avoid sending code to a different provider without a decision |

In the package (`layer/apply.py`):

| Change | Why |
|---|---|
| Name, description, version, icon, links and keywords in the two manifests | Our identity on the Marketplace |
| "Kilo" and "Kilo Code" in all texts for people, in every language | White label |
| The welcome sentence in the chat points to FlatClaw or a provider of the person's choice | Explains both ways to use FlatCode |
| Show Project Memory offers to enable a disabled project through the existing memory handler, explains how to save the first note and lets the picker search all notes | An empty store can mean memory is off. Chat alone will never turn it on. Limiting the local picker to 16 notes also hid later saves. |
| Route memory location requests through the active provider's queue to `panel/memory.js`, reveal the selected location and report rejected saves. | Only the native dialog supplies a path. A canceled or failed change must not redirect notes. |
| The memory controls of the plain Settings page, and the memory events it listens to, use the project of the chat. Settings opened for an Agent Manager project and a window without a folder keep Kilo's answer | Settings is a page of its own. In a window with several folders Kilo gives it a project only while a file tab is focused: none without one ("No active project for memory"), and another folder's memory with a file of that folder. The chat always works in the first folder. Kilo 7.11.2 has the same rule. |
| Ids of commands, settings and views: `kilo-code.new.…` becomes `flatcode.…` | Two extensions cannot register the same ones, and people see them in VS Code's settings |
| The entry file is ours | It starts first, then starts Kilo's extension |
| One call in Kilo's code asks `panel/engine.js` for the engine's settings | Supplies the engine environment each time it starts |
| Add Switch FlatClaw Workspace and Browse FlatClaw Files. Scope Agent Manager's recovery file and both prompt history keys in chat and Agent Manager | Keep private sessions, drafts and tool state separate for each Gateway account and workspace. Switching profiles reloads the window before a new engine starts. Standalone paths stay unchanged. |
| Add Set FlatClaw Reasoning to the command palette when the Gateway advertises a reasoning policy | The panel remembers an eligible effort per model and profile. The relay omits the field for defaults and locks so the Gateway sets it. Standalone providers keep their own controls. |
| Connect `panel/model-timer.js` to the shared SDK client. In chat and Agent Manager, bind the session picker and add timer search terms to Models | A one-time timer can select a model for just one session. The optional continuation uses the normal background prompt queue, not an abort or a change to the default model |
| Five addresses of Kilo's services lead nowhere, links to Kilo's site lead to ours | Nothing contacts Kilo, even when something is overlooked |
| Both chat bundles use the native textarea for plain text. Only drafts with `@` or collapsed pastes need the synchronized overlay. Skip redundant value writes and empty paste diffs. Use `field-sizing: content` for nonempty input where supported, with Kilo's 200 px cap | Avoid duplicate text painting and layout reads per key. Keep the same draft, keyboard, paste, mention and send handlers. |
| In both chat bundles, let `context/frame-queue.ts` use its existing 100 ms timer during prompt edits. In `ui/src/components/markdown.tsx`, reuse identical finished prose blocks from the previous render | Leave frames available for typing during a busy turn. Do not reset the timer on each key, delay control messages or reparse a long reply when the shared 200-block cache fills. |
| `/remote`, and the buttons for Kilo's profile and marketplace, are gone. "Browse Marketplace" shows a sentence instead | They need a Kilo account |
| Remove account commands, provider fallbacks, hosted embedding catalog requests and sign-in prompts in the host, sidebar, Settings editor and Agent Manager. Point account errors to provider settings. Remove Share Mode and Continue in Cloud. | The webviews otherwise add the gateway back and offer hosted actions even though the engine disables them. Check the standalone Settings modules as well as the inline copies. |
| `layer/hide.css` hides seven pieces: account switcher, notices, feedback, cloud history (two), the gateway link, remote control, and the About page | Same. They are spread over 50 to 70 of Kilo's files, so cutting them out would break with nearly every release. Hidden, they cost one line each |
| ffmpeg, Kilo's logos, change log, tests and notes are left out | License (PUBLISHING.md section 3), identity, size |
| `CLAUDE.md` files are read by default | Many projects have one |

With settings and environment only (`panel/engine.js`, `panel/provider.js`): usage reporting, sharing, session upload,
presence, self-update and the download of model lists are off. The providers "Kilo Gateway" and "Anaconda Desktop"
(Kilo's owner) are not in the list. `panel/display.js` uses the same webview seam to add font colors and reasoning window
height to Display, and stores them locally. Theme defaults have no overrides. The layer stops if Kilo moves the Display
tab or changes the 120 px reasoning rule, rather than silently losing these additions.

`panel/provider.js` relies on the names of these messages between Kilo's pages and its extension: `providersLoaded`,
`connectProvider`, `disconnectProvider`, `providerConnected`, `providerDisconnected`, `providerActionError`,
`configLoaded`, `configUpdated`, `updateConfig`, `configUpdateFailed`, `autoApproveState`, `workStyleLoaded`,
`requestMcpStatus`. The panel test "provider" fails when one of them changes.

### Upgrade checklist

Use one record per candidate, even for a decision to skip it. Review weekly and immediately for security fixes.
The source of truth is [upstream.json](upstream.json). FlatCode 7.9.8 and FlatCoworker 0.3.7 use Kilo Code
7.9.0, commit `d472b22d96acf6fd51994ada3ed94f80d788eb48`. Only the VSIX uses FlatCode layer 8.

**1. Decide what to take**

- [ ] Record old and proposed tags, resolved commits, intervening releases, advisories, lockfiles, license and
  minimum editor/runtime changes. Compare full Git trees in a separate upstream checkout, including deletions:
  `git diff --name-status --no-renames OLD_COMMIT NEW_COMMIT` and the targeted paths in section 5.
- [ ] Classify each affected area below as **rebuild**, **port**, **exclude** or **defer**, with a reason and owner.
  Read the actual diff before bumping the pin. Track major-version work separately. Do not merge an upstream branch.
- [ ] Match the release checksums and commit to the tag. Reject moved tags or missing assets. Update the pin and
  reset the layer to 1 only for an approved new Kilo version. For a FlatCode-only release increment the layer.
  Preserve the reviewed target list. A new Kilo version does not change the Gateway protocol automatically.

| Boundary | What arrives on rebuild | What we maintain and must review |
|---|---|---|
| FlatCode engine | Upstream CLI, tools, model clients, storage, session loop and SDK | `build/source.py` edits above, isolated paths, local indexing consent, tool defaults, auth and outbound traffic. Check migrations on disposable copies. |
| VS Code | Upstream extension host, sidebar, editor and Agent Manager | `layer/apply.py`, `hide.css`, identity, instructions and notices. Reconcile every exact replacement and count. Never relax a match to get a passing build. |
| Panel and local providers | SDK and webview contracts, not our integrations | `panel/` relay, profile isolation, files, model/effort selection, display, timer and `todo-queue.js`. Check `local-packages/claude-code/` separately against provider restrictions and structured tool results. |
| FlatCoworker | Only `packages/llm/src` and `packages/schema/src/{llm,schema}.ts` from the pinned Git objects | `build-kilo.mjs`, `main/kilo.mjs`, renderer, native host and lockfiles. Review dependencies, streaming, tool dispatch, cancel and permissions explicitly. No automatic import of Kilo Desktop, IDE, shell, new tools or account flows. |
| Browser and Gateway | No code is pulled in by the pin | Compare [CONTRACT.md](CONTRACT.md), stand-in, Portal routes, MCP catalog, grants, browser and device clients together. Recheck automatic lookup allowlists, approval identity and scheduling ownership. |

**2. Prove the candidate**

- [ ] Start in `flatcode/`. Run `npm test` and the development compatibility check in section 4. Build the
  distribution from source with `./build/from-source.sh published`. Rebuild the engine after pin, source patch,
  toolchain or notice changes. Run `python3 -I build/check-package.py --links .work/out/flatcode-*.vsix`.
  Verify every expected target, local indexing, notices and engine architecture. A stock VSIX is not a release input.
- [ ] Run section 6 with `PACKAGED=1` and disposable profiles. Check direct and managed providers, side-by-side
  Kilo, project memory, consent, uploads, revocation, settings, indexing and prompt latency. Repeat `todos` with
  `NEW=1`. A follow-up must win; one reminder may reconcile the saved board. Test Stop, rejected permissions,
  pending questions, compaction, waiting goals, agent changes and no-progress retirement. No implicit paid turn.
- [ ] Install and exercise the exact VSIX bytes on Linux x64/ARM64, Windows x64/ARM64 and Apple silicon.
  Record each result independently. Do not infer Intel Mac support from the native desktop app.
- [ ] In `flatcoworker/` run `npm ci --ignore-scripts`, `npm test`, native packaging and `npm run verify:core -- PATH`.
  Verify the embedded UI and engine together. Run the Linux desktop suites and the native private-review smoke
  on both Mac and Windows architectures. Check file dialogs, safe links, credential storage, Git, PDF handling,
  queued follow-ups, approval teardown and scheduled history. Record installed-app tests separately from builds.
- [ ] Run the managed fixture and Portal typecheck, unit, Gateway (Tool Search off and on), per-user, browser
  and smoke tests with synthetic data. Verify the live-model gate only with an approved test endpoint. A device
  key must never resolve a human review. Record skips and failures, including any missing native environment.

**3. Review, release and recover**

- [ ] Attach this record to the review. Repeat affected checks after any input change. A maintainer reviews the
  diff and tries the candidate. Block adoption on license, privacy, access, compatibility or required test failures.
- [ ] Follow [PUBLISHING.md](PUBLISHING.md). Match the tested hashes to the public release, manifest and live
  Downloads links. Gate desktop installers separately on trusted signing, notarization where applicable and
  installed-app verification. Keep unsigned artifacts private. Never promote a cross-compile as a native test.
- [ ] Retain the previous pin, patches, adapter, locks, binaries and hashes. On regression stop promotion,
  restore the reviewed source set, publish a higher fixed version and recheck downloads. Never retag a release.

| Review record | Evidence |
|---|---|
| Date, owner, reviewer, candidate PR and exact SHA | |
| Old and new Kilo tags/SHAs, advisories and skipped versions | |
| Changed path, client, disposition, risk, owner and regression test (repeat per change) | |
| Platform, candidate hash, native run, installed result and signing (repeat per artifact) | |
| Gateway, browser and live-model results; skips, blockers and follow-up owner | |
| Adopt / defer / reject, last good release, rollback path and verified public URLs | |

## 4. Taking over a release of Kilo

1. Put the new tag, commit, version, date and checksums into `upstream.json`, and set `layer` to 1. Kilo publishes the
   checksums as `kilo-vscode-SHA256SUMS`.
2. `./build/from-release.sh linux-x64`. If it stops, find where Kilo moved the piece it names, and correct the pattern.
   Do not loosen it.
3. Run the panel tests (section 6). Also run `npm test` and `npm run build` in `flatcoworker/`, followed by
   `xvfb-run -a npm run test:desktop` and `npm run test:project` on Linux. Install Poppler locally for [PDF reads](../flatcoworker/README.md#work-with-files).
   Run the [managed test](README.md#build-it-yourself) with the local connector.
4. Read what changed in the places that matter: `git diff <old tag> <new tag> --` followed by the paths in section 5.
5. `./build/from-source.sh`, the panel tests again on the result, and `tests/panel/native.mjs` on Windows and a Mac.
6. Open a pull request with the test results, the list from step 4 and one sentence on each point that matters to us.
   A person reads it, tries the package, and merges.

Look at every new release of Kilo once a week, and at once when it mentions security.

FlatCoworker uses the same `upstream.json` commit. Its [builder](../flatcoworker/build-kilo.mjs) reads only the
reviewed engine sources from Git objects. The [adapter](../flatcoworker/main/kilo.mjs) converts turns and calls the
upstream dispatcher. Changes to those modules arrive on rebuild. A new provider, tool, permission or UI feature
requires explicit integration and tests. Do not import a desktop application or enable new tools just to pass an
upgrade. Keep the Gateway wire version separate from the engine version. Run `npm run verify:core -- PATH` in
`flatcoworker/` to check an extracted executable against the pin and generated engine. This is not code signing.
Run `bash infra/scripts/check-clients.sh quick` from the repository root after installing desktop dependencies.
Run the checks locally before submitting client changes. Private client builds are manual only.

### Weekly intake plan

**Proposal, not an active schedule.** Review once a week, not necessarily release once a week. The maintainer
owns a single queue for FlatCode and FlatCoworker. Review a security advisory immediately, using the same checks.

1. **Separate testing from publishing.** Test locally before requesting any hosted release checks.
   Only a manual run on `dev` with `publish` selected can release a new version. Require
   protected release approval tied to the tested commit before enabling automatic intake.
2. **Monday, 13:17 UTC:** run a GitHub Actions check on the default branch, with a manual rerun option.
   Read the pin from `dev`, not a potentially older default branch. List every release since the pin, including
   intervening fixes. Select the newest stable 7.x by version, skip drafts and prereleases, and report 8.x
   separately under section 7. If there is no newer stable release, skip the upgrade PR but still run the feature watch.
   **Feature watch:** compare `v2` with the last successfully reviewed `v2` commit, not with the 7.x pin.
   Record that commit in the weekly report. For each useful feature, identify the affected client, the owning
   module, any provider or permission changes and a test that would prove it works. Recommend adopting it through
   a stable release, implementing it in our own adapter or UI, or waiting for 8.x. Never merge `v2` wholesale.
3. **Verify and compare.** Resolve the tag to its commit, reject moved tags, and verify the release checksums
   against all eight packages. Compare the two Git trees, not just the release notes or a truncated API response.
   Check section 5, dependencies and license notices. A new endpoint, weaker policy, changed license, missing
   checksum or broken layer blocks adoption. Report the reason and keep the known-good pin.
4. **One draft PR targeting `dev`.** Open or update a bot-owned candidate branch only. Never overwrite human
   edits. Include the proposed pin from step 1 of the upgrade procedure, preserving the platform list. Report
   each change as **FlatCode**, **shared core**, **manual integration**, or **excluded**, with an owner for
   follow-up work. List the previous and proposed commits, skipped releases and any blockers. Keep one weekly
   report even when there is no PR: `versions checked | feature | affected client | automatic or manual | risk |
   test result | owner | decision`. Link the candidate PR and the last known-good build. If the pin or
   candidate changes, invalidate old results and rerun. Keep branch-writing permissions separate from builds
   that execute upstream code. No production credentials, signing keys or publishing permissions in those builds.
5. **Prove both clients.** Run sections 4 and 6 against the proposed commit in isolation. Explicitly start the
   checks on that commit if a bot-created PR does not trigger CI. Test assigned models, budget rejection,
   pending and denied tools, revocation, direct provider isolation, streaming, and edit conflicts with local
   fixtures. Check package identity and notices. Report native launches separately from cross-compilation.
   A failed or missing required check keeps the PR in draft. No live tenant tests on a schedule.
6. **Review and release.** A maintainer reads the diff, tries the candidate and records adopt, defer or reject.
   Release each client separately only after its own approval, platform checks and signing requirements.
   Retain the last working pin, lockfiles, layer, adapter, verified packages and hashes. If a regression ships,
   stop promotion, restore that source set in a reviewed revert and issue a higher product version where needed.
   Recheck Gateway behavior before resuming. Never move an existing release tag.

**First dry run:** compare `v7.9.0` with [`v7.10.0`](https://github.com/Kilo-Org/kilocode/releases/tag/v7.10.0).
The complete tree comparison found 406 changed paths with rename detection off. The root `LICENSE`,
`packages/llm/src/` and the two schema files consumed by FlatCoworker had identical Git object IDs. Both package
manifests and `packages/schema/src/model.ts` changed, so check dependencies before rebuilding. Account,
permission and MCP changes still need FlatCode review. This is a comparison, not an approved upgrade.

## 5. What to look at in a new release

| Place in Kilo's repository | Why |
|---|---|
| `packages/llm/src/`, `packages/schema/src/llm.ts`, `packages/schema/src/schema.ts` | FlatCoworker request and tool formats, dependencies and license notices |
| `packages/kilo-vscode/src/services/cli-backend/server-manager.ts` | How the engine is started and what it is told |
| `packages/opencode/src/config/config.ts`, `paths.ts` | The order in which settings win. Ours must stay last |
| `packages/opencode/src/permission/`, `src/kilocode/permission/` | What is asked, what is forbidden |
| `packages/opencode/src/kilocode/process/env.ts` | What the agent's shell gets to see |
| `packages/opencode/src/session/{prompt,todo,status}.ts`, `src/kilocode/session/{control,goal/state}.ts`, `packages/kilo-vscode/webview-ui/src/context/session.tsx` | Check turn close reasons, background queue priority, goal waits, idle status and whole-list updates before enabling automatic to-do checks |
| `packages/kilo-telemetry/`, `src/services/telemetry/` | New ways to report usage |
| `packages/kilo-gateway/`, `src/kilocode/account/`, `src/kilo-sessions/` | New calls to Kilo's services |
| `packages/opencode/src/mcp/` | How connections are called |
| `packages/kilo-vscode/webview-ui/src/components/chat/PromptInput.tsx`, `prompt-input.css`, `hooks/usePasteCollapse.ts` | Prompt painting, height measurement and paste reconciliation are guarded for latency improvements |
| `LICENSE`, the licenses of bundled programs | We may stop at the last release we can use |

Three kinds of finding stop an upgrade: a new address that is contacted, a setting of ours that no longer wins, and a
change of license.

`build/check-package.py` checks the bundled engine for the local Ollama default, the guard against a saved
Kilo embedding provider and the reader of selected project memory. A current panel alone cannot guarantee local indexing. `update.sh` and
`./build/from-source.sh layer` run this check on cached engines before reuse. If it fails, rebuild the affected
targets from source. Packages made with `from-release.sh` are only for development and lack these engine changes.

## 6. The panel tests

They run a real VS Code in a container, with the stand-in server and without internet. Every name that anything asks
for is written down, and the test fails when one does not belong to VS Code itself. Pictures are in `.work/shots/`.

```bash
./tests/panel/run.sh .work/out/flatcode-linux-x64.vsix                          # a new user, 9 checks
SCENARIO=own ./tests/panel/run.sh .work/out/flatcode-linux-x64.vsix             # a provider of one's own, 5 checks
SCENARIO=provider ./tests/panel/run.sh .work/out/flatcode-linux-x64.vsix        # FlatClaw as a provider, and nothing of Kilo Code's taken over, 9 checks
SCENARIO=beside ./tests/panel/run.sh .work/out/flatcode-linux-x64.vsix <Kilo's own package>    # side by side, 7 checks
SCENARIO=display ./tests/panel/run.sh .work/out/flatcode-linux-x64.vsix          # Display additions, 9 checks
SCENARIO=memory ./tests/panel/run.sh .work/out/flatcode-linux-x64.vsix           # Source build: reloads, long turns and recall in a new chat. Add NEW=1 for direct mode.
SCENARIO=folders ./tests/panel/run.sh .work/out/flatcode-linux-x64.vsix          # Source build: memory in a window with two folders, kept in the project. Add NEW=1 for direct mode.
SCENARIO=timer ./tests/panel/run.sh .work/out/flatcode-linux-x64.vsix            # Models: schedule, cancel and hand off in one session
PACKAGED=1 SCENARIO=todos ./tests/panel/run.sh .work/out/flatcode-linux-x64.vsix # Follow-up first, then checklist recovery. Add NEW=1 for direct mode.
SCENARIO=workspaces ./tests/panel/run.sh .work/out/flatcode-linux-x64.vsix       # personal and FlatCrate profiles, files and session history
SCENARIO=inventory ./tests/panel/run.sh .work/out/flatcode-linux-x64.vsix        # source build: six MCPs, 275+ tools, two crates and direct stdio
OFFLINE=1 PACKAGED=1 SCENARIO=marketplace ./tests/panel/run.sh .work/out/flatcode-linux-x64.vsix # scripted catalog and workspace grants
OFFLINE=1 PACKAGED=1 SCENARIO=claude ./tests/panel/run.sh .work/out/flatcode-linux-x64.vsix # local plugin with a scripted CLI, no subscription
SCENARIO=reasoning ./tests/panel/run.sh .work/out/flatcode-linux-x64.vsix        # managed reasoning picker, defaults and locks
SCENARIO=indexing ./tests/panel/run.sh .work/local/flatcode-linux-x64.vsix      # source build: consent, local embedding fixture, LanceDB and semantic search
SCENARIO=latency ./tests/panel/run.sh .work/out/flatcode-linux-x64.vsix <Kilo's own package> # typed input against stock Kilo
```

Set `OFFLINE=1` to require the cached `flatcode-panel-test` image and offline dependencies, and `PACKAGED=1`
to use the panel files in the VSIX instead of the working copy. Use a source-built package for direct mode:
the development build from a published release still uses Kilo's folders.

On Windows and macOS, and on a Linux that is not in a container, the same tests run in a VS Code that is fetched for them
and has empty folders of its own. They need internet, and nobody writes down the names that are asked for:

```bash
node tests/panel/native.mjs <FlatCode's package for this system>          # a new user, and a provider of one's own, 11 checks
```

## 7. Version 2 of Kilo

Kilo is moving to a new engine. New features go only to its `v2` branch, and the 7.x line we use gets fixes. A preview
of version 2 is on the Marketplace. It will replace the present extension as version 8.0.0. Kilo has named no date.

What we know from a trial on December 16, 2026: FlatCode builds from that branch and answers in VS Code. The seams we
use exist there too, the engine can also take its settings from a server by itself, and rules sent that way held where
7.x can be talked out of them. The ids, the messages between the pages and the extension, and the settings' format
are different.

So: start on 7.x, which works today. Keep the panel thin, and the engine's format on the server's side, where one
change serves everyone. Take the move when three things are true: 8.0.0 is
Kilo's stable release, our panel tests pass on it, and the first point release after it is out. Until then, take the
fixes from 7.x.

FlatCode's own folders matter here: Kilo 8 will take over Kilo's folder and change what is in it, and a 7.x engine that
shares it may stop working.

## 8. If Kilo stops, is sold or changes its license

- **The mirror.** We keep a copy of Kilo's repository with all tags, untouched, in our GitHub organization. The build
  can use it by changing `repository` in `upstream.json`.
- **The license.** What was released under MIT stays under MIT. We can go on from the last such release.
- **It has happened to others.** Another well-known coding extension was bought on December 16, 2026 and put into
  maintenance on the same day. Kilo itself was bought by Anaconda in July 2026.
- **The second choice** is the panel of Kimi Code (MIT and Apache 2.0), whose settings and rules also come from a
  configuration file. The server side of FlatCode would stay as it is: only `config` in the contract is made for one
  engine.
