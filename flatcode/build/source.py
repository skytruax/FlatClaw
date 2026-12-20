#!/usr/bin/env python3
"""What has to change in Kilo's source before we build it. Everything else is in layer/apply.py.

    python3 -I build/source.py <checkout of Kilo>

1. The name in the engine's instructions to the model. Without this, the model's visible reasoning says "You are Kilo".
2. The name in the engine's code: pages after a sign-in, titles of tools, and how it introduces itself to other services.
3. Addresses: nothing asks Kilo's servers for anything, and no service is told that we are Kilo.
4. Folders of our own: ~/.config/flatcode, ~/.local/share/flatcode, ~/.flatcode and /etc/flatcode. With Kilo's, the two
   would share settings, logins (a Kilo account included) and data on a computer that has both. A project's own files
   (kilo.json, .kilo/) keep their names, so that a project set up for Kilo works in FlatCode too.
5. The engine's help on itself, which the agent reads when a person asks how FlatCode works or wants a setting changed.

As in apply.py, a change that finds nothing to change stops the run.
"""
import json, re, sys
from pathlib import Path

ROOT = Path(sys.argv[1]).resolve()
OURS = Path(__file__).resolve().parent.parent
US = json.loads((OURS / "layer/identity.json").read_text(encoding="utf8"))
NAME, ID, SITE = US["name"], US["id"], US["site"]
ISSUES = "https://github.com/skytruax/FlatClaw"  # FlatClaw and FlatCode have one place for problems and wishes
ENGINE, CORE, PANEL = ROOT / "packages/opencode/src", ROOT / "packages/core/src", ROOT / "packages/kilo-vscode/src"
WORD = r"(?<![\w./@-])Kilo(?: Code)?(?!\w|/|\.\w|-)"  # the name as a word, not inside an address, a file name or an identifier


def edit(path: Path, pattern: str, new: str, times: int) -> None:
    text = path.read_text(encoding="utf8")
    text, n = re.subn(pattern, new, text)
    if n != times:
        sys.exit(f"STOP: {path.relative_to(ROOT)}: expected {times} of {pattern}, found {n}")
    path.write_text(text, encoding="utf8")


# 1. The engine's instructions are text files. The name, and the addresses for help and feedback.
named = 0
for folder in (ENGINE, CORE):
    for path in sorted(folder.rglob("*.txt")):
        old = path.read_text(encoding="utf8")
        new = re.sub(WORD, NAME, old)
        new = re.sub(r"https://github\.com/Kilo-Org/kilocode", ISSUES, new)
        new = re.sub(r"https://kilo\.ai/docs[\w./#-]*", SITE, new)
        if new != old:
            path.write_text(new, encoding="utf8")
            named += 1
            left = re.findall(r"You are (?!FlatCode)Kilo[^\n]{0,40}", new)
            if left:
                sys.exit(f"STOP: {path.relative_to(ROOT)} still says: {left[0]}")
if named < 15:
    sys.exit(f"STOP: only {named} of the engine's instruction files carried the name. Kilo has moved them.")
edit(ENGINE / "kilocode/soul.txt", r"You are FlatCode", "You are FlatCode, the coding agent of FlatClaw", 1)
edit(ENGINE / "kilocode/indexing.ts", r"in Kilo Settings", f"in the {NAME} settings", 1)
# Apply the fallback after merging project and global settings, never in the overriding server config.
# An old explicit hosted selection needs a new choice, not a silent change of destination.
edit(ENGINE / "kilocode/indexing.ts",
     re.escape('const merged = indexingWithKiloDefault({ ...global, ...cfg.indexing }, auth) ?? {}'),
     '''const merged: IndexingConfig = { provider: "ollama", ...global, ...cfg.indexing }
    if (merged.provider === "kilo") {
      return track(hit, await inert(() => disabledIndexingStatus("Choose a new embedding provider in Settings > Indexing.")))
    }''', 1)
edit(ENGINE / "kilocode/indexing.ts", re.escape('import { indexingWithKiloDefault, type KiloIndexingAuth }'),
     'import { type KiloIndexingAuth }', 1)

# 2. and 3. Addresses first: these patterns still look for Kilo's name.
for path, times in ((CORE / "plugin/provider", 6), (ENGINE / "provider/provider.ts", 6)):  # OpenRouter and others list the programs that call them
    files = sorted(path.glob("*.ts")) if path.is_dir() else [path]
    edits = 0
    for f in files:
        text, n = re.subn(r'(?i)("http-referer"\]?\s*(?:\?\?=|=|:)\s*")https://kilo\.ai/"', rf'\g<1>{SITE}"', f.read_text(encoding="utf8"))
        edits += n
        if n:
            f.write_text(text, encoding="utf8")
    if edits != times:
        sys.exit(f"STOP: {path.relative_to(ROOT)}: expected {times} addresses sent to providers, found {edits}")
edit(CORE / "plugin/provider/llmgateway.ts", r'("X-Source"\] = ")kilo"', rf'\g<1>{ID}"', 1)
edit(CORE / "plugin/provider/nvidia.ts", r'(\?\?= ")KiloCode"', rf'\g<1>{NAME}"', 1)
edit(ENGINE / "session/network.ts", r'"https://kilo\.ai", ', "", 1)  # is this computer online? The two neutral addresses stay
edit(ENGINE / "mcp/oauth-provider.ts", r'(client_uri: ")https://kilo\.ai"', rf'\g<1>{SITE}"', 1)
edit(ENGINE / "kilocode/mcp/client-metadata.ts", r"https://kilo\.ai/docs/oauth/kilo/client\.json", f"{SITE}oauth/client.json", 1)  # on our website
edit(ENGINE / "kilocode/config/claude-migration.ts", r"https://kilo\.ai/docs/getting-started/settings", SITE, 1)
edit(ENGINE / "kilocode/config/config.ts", r"https://kilo\.ai/docs/getting-started/settings", SITE, 1)
edit(ENGINE / "kilocode/provider/error.ts", r" See https://kilo\.ai/docs/ai-providers/gemini\.", "", 1)
claw = re.sub(r'fill="#\w+"', 'fill="currentColor"', re.search(r"<g .*</g>", (OURS / "layer/icons/kilo-dark.svg").read_text(encoding="utf8"), re.S)[0])
edit(CORE / "kilocode/oauth/page.ts", r'(?s)viewBox="0 0 100 100"( fill="none" aria-label="Kilo Code" role="img">).*?</svg>', lambda m: f'viewBox="0 0 110 110"{m[1]}{claw}</svg>', 1)

HELP = ENGINE / "kilocode/skills/kilo-config.md"
for pattern, new, times in (
    (r"(?<=\.config/)kilo(?=/)", ID, 11),
    (r"(?m)^3\. `~/\.kilocode/`\n4\. (.*)\n5\. ", r"3. \1\n4. ", 1),
    (r" (?:or|and) `~/\.kilocode/(?:workflows/)?`", "", 2),
    (r", `~/\.kilocode/command/\*\.md` \(legacy home\)", "", 1),
    (r"~/\.kilo/", f"~/.{ID}/", 3),
    (r"`/etc/kilo/`, macOS: `/Library/Application Support/kilo/`, Windows: `%ProgramData%\\kilo\\`", rf"`/etc/{ID}/`, macOS: `/Library/Application Support/{ID}/`, Windows: `%ProgramData%\\{ID}\\`", 1),
    (r"the built-in Kilo Gateway as well as any from the OpenAI provider", "the Anthropic and OpenAI providers", 1),
    (r'"disabled_providers": \["kilo", "openai"\]', '"disabled_providers": ["anthropic", "openai"]', 1),
    (r"\(e\.g\., `kilo`, ", "(e.g., ", 1),
    (r"For the full product guidance, use the canonical \[Agent Manager reference\][^\n]*\n\n", "", 1),
):
    edit(HELP, pattern, new, times)

for place in (
    ROOT / "packages/kilo-memory/src", CORE / "plugin/provider", CORE / "kilocode/caffeination.ts", CORE / "kilocode/oauth/page.ts",
    *(ENGINE / p for p in (
        "agent/agent.ts", "mcp/oauth-callback.ts", "mcp/oauth-provider.ts", "plugin/digitalocean.ts", "plugin/openai/codex.ts", "provider/provider.ts",
        "kilocode/background-process/index.ts", "kilocode/config/claude-migration.ts", "kilocode/config/config.ts", "kilocode/mcp-oauth-callback.ts",
        "kilocode/skills/builtin.ts", "kilocode/skills/kilo-config.md", "kilocode/system-prompt.ts")),
):
    files = [f for f in (sorted(place.rglob("*.ts")) if place.is_dir() else [place]) if re.search(WORD, f.read_text(encoding="utf8"))]
    if not files:
        sys.exit(f"STOP: {place.relative_to(ROOT)} no longer carries the name")
    for f in files:
        f.write_text(re.sub(WORD, NAME, f.read_text(encoding="utf8")), encoding="utf8")
edit(ENGINE / "plugin/xai.ts", r"\bKilocode(?= - xAI|\.</p>)", NAME, 3)

# 4. The folders. The first line is the engine's, the others are the extension's own idea of the same place.
edit(CORE / "global.ts", r'(?m)^const app = "kilo"', f'const app = "{ID}"', 1)
edit(PANEL / "kilo-provider/config-file.ts", r'"\.config"\), "kilo"\)', f'".config"), "{ID}")', 1)
edit(PANEL / "documents/document-reader.ts", r'"kilo", "plans"', f'"{ID}", "plans"', 1)
edit(PANEL / "agent-manager/pool/home.ts", r'"kilo", "worktree-pool"', f'"{ID}", "worktree-pool"', 1)
edit(PANEL / "agent-manager/project/avatar.ts", r'"kilo", "project-avatars"', f'"{ID}", "project-avatars"', 1)
# The engine keeps the agent from editing its settings folder. It looks for the folder by name.
edit(ENGINE / "kilocode/permission/config-paths.ts", r'(/\.?config/)kilo(?=[/"])', rf"\1{ID}", 5)  # four tests and a comment
edit(ENGINE / "kilocode/permission/config-paths.ts", r'XDG_CONFIG_HOME, "kilo"\)', f'XDG_CONFIG_HOME, "{ID}")', 1)
# Where the engine looks for a sign-in to Kilo. With a folder of its own, a Kilo account on this computer never reaches FlatCode.
edit(ENGINE / "kilocode/account/local.ts", r'"kilo-uts"', f'"{ID}-uts"', 3)
# What the engine takes from the home folder: settings, rules, commands, skills, ignore lists, and an old login.
home = 0
for f in sorted(ENGINE.rglob("*.ts")):
    text, n = re.subn(r'(\bhome(?:dir)?(?:\(\))?), "\.kilo(?:code)?"', rf'\1, ".{ID}"', f.read_text(encoding="utf8"))
    home += n
    if n:  # two folders of Kilo's have become one of ours, so a pair of them is one
        f.write_text(re.sub(rf'(path\.join\([\w.]+(?:\(\))?, "\.{ID}"(?:, "\w+")?\)),\s+\1', r"\1", text), encoding="utf8")
if home != 20:
    sys.exit(f"STOP: expected 20 places that look into the home folder, found {home}")
edit(ENGINE / "config/paths.ts", r'targets: \["\.kilocode", "\.kilo"\],( // kilocode_change\n\s*start: Global\.Path\.home)', rf'targets: [".{ID}"],\1', 1)
edit(ENGINE / "kilocode/config/config.ts", r'(isConfigDir\(.*\{\n\s*return )', rf'\1dir.endsWith(".{ID}") || ', 1)
edit(ENGINE / "kilocode/modes-migrator.ts", r'homedir\(\), "\.kilocodemodes"', f'homedir(), ".{ID}modes"', 1)
edit(ENGINE / "kilocode/config/sources.ts", r"findUp\(\[\.\.\.roots\], Global\.Path\.home", f'findUp([".{ID}"], Global.Path.home', 1)
# The storage of Kilo's older extension, from which it takes connections (with their tokens), modes and skills.
edit(ENGINE / "kilocode/paths.ts", r'"kilocode\.kilo-code"', f'"{US["publisher"].lower()}.{ID}"', 3)
# Settings for a whole computer, which its administrator hands out.
edit(ENGINE / "config/managed.ts", r'(return "/(?:Library/Application Support|etc)/)kilo"', rf'\g<1>{ID}"', 2)
edit(ENGINE / "config/managed.ts", r'"C:\\\\ProgramData", "kilo"\)', rf'"C:\\\\ProgramData", "{ID}")', 1)
edit(ENGINE / "config/managed.ts", r'"ai\.opencode\.managed"', f'"org.flatclaw.{ID}"', 1)
edit(PANEL / "kilo-provider/config-file.ts", r'const HOME = \["\.kilo", "\.kilocode", "\.opencode"\]', "const HOME: string[] = []", 1)

# Kilo once ran commands without asking, and writes "bash": "allow" into settings that exist before its first start, to keep
# it that way for its older users. FlatCode has none. A settings file that a company hands out must not be opened up by this.
edit(ENGINE / "kilocode/config/config.ts", r"(export async function migrateBashPermission\(\) \{\n)", r"\1    return\n", 1)

# 5. The help on itself. With Kilo's folder in it, the agent would change the settings of a Kilo Code on the same computer.
HELP.write_text(HELP.read_text(encoding="utf8").rstrip("\n") + "\n\n" + (OURS / "layer/WHERE.md").read_text(encoding="utf8"), encoding="utf8")
edit(ENGINE / "kilocode/skills/builtin.ts", r'name: "kilo-config"', f'name: "{ID}-config"', 1)
edit(ENGINE / "kilocode/skills/builtin.ts", r"agent-manager\.json recovery\.", f"agent-manager.json recovery, or where {NAME} keeps sessions, memory, keys and logs.", 1)
print(f"source: the name in {named} instruction files and in the engine's code, no address of Kilo, folders of our own")
