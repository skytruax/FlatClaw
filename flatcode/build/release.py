#!/usr/bin/env python3
"""Gets the packages ready for a release of FlatClaw, and tells the website about them.

    python3 -I build/release.py v0.4.7 "December 16, 2026" [package-directory]

Copies .work/out/flatcode-<platform>.vsix to .work/release-<version>/flatcode-<version>-<platform>.vsix, writes their
checksums beside them, and writes web/data/flatcode.json, from which the website makes its download links. A package
that build/check-package.py refuses is left out. The files still have to be attached to the release on GitHub.
"""
import hashlib, json, shutil, subprocess, sys, zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PLATFORMS = {  # platform: the system, the text on the button, is it the usual one
    "win32-x64": ("windows", "Intel or AMD (x64)", True), "win32-arm64": ("windows", "ARM (arm64)", False),
    "darwin-arm64": ("macos", "Apple chip (M1 or newer)", True), "darwin-x64": ("macos", "Intel chip", False),
    "linux-x64": ("linux", "Intel or AMD (x64)", True), "linux-arm64": ("linux", "ARM (arm64)", False),
}  # The packages for Alpine Linux are built too. Nobody has tried one yet, so they are not offered
if len(sys.argv) not in (3, 4):
    sys.exit(__doc__)
release, released = sys.argv[1:3]
source = Path(sys.argv[3]) if len(sys.argv) == 4 else ROOT / ".work/out"
pin = json.loads((ROOT / "upstream.json").read_text())
expected = f"{pin['version'].rsplit('.', 1)[0]}.{pin['layer']}"
for platform in PLATFORMS:
    package = source / f"flatcode-{platform}.vsix"
    if package.exists():
        with zipfile.ZipFile(package) as archive:
            actual = json.loads(archive.read("extension/package.json"))["version"]
        if actual != expected:
            sys.exit(f"{package.name}: expected {expected}, got {actual}; select a clean package directory")
files, version, vscode = [], None, None
for platform, (system, label, main) in PLATFORMS.items():
    package = source / f"flatcode-{platform}.vsix"
    if not package.exists():
        print(f"       left out: {platform} (not built)")
        continue
    checked = subprocess.run([sys.executable, "-I", str(ROOT / "build/check-package.py"), str(package)], capture_output=True, text=True)
    print(checked.stdout.strip() or checked.stderr.strip())
    if checked.returncode:
        print(f"       left out: {platform}")
        continue
    manifest = json.loads(zipfile.ZipFile(package).read("extension/package.json"))
    version, vscode = manifest["version"], manifest["engines"]["vscode"].lstrip("^>=")
    out = ROOT / f".work/release-{version}"
    if not files:
        shutil.rmtree(out, ignore_errors=True)
        out.mkdir(parents=True)
    name = f"flatcode-{version}-{platform}.vsix"
    shutil.copy2(package, out / name)
    files.append({"system": system, "label": label, "main": main, "file": name, "bytes": package.stat().st_size, "sha256": hashlib.sha256(package.read_bytes()).hexdigest()})
if not files:
    sys.exit("no package is ready")
(out / "SHA256SUMS").write_text("".join(f"{f['sha256']}  {f['file']}\n" for f in files))
site = ROOT.parent / "web/data/flatcode.json"
site.write_text(json.dumps({"version": version, "released": released, "release": release, "vscode": vscode, "files": files}, indent=2) + "\n")
print(f"\n{len(files)} packages of {version} in {out.relative_to(ROOT)}, and {site.relative_to(ROOT.parent)} names them")
