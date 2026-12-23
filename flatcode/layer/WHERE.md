## Where FlatCode keeps things

`~` is your home folder, on Windows too (`C:\Users\<name>`). FlatCode has folders of its own. It shares nothing with a
Kilo Code on the same computer except the files of a project.

| What | Where |
|---|---|
| Sessions: messages, tool calls, to-dos | `sessions.db` for direct use, `profiles/<profile>/sessions.db` per Gateway profile. Both are relative to this extension's VS Code storage. Open databases read-only. |
| Extension storage | Linux: `~/.config/Code/User/globalStorage/flatclaw.flatcode/`. macOS: `~/Library/Application Support/Code/User/globalStorage/flatclaw.flatcode/`. Windows: `%APPDATA%\Code\User\globalStorage\flatclaw.flatcode\` |
| Keys for direct model providers | `~/.local/share/flatcode/auth.json`. Never show its contents |
| FlatClaw Gateway device key | VS Code's secret storage. The Gateway's provider and service credentials stay on the server |
| Settings, commands, agents and skills for every project | `~/.config/flatcode/`, the settings in `kilo.jsonc` |
| Instructions for every project | `~/.config/flatcode/AGENTS.md`, or `~/.claude/CLAUDE.md` |
| Settings for a whole computer, handed out by its administrator | `kilo.json` in `/etc/flatcode/` (Linux), `/Library/Application Support/flatcode/` (macOS) or `%ProgramData%\flatcode\` (Windows). They win over a person's own |
| Settings of one project | `kilo.json` or `kilo.jsonc`, and the folder `.kilo/`, in the project. Kilo Code reads the same files |
| Instructions of one project | `AGENTS.md` and `CLAUDE.md` in the project |
| Settings of the panel | VS Code's own settings, under `flatcode.` |
| Default project memory, selection, index and session summaries | `~/.local/share/flatcode/memory/<project>-<number>/` |
| Project memory that a person keeps in the project | `.flatcode/memory/` in the project, or the file or folder chosen in Settings > Context |
| Copies of changed files, for undo | `~/.local/share/flatcode/snapshot/` |
| Long results of tools | `~/.local/share/flatcode/tool-output/` |
| Logs | `~/.local/share/flatcode/log/` |
| Working copies of the Agent Manager | `.kilo/worktrees/` in the project |

The home-directory paths above describe direct use. Gateway profiles separate local engine data and settings by
Portal, account and workspace. Switching FlatCrates does not change the project directory or upload its contents.

Project memory starts off. Settings > Context > Project memory names the project it acts on. In a window with
several folders that is the first one, where the chat works. Keep in this project puts the notes in
`.flatcode/memory` of the project. Choose file and Choose folder take a trusted Markdown or text file or a folder
elsewhere. Folder mode reads top-level notes and saves to `MEMORY.md`. A note that came from a file is named by
that file and line, such as `MEMORY.md:12`, and is cut short: open the file for the rest. The card names a file it
left out and says why. Use default switches
back without moving or deleting notes. In the intended project, use `/memory status` to check, `/memory on` to enable,
`/memory remember <project fact>` to save a note, and `/memory show` to check the result in another chat.
`/memory auto off` turns off automatic capture. `/memory off` disables memory without deleting existing notes.
Enabled memory can be sent to the selected model as context. It is separate from local chat history.

For a question about FlatCode, do not read or change `~/.config/kilo` or `~/.local/share/kilo`. They belong to Kilo Code.
