## Where FlatCode keeps things

`~` is your home folder, on Windows too (`C:\Users\<name>`). FlatCode has folders of its own. It shares nothing with a
Kilo Code on the same computer except the files of a project.

| What | Where |
|---|---|
| Sessions of all projects: messages, tool calls, to-dos | One SQLite database, `sessions.db`, in VS Code's storage for this extension. Linux: `~/.config/Code/User/globalStorage/flatclaw.flatcode/`. macOS: `~/Library/Application Support/Code/User/globalStorage/flatclaw.flatcode/`. Windows: `%APPDATA%\Code\User\globalStorage\flatclaw.flatcode\`. Only ever open it read-only |
| Keys of model providers | `~/.local/share/flatcode/auth.json`. Never show its contents |
| The key of a FlatClaw server | VS Code's secret storage, in no file |
| Settings, commands, agents and skills for every project | `~/.config/flatcode/`, the settings in `kilo.jsonc` |
| Instructions for every project | `~/.config/flatcode/AGENTS.md`, or `~/.claude/CLAUDE.md` |
| Settings for a whole computer, handed out by its administrator | `kilo.json` in `/etc/flatcode/` (Linux), `/Library/Application Support/flatcode/` (macOS) or `%ProgramData%\flatcode\` (Windows). They win over a person's own |
| Settings of one project | `kilo.json` or `kilo.jsonc`, and the folder `.kilo/`, in the project. Kilo Code reads the same files |
| Instructions of one project | `AGENTS.md` and `CLAUDE.md` in the project |
| Settings of the panel | VS Code's own settings, under `flatcode.` |
| Memory, when it is switched on for a project | `~/.local/share/flatcode/memory/<project>-<number>/`, as text files |
| Copies of changed files, for undo | `~/.local/share/flatcode/snapshot/` |
| Long results of tools | `~/.local/share/flatcode/tool-output/` |
| Logs | `~/.local/share/flatcode/log/` |
| Working copies of the Agent Manager | `.kilo/worktrees/` in the project |

For a question about FlatCode, do not read or change `~/.config/kilo` or `~/.local/share/kilo`. They belong to Kilo Code.
