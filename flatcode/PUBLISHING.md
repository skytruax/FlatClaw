# Trying, sharing and publishing FlatCode

**FlatClaw v0.4.16:** FlatCode 7.9.7 for Linux x64 uses the [download manifest](../web/data/flatcode.json).
FlatCoworker 0.3.6 is a separate source preview. Use the [Kilo upgrade checklist](UPSTREAM.md#upgrade-checklist)
to record the reviewed changes, test runs and hashes for each client.

## 1. On your own computer, beside Kilo Code

FlatCode and Kilo Code can be installed in the same VS Code and used at the same time. Each has its own icon in the bar
at the left, its own commands, settings and sessions. That makes it easy to give both the same task and compare.

```bash
cd flatcode
./build/from-source.sh linux-x64  # a few minutes. Or ./build/from-release.sh linux-x64, under a minute
./try.sh                          # installs FlatCode, starts a stand-in FlatClaw server, prints its address and a key
```

`try.sh` needs the settings of a model provider in `.work/try.env`. The first lines of the script show an example. Open
FlatCode, enter the address and the key it printed, and work. The stand-in server runs until you press Ctrl+C, and
answers only on this computer. You can also skip the server: choose "Use my own provider" on the first page.

After changing something in `panel/`, run `./build/from-source.sh layer` and `./try.sh` again, or copy the files into
`~/.vscode/extensions/flatclaw.flatcode-<version>/flatcode/` and run "Developer: Restart Extension Host". To remove
FlatCode: `code --uninstall-extension flatclaw.flatcode`.

For a try that leaves your own VS Code alone, start a second one with empty folders:

```bash
code --user-data-dir /tmp/try-user --extensions-dir /tmp/try-extensions --install-extension .work/out/flatcode-linux-x64.vsix
code --user-data-dir /tmp/try-user --extensions-dir /tmp/try-extensions <a project>
```

## 2. Where releases come from

Every release is built from Kilo's source at the commit that `upstream.json` names, by the scripts in `build/`. The
packages are attached to a release of FlatClaw on GitHub, with their checksums, and the
[website](https://flatclaw.org/flatcode/) links to them. A package installed by hand does not update itself.

You can check that a package comes from these sources: build it yourself and compare the files inside. For 7.9.3 on Linux
x64, a second build from a fresh copy of this repository had the same 1,297 files, byte for byte.

`layer` in `upstream.json` is our version on the present Kilo release. Raise it in the same change that should go out.

Before a release:

1. `npm test`, and `build/from-source.sh` for all platforms.
2. `python3 -I build/check-package.py .work/out/flatcode-*.vsix`. It refuses a package that lacks one of the points of
   section 3.
3. The panel tests on Linux ([UPSTREAM.md](UPSTREAM.md), section 6), and `tests/panel/native.mjs` with the same files on
   Windows and on a Mac.

Publishing to the VS Code Marketplace works the same way, with the same files. There is no hidden or private listing on the
public Marketplace: a package that is published, also as a pre-release, can be found by everyone.

## 3. What every package must contain

`build/check-package.py` checks these.

1. **Our identity**: name, publisher, icon, description, README, repository, support link and keywords. Nothing of
   Kilo's, except the credit "built from Kilo Code (MIT)".
2. **What data goes where, and why**, in the README and again on the website. Prompts, code and tool results can go to
   a provider directly or through FlatClaw Gateway. A hosted model receives the request content. Connected services
   receive the inputs their tools need. Nothing goes to us.
3. **Licenses**: Kilo's MIT text with both copyright lines (Kilo Code and opencode), and ours. The license, source
   archive and build script of bubblewrap (LGPL), which Kilo already ships. The texts of all libraries in the panel and
   the engine (`build/notices.mjs` collects them) and those of the Bun runtime, which Kilo leaves out.
4. **No ffmpeg.** Kilo ships one for voice input. The file for Macs with Apple chips says of itself "nonfree and
   unredistributable", and the others are under the GPL. We may not pass on the first and do not want the second. On
   a Mac the system records by itself. Elsewhere an installed ffmpeg is used.
5. **No secrets and no addresses** of any FlatClaw server.
6. **An engine that starts**: for the right processor, marked as a program, and on a Mac with a signature that matches the
   file. Macs end a program whose signature belongs to another file.
7. **Local indexing support** in the packaged engine. A stock upstream engine is for development only. Rebuild from source
   if the cached engine fails the indexing check.

## 4. Version numbers

The Marketplace accepts only three numbers. Ours carry Kilo's version and our own layer:

```
FlatCode 7.9.1    = Kilo 7.9.0, first version of our layer      (7.9 . 0×100 + 1)
FlatCode 7.9.5    = Kilo 7.9.0, fifth version of our layer
FlatCode 7.9.101  = Kilo 7.9.1, first version of our layer      (7.9 . 1×100 + 1)
```

A published number can never be used again. FlatCode carries the label "Preview" (`preview` in `layer/identity.json`).
The Gateway API first shipped in v0.4.11. [Upgrade the Portal](../portal/README.md#upgrade-and-migration) for per-member permissions.

## 5. When a release is bad

Publish a higher version that fixes it. Taking a package away does not remove it from computers that have it. A panel
that must not be used any more is refused by the FlatClaw servers (`minimumPanel`, [CONTRACT.md](CONTRACT.md) section 2).

## 6. Signatures

Our engines carry no certificate. The one for Macs with Apple chips has the simple signature of the build tool. The one for
Intel Macs has a signature that does not match the file, and the checks refuse that package, so there is none yet. Windows'
Smart App Control refuses unknown programs without a signature; where it is switched on, FlatCode's engine may not start.

## 7. FlatCoworker desktop

Desktop signing is separate from the VSIX. The private manual workflow accepts
only `unsigned-private-preview` from a private non-fork repository. Never distribute these builds. The Tauri
packages are not eligible for the public download manifest. The previous signing jobs are disabled and cannot
be used for this build. Keep them disabled until the native signing and installed-app checks have been ported
and tested on both architectures of Windows and macOS.

Before enabling a signed release, require a protected default branch and reviewers on a `flatcoworker-signing`
GitHub environment restricted to that branch. Configure these inputs there, never in the app or checkout:

- Apple secrets: `APPLE_P12_BASE64` (Developer ID Application certificate with key), `APPLE_P12_PASSWORD`,
  `APPLE_API_KEY_BASE64` (App Store Connect team API key). Variables: `APPLE_TEAM_ID`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`.
- Windows variables: `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`, `AZURE_SIGNING_ENDPOINT`,
  `AZURE_SIGNING_ACCOUNT`, `AZURE_CERTIFICATE_PROFILE`, `WINDOWS_PUBLISHER` (full certificate subject).
  Use a Public Trust profile with signer rights limited to that profile. Restrict the federated credential to
  `repo:OWNER/REPO:environment:flatcoworker-signing`.

Require a successful native run for both architectures of both systems. A failed or missing signature, timestamp,
notarization, installed-app test or checksum stops collection. Do not replace the collection with a local rebuild.
After release approval, publish the four installers and `SHA256SUMS` from the collected signed artifact together
as `flatcoworker-v<VERSION>` in the public FlatClaw releases. In `web/`, run
`npm run desktop:verify -- OWNER/REPO RUN_ID` against the signing repository. This compares the public assets
with the native run before writing website metadata. Review and retain the metadata, rebuild the site, publish
its static export, and check the live links. The signing job never deploys the website or creates a GitHub release.

## Sources

- [Publishing extensions](https://code.visualstudio.com/api/working-with-extensions/publishing-extension)
- [Publisher Agreement](https://aka.ms/vsmarketplace-agreement), [Marketplace policies](https://aka.ms/vsmarketplace-policies)
- [FFmpeg's license](https://ffmpeg.org/legal.html)
