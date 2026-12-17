# FlatCode

The coding agent of FlatClaw, as an extension for VS Code. It reads and changes the files of a project, runs commands,
and shows every step.

**[Download it for Windows, macOS or Linux](https://flatclaw.org/flatcode/)**. FlatCode is a preview.

![FlatCode in VS Code: at the left the agent explains what it did and shows the passing tests, at the right the changed files as a comparison](../web/public/flatcode/work.webp)

## Two ways to use it

**With a provider of your own.** Any model provider you have a key for, or any server with an OpenAI-compatible address,
one on your own hardware included. This works today.

**With FlatClaw.** You choose FlatClaw as the provider and enter the address of your company's FlatClaw server and a key.
From then on an administrator manages FlatCode for you, in the same pages that set up your FlatClaw agent: the models, the
connections, the rules, the limits. The panel side of this is in the preview. The server side is in development and comes
with one of the next releases of FlatClaw.

![The provider settings: FlatClaw first, then the providers one can use with a key of one's own](../web/public/flatcode/providers.webp)

It is [Kilo Code](https://github.com/Kilo-Org/kilocode) (MIT) with our name and a thin layer of our own. Kilo develops
the agent and the panel, and we take over each release. Kilo's accounts, gateway, cloud and marketplace are out.

FlatCode is a part of FlatClaw: it lives in this repository and ships with FlatClaw's releases.

## Start

1. Download the package for your system from [flatclaw.org/flatcode](https://flatclaw.org/flatcode/).
2. In VS Code, open the Extensions view, choose "Install from VSIX…" in its menu, and pick the file. In a terminal:
   `code --install-extension flatcode-<version>-<system>.vsix`.
3. Open FlatCode from the bar at the left, press "Use my own provider", connect a provider with your key, and pick a model
   under the message field.

| | |
|---|---|
| ![FlatCode shows the change it wants to make, with the buttons Allow once and Deny](../web/public/flatcode/asks.webp) | ![The Agent Manager with three jobs, each with the number of lines it has changed](../web/public/flatcode/agents.webp) |
| "Review first" asks before every edit and every command. "High autonomy" works inside the project without asking. | The Agent Manager runs several jobs at once, each in its own working copy of the repository. |

Text colors and the height of the reasoning window are settings of FlatCode's own, on the Display page:

![The display settings, with text colors and the height of the reasoning window](../web/public/flatcode/display.webp)

Where it keeps your sessions, settings and keys: [layer/WHERE.md](layer/WHERE.md).

## Build it yourself

Needs Docker, Python 3 and Node 22 or newer.

```bash
./build/from-source.sh linux-x64   # or any other platform, or none for all eight. The packages are in .work/out/
npm test                           # our own files, about a second
./tests/panel/run.sh .work/out/flatcode-linux-x64.vsix   # a new user in a real VS Code, in a container without internet
```

FlatCode and Kilo Code run side by side in the same VS Code, each with its own sessions and settings.
[PUBLISHING.md](PUBLISHING.md) has more on trying it locally, with a stand-in for the FlatClaw server.

## What to read

| File | What it is for |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | How it works, who enforces what, the dangers, what was tried |
| [CONTRACT.md](CONTRACT.md) | Everything the panel and the FlatClaw server say to each other |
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
