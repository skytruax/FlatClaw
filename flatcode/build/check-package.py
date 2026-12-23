#!/usr/bin/env python3
"""Checks a FlatCode package before it is given to anyone. PUBLISHING.md, section 3, says why each point is there.

    python3 -I build/check-package.py <flatcode.vsix> ...
    python3 -I build/check-package.py --links <flatcode.vsix>      also opens every address in the manifest and the README
    python3 -I build/check-package.py --indexing-only <kilo.vsix> ...   check cached engines before applying the layer
"""
import hashlib, json, re, struct, sys, urllib.request, zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
US = json.loads((ROOT / "layer/identity.json").read_text(encoding="utf8"))
UP = json.loads((ROOT / "upstream.json").read_text(encoding="utf8"))
MACHINE = {"linux-x64": ("ELF", 0x3E), "linux-arm64": ("ELF", 0xB7), "alpine-x64": ("ELF", 0x3E), "alpine-arm64": ("ELF", 0xB7),
           "darwin-x64": ("Mach-O", 0x01000007), "darwin-arm64": ("Mach-O", 0x0100000C), "win32-x64": ("PE", 0x8664), "win32-arm64": ("PE", 0xAA64)}
SECRET = re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----|\bsk-[A-Za-z0-9_-]{24,}|\bgh[pousr]_[A-Za-z0-9]{30,}|\bAKIA[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{35}\b|\bflatcode_[a-z0-9]{6,}_[A-Za-z0-9_-]{16,}|\beyJ[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\.")
SERVER = re.compile(r"\b[\w-]+\.code\.run\b|\bapp\.flatclaw\.org\b|\b(?:10|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d+\.\d+(?:\.\d+)?\b")


def machine(b: bytes) -> tuple:
    if b[:4] == b"\x7fELF":
        return "ELF", struct.unpack("<H", b[18:20])[0]
    if b[:4] == b"\xcf\xfa\xed\xfe":
        return "Mach-O", struct.unpack("<I", b[4:8])[0]
    if b[:2] == b"MZ":
        at = struct.unpack("<I", b[0x3C:0x40])[0]
        return "PE", struct.unpack("<H", b[at + 4:at + 6])[0]
    return "unknown", 0


def mac_signature(b: bytes) -> str:
    """Empty when every page of the program has the hash its signature says. A Mac refuses or ends one that does not."""
    at, sig = 32, None
    for _ in range(struct.unpack("<I", b[16:20])[0]):
        cmd, size = struct.unpack("<2I", b[at:at + 8])
        if cmd == 0x1D:
            sig = struct.unpack("<I", b[at + 8:at + 12])[0]
        at += size
    if sig is None:
        return "the engine has no signature"
    for i in range(struct.unpack(">I", b[sig + 8:sig + 12])[0]):
        d = sig + struct.unpack(">I", b[sig + 16 + 8 * i:sig + 20 + 8 * i])[0]
        if struct.unpack(">I", b[d:d + 4])[0] != 0xFADE0C02:
            continue
        _, _, _, hashes, _, _, pages, limit, size, kind, _, shift = struct.unpack(">8I4B", b[d + 4:d + 40])
        new, page = {1: "sha1", 2: "sha256", 3: "sha256", 4: "sha384"}[kind], 1 << shift
        wrong = sum(b[d + hashes + k * size:d + hashes + (k + 1) * size] != hashlib.new(new, b[k * page:min((k + 1) * page, limit)]).digest()[:size] for k in range(pages))
        if limit != sig:
            return f"the signature covers {limit} of {sig} bytes, so it belongs to another file"
        if wrong:
            return f"{wrong} of {pages} pages do not match the signature"
    return ""


def local_indexing(b: bytes) -> bool:
    # Bun embeds minified JavaScript. Both engines contain Ollama and Kilo's sign-in text.
    # Look for source.py's local default and saved-provider guard together in the same block.
    for encoding in ("utf-16le", "utf-8"):
        at = b.find("Choose a new embedding provider in Settings > Indexing.".encode(encoding))
        if at >= 0:
            block = b[max(0, at - 512):at]
            if all(part.encode(encoding) in block for part in ('{provider:"ollama",...', '.provider==="kilo"')):
                return True
    return False


def check(path: str, links: bool, indexing_only: bool) -> list:
    z, bad = zipfile.ZipFile(path), []
    names = {i.filename: i for i in z.infolist()}
    text = lambda n: z.read(n).decode("utf8")
    need = lambda ok, what: None if ok else bad.append(what)
    gallery = text("extension.vsixmanifest")
    target = re.search(r'TargetPlatform="([^"]+)"', gallery)[1]
    engine = f"extension/bin/kilo{'.exe' if target.startswith('win32') else ''}"
    b = z.read(engine)
    need(local_indexing(b), f"the engine lacks FlatCode's local indexing changes. Rebuild with ./build/from-source.sh {target}")
    # The second text is in the reader that leaves an unusable note out and names it. Settings relies on that list.
    need(all(any(mark.encode(encoding) in b for encoding in ("utf-16le", "utf-8")) for mark in ("flatcode-location.json", "more files are over the limit of")),
         f"the engine lacks selectable project memory. Rebuild with ./build/from-source.sh {target}")
    if indexing_only:
        if bad:
            print(f"STOP: {Path(path).name}: {bad[0]}", file=sys.stderr)
        return bad
    p, readme = json.loads(text("extension/package.json")), text("extension/readme.md")
    major, minor, patch = UP["version"].split(".")
    # 1. Identity
    need((p["publisher"], p["name"], p["displayName"]) == (US["publisher"], US["id"], US["name"]), "name or publisher")
    need(p["version"] == f"{major}.{minor}.{int(patch) * 100 + UP['layer']}", f"version {p['version']}")
    need(all(f'{k}="{v}"' in gallery for k, v in (("Id", US["id"]), ("Publisher", US["publisher"]), ("Version", p["version"]))), "extension.vsixmanifest names someone else")
    need(("VisualStudio.Code.PreRelease" in gallery) == US["preRelease"], "the pre-release mark")
    need(len(p["keywords"]) <= 30 and len(z.read(f"extension/{p['icon']}")) > 1000, "keywords or icon")
    for what, t in (("package.json", text("extension/package.json")), ("extension.vsixmanifest", gallery)):
        left = sorted(set(re.findall(r"[^\s\"]*\bKilo\b[^\s\"]*|https?://[^\s\"<]*kilo[^\s\"<]*", t)))
        need(not left, f"{what} still names Kilo: {left[:5]}")
    # 2. What data goes where, and the credit
    need("What data goes where" in readme and "Kilo Code" in readme and "opencode" in readme, "the README lacks the part on data, or the credit")
    need("changelog" not in gallery.lower(), "Kilo's change log")
    # 3. Licenses
    lic = text("extension/LICENSE.txt")
    need("Copyright (c) 2026 Kilo Code" in lic and "Copyright (c) 2025 opencode" in lic and "Apache License" in lic, "LICENSE.txt is not complete")
    for n in ("NOTICE.md", "THIRD_PARTY_NOTICES.txt", "licenses/bun.md") + (("bin/licenses/bubblewrap/COPYING", "bin/licenses/bubblewrap/NOTICE") if "linux" in target or "alpine" in target else ()):
        need(f"extension/{n}" in names, f"{n} is missing")
    # 4. No ffmpeg, and nothing of Kilo's marks
    need(not [n for n in names if re.search(r"ffmpeg|\.lottie$|kilo-(icon-font|light\.png|dark\.png)|logo-outline", n, re.I)], "ffmpeg or one of Kilo's marks")
    # 5. No secrets and no servers, in everything that is ours
    for n in names:
        if n.startswith("extension/flatcode/") or n in ("extension/package.json", "extension.vsixmanifest", "extension/readme.md", "extension/NOTICE.md"):
            hit = SECRET.search(text(n)) or SERVER.search(text(n))
            need(not hit, f"{n} holds something that looks like a secret or a server: {hit[0][:20] if hit else ''}")
    # 6. The engine is for this platform, and can start
    need(machine(b) == MACHINE[target], f"the engine is {machine(b)}, not {MACHINE[target]}")
    need(target.startswith("win32") or (names[engine].external_attr >> 16) & 0o111, "the engine is not marked as a program")
    if target.startswith("darwin"):
        why = mac_signature(b)
        need(not why, f"a Mac will not run it: {why}")
    # 7. Addresses
    if links:
        for url in sorted(set(re.findall(r"https://[^\s\"'<>)]+", text("extension/package.json") + gallery + readme))):
            if "schemas.microsoft.com" in url:
                continue
            try:
                urllib.request.urlopen(urllib.request.Request(url.removesuffix(".git"), headers={"User-Agent": "link check"}), timeout=20).close()
            except OSError as e:
                bad.append(f"{url}: {e}")
    print(f"{'ok    ' if not bad else 'NOT OK'} {Path(path).name}: {p['publisher']}.{p['name']} {p['version']} for {target}, {Path(path).stat().st_size / 1048576:.0f} MB{', pre-release' if US['preRelease'] else ''}")
    for x in bad:
        print(f"         {x}")
    return bad


args = sys.argv[1:]
indexing_only = "--indexing-only" in args
files = [a for a in args if a not in ("--links", "--indexing-only")]
if not files or (indexing_only and "--links" in args):
    sys.exit(__doc__)
sys.exit(any([check(f, "--links" in args, indexing_only) for f in files]))
