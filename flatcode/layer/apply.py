#!/usr/bin/env python3
"""Turns a package of Kilo Code into a package of FlatCode.

    python3 -I layer/apply.py <kilo.vsix> <flatcode.vsix>
    python3 -I layer/apply.py <kilo.vsix>                    only checks that the layer still fits

A package (.vsix) is a zip file: package.json for VS Code, extension.vsixmanifest for the Marketplace, bundled
scripts in dist/, the engine in bin/. It does not matter whether Kilo published the package or we built it from
Kilo's source. Every change to Kilo's part is in this file, and UPSTREAM.md says why it is there. A change that
finds nothing to change stops the run: Kilo has moved something, and a person has to look.
"""
import json, re, sys, zipfile
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
UPSTREAM = json.loads((ROOT / "upstream.json").read_text(encoding="utf8"))
US = json.loads((HERE / "identity.json").read_text(encoding="utf8"))  # also read by build/source.py and build/check-package.py
NAME, ID, SITE, SOURCE = US["name"], US["id"], US["site"], US["source"]
NOWHERE = "http://127.0.0.1:9"  # nothing listens there, so a call fails at once and goes nowhere
ENGINE = 'require("../flatcode/engine.js")'
found: Counter = Counter()


def edit(what: str, pattern: str, new, text: str) -> str:
    text, n = re.subn(pattern, new, text)
    found[what] += n
    return text


# 1. Names. "Kilo" and "Kilo Code" as a word, not inside an address, a file name or a longer word.
WORD = r"(?<![\w./@-])Kilo(?: Code)?(?: \(v2(?: preview)?\)| v2)?(?!\w|/|\.\w|-)"
# Texts for people sit in pairs such as "settings.title":"Kilo settings", in every language. Only these values are touched.
KEY = re.compile(r"\"[\w-]+(?:\.[\w-]+)+\":([\"'`])")
END = {q: re.compile(r"(?:[^" + q + r"\\]|\\.)*" + q, re.S) for q in "\"'`"}


def texts(script: str) -> str:
    out, at = [], 0
    for m in KEY.finditer(script):
        if m.start() < at:
            continue
        value = END[m[1]].match(script, m.end())
        if value and "Kilo" in value[0]:
            out += [script[at:m.end()], edit("texts", WORD, NAME, value[0])]
            at = value.end()
    return "".join(out) + script[at:]


# 2. Ids of commands, settings, views and panels. Two extensions cannot register the same ones, and people see them.
def ids(text: str) -> str:
    text = edit("ids", r"\bkilo-code\.new\b", ID, text)
    return edit("ids of views", r"\bkilo-code(?=\.SidebarProvider\b|\.agentTerminalFocus\b|-ActivityBar\b)", ID, text)


# 3. Scripts in dist/.
def prompt_fast_path(text: str) -> str:
    # The transparent prompt is painted through an overlay. With no collapsed pastes, a full text diff and a fresh []
    # just repeat highlight work. Advance the previous-text snapshot instead; real paste ranges use Kilo's whole path.
    pattern = re.compile(
        r"if\((?P<value>[$\w]+)===(?P<prev>[$\w]+)\)return;"
        r"let (?P<next>[$\w]+)=(?P<edit>[$\w]+)\?"
        r"[$\w]+\((?P<pastes>[$\w]+)\(\),(?P=edit)\.start,(?P=edit)\.end,(?P=edit)\.length\)"
        r":[\w$]+\((?P=pastes)\(\),(?P=prev),(?P=value)\);"
        r"(?P=prev)=(?P=value),[\w$]+\((?P=next)\)"
    )
    def fast(match: re.Match) -> str:
        same = f"if({match['value']}==={match['prev']})return;"
        return f"{same}if({match['pastes']}().length===0){{{match['prev']}={match['value']};return}}{match[0][len(same):]}"

    text, count = pattern.subn(fast, text)
    if count > 1:
        raise RuntimeError("STOP: the prompt fast-path anchor is not unique in one bundle")
    found["prompt fast path"] += count

    # Chromium sizes a textarea intrinsically with field-sizing. Do not force layout on every key when that is available.
    # The max-height remains Kilo's 200 px. Empty values and unsupported engines keep the original auto-size path,
    # because native field-sizing may count the multiline placeholder as content.
    size = re.compile(r"(?<![\w$])([\w$]+)&&\(\1\.style\.height=\"auto\",\1\.value&&\(\1\.style\.height=`\$\{Math\.min\(\1\.scrollHeight,200\)\}px`\)\)")
    def sized(match: re.Match) -> str:
        e = match[1]
        return f'{e}&&(({e}.style.fieldSizing==="content"&&{e}.value)||(CSS.supports("field-sizing","content")&&{e}.value?({e}.style.height="",{e}.style.fieldSizing="content"):({e}.style.height="auto",{e}.style.fieldSizing="",{e}.value&&({e}.style.height=`${{Math.min({e}.scrollHeight,200)}}px`))))'

    text, count = size.subn(sized, text)
    if count > 1:
        raise RuntimeError("STOP: the native prompt-sizing anchor is not unique in one bundle")
    found["prompt sizing"] += count
    return text


def account_free(bundle: str, text: str) -> str:
    """Settings ships both inline and split into lazy modules with generated filenames."""
    def replace(label, pattern, replacement, expected=1):
        nonlocal text
        text, n = re.subn(pattern, replacement, text)
        if n != expected:
            sys.exit(f"STOP: {bundle}: expected {expected} {label}, found {n}")

    if bundle == "extension.js":
        found["account host"] += 1
        replace("agent manager state", r'this\.file=(path\d*\.join\((root\d*),KILO_DIR,STATE_FILE\))',
                rf'this.file={ENGINE}.managerState(\2,\1)')
        # Use the same local SDK client as the chat. Never pass the client to the webview.
        replace("session timer client", re.escape('mcpAuth(connectionService,{onUrl:showAuthUrl})'),
                rf'{ENGINE}.client=()=>connectionService.getClient();\g<0>')
        # Existing keybindings must not reopen the old account editor.
        replace("profile command", re.escape('settingsEditorProvider.openPanel("profile",void 0,void 0,void 0,opts?.login===!0?"login":void 0)'),
                'settingsEditorProvider.openPanel("settings","providers")')
        replace("obsolete account notification",
                r'notifyLegacyLogin\(\)\{if\(legacyNotices\.has\(this\.connectionService\)\)return;'
                r'legacyNotices\.add\(this\.connectionService\);let \w+=vscode\d+\.l10n\.t\("Open Kilo Profile"\),'
                r'[^{}]+"kilo-code\.new\.profileButtonClicked"[^{}]+\}get authCtx\(\)',
                'notifyLegacyLogin(){}get authCtx()')
        replace("hosted embedding catalog handler",
                r'case"requestKiloEmbeddingModels":this\.fetchAndSendKiloEmbeddingModels\(\)\.catch\([^;]+\);break;', '')
        return text

    if bundle == "webview.js":
        found["profile button"] += 1
        replace("profile button", r'\{key:"profile",icon:"user",button:"profile",run:\(\)=>\w+\("openProfilePanel"\)\},', '')
        replace("profile shortcut", r'case"profileButtonClicked":(\w+)\("profile"\);', r'case"profileButtonClicked":\1("settings");')
    if '"settings.experimental.share.title")' in text:
        found["sharing settings"] += 1
        replace("share mode", r',(?=\w+\(\w+,\{get title\(\)\{return \w+\.t\("settings\.experimental\.share\.title"\))', ',false&&')
        replace("remote status", r'\b\w+\.postMessage\(\{type:"requestRemoteStatus"\}\),', '')
    if '"settings.models.hidePromptTraining.title")' in text:
        found["model settings"] += 1
        replace("gateway model filter", r',(?=\w+\(\w+,\{get title\(\)\{return \w+\.t\("settings\.models\.hidePromptTraining\.title"\))', ',false&&')
        replace("speech endpoint", r'\b\w+\.t\("settings\.models\.speechToTextBaseUrl\.description"\)',
                '"Enter an OpenAI-compatible endpoint. Audio is sent to its /audio/transcriptions route."')
        replace("speech model", r'\b\w+\.t\("settings\.models\.speechToTextModel\.description"\)', '"Choose a model for speech input."')
        replace("speech setup", r'\b\w+\.t\("settings\.models\.speechToText\.disabledDescription"\)',
                '"Set a transcription endpoint to enable speech input."', 2)

    # Disabling the provider in engine.js is not enough: both provider pickers synthesize it.
    if '"settings.providers.byokRestricted")' in text:
        found["provider settings"] += 1
        replace("gateway card", r'("settings\.providers\.byokRestricted"\)\}\}\)\}\}\),\w+\),[\w$]+\(\w+,\w+\(\w+,\{get when\(\)\{)return!\w+\(\)\.has\(\w+\)', r'\1return false')
        replace("provider dialog fallback", r'\((\w+)\.some\(\w+=>\w+\.id===\w+\)\?\1:\[[\w$]+\(\),\.\.\.\1\]\)\.filter\((\w+)=>!', r'\1.filter(\2=>\2.id!=="kilo"&&!')
        replace("disabled provider fallback", r'return (\w+)\[(\w+)\]\?\1:\{\[\2\]:\w+\(\),\.\.\.\1\}',
                r'const { [\2]:hidden, ...rest }=\1;return rest')
        # Keep removal indices aligned with the original disabled_providers array.
        replace("disabled provider chip", r'(get each\(\)\{return \w+\(\)\},children:\((\w+),\w+\)=>)'
                r'(?=\(\(\)=>\{var \w+=\w+\(\),\w+=\w+\.firstChild,\w+=\w+\.firstChild;return [^;]{1,200}"settings\.providers\.disabled")',
                r'\1\2==="kilo"?null:')

    # No catalog request or login state. An explicit old selection needs a new choice, not a silent redirect.
    if '"requestKiloEmbeddingModels"' in text:
        found["embedding catalog requests"] += 1
        replace("embedding catalog request", r'return \w+\.postMessage\(\{type:"requestKiloEmbeddingModels"\}\),', 'return ')
    if '"settings.indexing.provider.description")' in text:
        found["indexing settings"] += 1
        replace("hosted embedding option", re.escape('{value:"kilo",label:"Kilo"},'), '')
        replace("embedding default", r'!!\w+\.profileData\(\)\|\|\w+\.authStates\(\)\[\w+\]!==void 0,(\w+)=\(\)=>(\w+)\(\)\.provider\?\?\(\w+\(\)\?"kilo":void 0\)',
                r'false,\1=()=>\2().provider==="kilo"?undefined:\2().provider??"ollama"')
        replace("embedding setup", r'\b\w+\.t\("settings\.indexing\.provider\.description"\)',
                '"The selected provider receives code for semantic search. For local indexing, start Ollama and run ollama pull nomic-embed-text."')

    # Keep the normal reconnect flow for independent providers. Only account errors use this route.
    if bundle not in ("webview.js", "agent-manager.js"):
        return text
    for version in (1, 2):
        key = f'"kilo.prompt-history.v{version}"'
        replace("prompt history", re.escape(key), f'{key}+(globalThis.flatcodeProfile||"")')
    # The session-only picker does not touch the global default, other sessions or recents.
    lifecycle = re.findall(r'\.type==="selectKiloModel"&&[\w$]+\([\w$]+\.modelID,[\w$]+\.agent\)\}\);([\w$]+)\([\w$]+\),([\w$]+)\(\(\)=>', text)
    if len(lifecycle) != 1 or text.count('setSessionModel:') != 1:
        sys.exit(f"STOP: {bundle}: the session picker or its lifecycle moved")
    cleanup, effect = lifecycle[0]
    replace("session timer picker", r'(userClearedSession:[\w$]+\};)(return [\w$]+\([\w$]+\.Provider,\{value:([\w$]+),get children\(\))',
            rf'\1globalThis.flatcodeSessionTimer?.(\3,{effect},{cleanup});\2')
    found["chat account errors"] += 1
    replace("account error", r'\b\w+\.providers\(\)\.kilo\?\.name\?\?"Kilo Gateway"', '"Your provider"')
    # The three account cards share the same VS Code messenger in ErrorDisplay.
    messenger = re.search(r'(?<![\w$])([\w$]+)\.postMessage\(\{type:"openProfilePanel",login:!0\}\),get children\(\)\{return \w+\("common\.signIn"\)\}', text)
    if not messenger:
        sys.exit(f"STOP: {bundle}: missing account error messenger")
    settings = messenger[1] + '.postMessage({type:"openSettingsPanel",tab:"providers"}),get children(){return "Settings"}'
    replace("account reconnect", re.escape(messenger[0]), settings)
    if bundle == "agent-manager.js":
        replace("worktree cloud action", r'onContinueInCloud:\(\)=>\w+\(\{type:"agentManager\.continueInCloud",projectId:\w+\.project\.id,worktreeId:\w+\.id\}\),', '')
        replace("agent profile navigation", r'\.postMessage\(\{type:"openProfilePanel"(?:,login:!0)?\}\)',
                '.postMessage({type:"openSettingsPanel",tab:"providers"})', 2)
    for key in ("paidModel", "promotionLimit"):
        replace(f"{key} prompt", rf'\b\w+\("error\.{key}\.title"\)', '"Model unavailable"')
        replace(f"{key} explanation", rf'\b\w+\("error\.{key}\.description"\)', '"Select a model from a connected provider."')
        replace(f"{key} action", rf'\b\w+\.onLogin\?\.\(\),get children\(\)\{{return \w+\("error\.{key}\.action"\)\}}', settings)
    replace("speech input prompt", r'\b\w+\.t\("speechToText\.error\.loginRequired"\)', '"Configure a speech endpoint in Settings > Models."')
    replace("speech sign-in", r'\{label:\w+\.t\("common\.signIn"\),onClick:\w+\.goToLogin\},', '')
    return text


def script(text: str) -> str:
    # panel/display.js uses the Display tab without changing Kilo's bundle. A moved tab must stop the build.
    found["display settings"] += text.count('titleKey:"settings.display.title"')
    text = edit("model timer search", re.escape('id:"models",titleKey:"settings.models.title",keywords:["model","llm","default","speech"]'),
                'id:"models",titleKey:"settings.models.title",keywords:["model","llm","default","speech","session","timer","schedule"]', text)
    text = prompt_fast_path(text)
    # Show is serialized by KiloProviderMemory. Use its existing execute() inside that queue, not toggle()
    # (which would wait on itself). Do not enable a different workspace after a switch during the prompt.
    text = edit(
        "project memory",
        r'(?P<start>type:"memoryLoaded",sessionID,status:(?P<status>\w+)\};this.cache\((?P<dir>\w+),msg\),this.input.post\(msg\);'
        r'let items=stored\(\w+.items\);)if\((?P<mode>\w+)==="show"&&items.length===0\)\{(?P<window>vscode\d*\.window)\.showInformationMessage\('
        r'''"This project doesn't have any memory yet\. It will start showing after you use Kilo\."\);return\}''',
        r'''\g<start>if(\g<mode>==="show"&&!\g<status>.state.enabled){
          const choice=await \g<window>.showInformationMessage(`Project memory is off for ${\g<dir>}. Turn it on to save local project notes and include them in future model requests.`,"Enable project memory");
          if(choice!=="Enable project memory")return;
          if(this.input.dir(sessionID??this.input.session()?.id)!==\g<dir>){\g<window>.showWarningMessage("Project changed. Open project memory again.");return}
          const ok=await this.execute({operation:"enable",sessionID});
          if(ok)\g<window>.showInformationMessage("Project memory enabled. Use /memory remember followed by a project fact.");
          else \g<window>.showErrorMessage("Could not enable project memory. Check /memory status.");return}
          if(\g<mode>==="show"&&items.length===0){\g<window>.showInformationMessage("Project memory is on. Save your first note with /memory remember followed by a project fact.");return}''',
        text,
    )
    text = edit(
        "welcome message",
        re.escape("Kilo Code is an AI coding assistant. Ask it to build features, fix bugs, or explain your codebase."),
        "Connect to FlatClaw for your company's models and tools, or choose your own provider.",
        text,
    )
    text = edit("own extension id", r"getExtension\((['\"])kilocode\.kilo-code(?:-v2)?\1\)", f'getExtension("{US["publisher"]}.{ID}")', text)
    text = edit("engine settings", r"\(\) ?=> ?browserBroker\.env\(\)", f"()=>{ENGINE}.env(browserBroker.env())", text)
    text = edit("Kilo's services", r"(?:https|wss)://(?:(?:api|ai-gateway)\.kilo\.ai|[\w-]+\.kiloapps\.io|ingest\.kilosessions\.ai)", NOWHERE, text)
    text = edit("links", r"https://(?:(?:blog\.|app\.)?kilo\.ai/(?!config\.json)|(?:www\.)?reddit\.com/r/kilocode|github\.com/Kilo-Org/)[\w./#?=&%-]*", SITE, text)
    text = edit("/remote", r"\{name:\"remote\",[^{}]*action:\(\)=>\{[\w$]+\.postMessage\(\{type:\"toggleRemote\"\}\)\}\},", "", text)
    text = edit("marketplace", r"case\"openMarketplacePanel\":[^;]+;break;", f'case"openMarketplacePanel":{ENGINE}.noMarketplace();break;', text)
    text = edit("name in code", r"\bKilo Code\b(?: \(v2\))?", NAME, texts(ids(text)))
    text = edit("titles", r"(?<=[\"'`])Kilo(?= [A-Z][a-z]+[\"'`])", NAME, text)
    return edit("log prefix", r"\[Kilo New\]", f"[{NAME}]", text)


# 4. package.json.
def manifest(raw: bytes) -> bytes:
    p = json.loads(raw)
    if p["main"] != "./dist/extension.js":
        sys.exit("STOP: Kilo's entry file has moved")
    for key in ("scripts", "devDependencies", "dependencies", "keywords", "galleryBanner"):
        p.pop(key, None)
    p = json.loads(ids(re.sub(WORD, NAME, json.dumps(p, ensure_ascii=False))))
    major, minor, patch = p["version"].split(".")
    p.update(
        name=ID, publisher=US["publisher"], displayName=NAME, description=US["description"], main="./flatcode/extension.js",
        version=f"{major}.{minor}.{int(patch) * 100 + UPSTREAM['layer']}", icon="assets/icons/flatcode.png",
        author={"name": "FlatClaw"}, homepage=SITE, bugs={"url": "https://github.com/skytruax/FlatClaw/issues"},
        repository={"type": "git", "url": f"{SOURCE}.git"}, license="MIT AND Apache-2.0",
        keywords=US["keywords"], categories=US["categories"], preview=US["preview"],
    )
    c = p["contributes"]
    c.pop("icons", None)  # a font that holds nothing but Kilo's logo
    gone = re.compile(r"\.(profile|marketplace)ButtonClicked$")
    for place, entries in c["menus"].items():
        found["menu entries"] += sum(bool(gone.search(e.get("command", ""))) for e in entries)
        c["menus"][place] = [e for e in entries if not gone.search(e.get("command", ""))]
    c["commands"] = [x for x in c["commands"] if not gone.search(x["command"])]
    own = [("connect", "Connect to FlatClaw"), ("disconnect", "Disconnect from FlatClaw"), ("refresh", "Read the rules from FlatClaw again"), ("menu", "FlatClaw")]
    own += [("workspace", "Switch FlatClaw Workspace"), ("files", "Browse FlatClaw Files")]
    own += [("reasoning", "Set FlatClaw Reasoning")]
    c["commands"] += [{"command": f"{ID}.server.{k}", "category": NAME, "title": t} for k, t in own]
    c["menus"]["commandPalette"].append({"command": f"{ID}.server.menu", "when": "false"})
    c["menus"]["commandPalette"].append({"command": f"{ID}.server.reasoning", "when": f"{ID}.server.hasReasoning"})
    (bar,), (view,) = c["viewsContainers"]["activitybar"], c["views"][f"{ID}-ActivityBar"]
    bar.update(title=NAME, icon="assets/icons/kilo-light.svg", darkIcon="assets/icons/kilo-dark.svg")
    view["when"] = f"{ID}.server.state != 'connect'"
    c["views"][f"{ID}-ActivityBar"].insert(0, {"type": "webview", "id": f"{ID}.server.connect", "name": "Connect", "when": f"{ID}.server.state == 'connect'"})
    groups = c["configuration"] if isinstance(c["configuration"], list) else [c["configuration"]]
    settings = {k: v for g in groups for k, v in g["properties"].items()}
    settings[f"{ID}.claudeCodeCompat"]["default"] = True  # read CLAUDE.md and skills that a project already has
    names = [x["command"] for x in c["commands"]]
    if len(names) != len(set(names)):
        sys.exit(f"STOP: two commands now have the same name: {sorted(n for n in names if names.count(n) > 1)}")
    return json.dumps(p, indent=2, ensure_ascii=False).encode()


# 5. The Marketplace's manifest. Same identity, and no link that leads to Kilo.
def gallery(text: str, pkg: dict) -> str:
    def put(pattern: str, value: str) -> None:
        nonlocal text
        text, n = re.subn(pattern, lambda m: m[1] + value + m[2], text)
        if not n:
            sys.exit(f"STOP: nothing matches {pattern} in extension.vsixmanifest")
    put(r'(<Identity [^>]*\bId=")[^"]*(")', ID)
    put(r'(<Identity [^>]*\bPublisher=")[^"]*(")', US["publisher"])
    put(r'(<Identity [^>]*\bVersion=")[^"]*(")', pkg["version"])
    put(r"(<DisplayName>)[^<]*(</DisplayName>)", NAME)
    put(r"(<Description [^>]*>)[^<]*(</Description>)", US["description"])
    put(r"(<Tags>)[^<]*(</Tags>)", ",".join(pkg["keywords"]))
    put(r"(<Categories>)[^<]*(</Categories>)", ",".join(pkg["categories"]))
    put(r"(<GalleryFlags>)[^<]*(</GalleryFlags>)", "Public Preview" if US["preview"] else "Public")
    if US["preRelease"]:
        put(r"(<Properties>)()", '\n\t\t\t\t<Property Id="Microsoft.VisualStudio.Code.PreRelease" Value="true" />')
    for link in ("Source", "Getstarted", "GitHub"):
        put(rf'(Services\.Links\.{link}" Value=")[^"]*(")', f"{SOURCE}.git")
    put(r'(Services\.Links\.Support" Value=")[^"]*(")', pkg["bugs"]["url"])
    put(r'(Services\.Links\.Learn" Value=")[^"]*(")', SITE)
    put(r"(<Icon>)[^<]*(</Icon>)", "extension/assets/icons/flatcode.png")
    put(r'(Icons\.Default" Path=")[^"]*(")', "extension/assets/icons/flatcode.png")
    return re.sub(r"\s*<Asset [^>]*Content\.Changelog\"[^>]*/>", "", text)


# 6. Files. ffmpeg may not be passed on (PUBLISHING.md section 3), the rest of the list is Kilo's marks, tests and notes.
DROP = re.compile(r"^extension/(bin/ffmpeg(\.exe)?|assets/icons/(?!kilo-(light|dark)\.svg).*|changelog\.md|readme\.md|docs/|tests/|\.storybook/|knip\.json|bunfig\.toml)")
OWN = {
    "extension/assets/icons/flatcode.png": HERE / "icons/flatcode.png",
    "extension/readme.md": HERE / "MARKETPLACE.md",
    "extension/NOTICE.md": HERE / "NOTICE.md",
    "extension/licenses/bun.md": HERE / "licenses/bun.md",
    **{f"extension/flatcode/{f.name}": f for f in sorted((ROOT / "panel").glob("*")) if f.suffix in (".js", ".html")},
}
LICENSES = """FlatCode is built from Kilo Code and opencode, which are under the MIT License (part 1). Its own files, in the
folder "flatcode" of this package, are part of FlatClaw and under the Apache License 2.0 (part 2). Other software in
this package is listed in NOTICE.md and THIRD_PARTY_NOTICES.txt.


Part 1. Kilo Code and opencode

{kilo}

Part 2. FlatCode's own files

{ours}"""
MUST = ("welcome message", "display settings", "prompt fast path", "prompt sizing", "reasoning size", "texts", "ids", "ids of views", "own extension id", "engine settings", "Kilo's services", "links", "/remote", "marketplace", "name in code", "titles", "menu entries", "style sheets", "license")


def main() -> None:
    if len(sys.argv) not in (2, 3):
        sys.exit(__doc__)
    kilo = zipfile.ZipFile(sys.argv[1])
    out = zipfile.ZipFile(sys.argv[2], "w", zipfile.ZIP_DEFLATED) if len(sys.argv) == 3 else None
    css = (HERE / "hide.css").read_bytes()
    hooks = set(re.findall(r"(?m)^(?:[.#]|\[[\w-]+=\")([\w-]+)", css.decode()))
    left, pkg = set(), manifest(kilo.read("extension/package.json"))
    for item in kilo.infolist():
        name = item.filename
        if DROP.match(name):
            found["files left out"] += 1
            continue
        if name == "extension/package.json":
            data = pkg
        elif name == "extension.vsixmanifest":
            data = gallery(kilo.read(item).decode(), json.loads(pkg)).encode()
        elif name == "extension/LICENSE.txt":
            found["license"] += 1
            data = LICENSES.format(kilo=kilo.read(item).decode("utf8").strip(), ours=(ROOT / "LICENSE").read_text(encoding="utf8").strip("\n")).encode("utf8")
        elif name in ("extension/assets/icons/kilo-light.svg", "extension/assets/icons/kilo-dark.svg"):
            data = (HERE / "icons" / Path(name).name).read_bytes()
        elif re.match(r"extension/dist/(?!node_modules/|.*worker).*\.js$", name):
            text = script(account_free(Path(name).name, kilo.read(item).decode("utf8")))
            hooks -= {h for h in hooks if h in text}
            left |= set(re.findall(r"kilo-code\.new|(?:api|ai-gateway)\.kilo\.ai|kiloapps\.io|kilosessions\.ai", text))
            data = text.encode("utf8")
        elif re.match(r"extension/dist/[^/]+\.css$", name):
            found["style sheets"] += 1
            # panel/display-page.js overrides this only when a taller size is chosen; the default stays exactly Kilo's.
            found["reasoning size"] += kilo.read(item).count(b"html[data-theme=kilo-vscode] [data-component=reasoning-part][data-auto-collapse]:not([data-manual]) [data-slot=reasoning-content]{max-height:120px")
            data = kilo.read(item) + b"\n" + css
        elif out:
            data = kilo.read(item)
        else:
            continue
        if out:
            out.writestr(item, data)
    # The license texts of the libraries inside, collected by the build from source and put beside its packages.
    third = Path(sys.argv[1]).resolve().parent / "THIRD_PARTY_NOTICES.txt"
    for name, source in {**OWN, **({"extension/THIRD_PARTY_NOTICES.txt": third} if third.exists() else {})}.items():
        if out:
            out.write(source, name)
    if out:
        out.close()
    missing = [k for k in MUST if not found[k]]
    for label, count in {"account host": 1, "profile button": 1, "model settings": 2, "provider settings": 3, "sharing settings": 3,
                         "indexing settings": 3, "embedding catalog requests": 5, "chat account errors": 2, "model timer search": 3}.items():
        if found[label] != count:
            missing.append(f"{label} (expected {count}, found {found[label]})")
    if found["project memory"] != 1:
        missing.append("exactly one project memory prompt")
    missing += [f"{h} (hide.css)" for h in sorted(hooks)] + [f"still there: {x}" for x in sorted(left)]
    print(json.dumps({"package": json.loads(pkg)["version"], "from": UPSTREAM["version"], **found}))
    if missing:
        sys.exit("STOP: the layer no longer fits. Not found: " + "; ".join(missing))


main()
