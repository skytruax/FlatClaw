#!/usr/bin/env bash
# from-release.sh <platform> ...: the quick way to a FlatCode package, for development and for trying things out.
# Takes the package that Kilo published, checks it against the checksum in upstream.json, and puts the layer on it.
# What we publish is built from source instead (from-source.sh). Needs the GitHub CLI and Python 3.
set -euo pipefail
cd "$(dirname "$0")/.."; mkdir -p .work/release .work/out
[ $# -ge 1 ] || { echo "which platform? one of: $(python3 -I -c 'import json; print(*json.load(open("upstream.json"))["packages"])')"; exit 2; }
for t in "$@"; do
  read -r REPO TAG SUM < <(python3 -I -c 'import json,sys; u=json.load(open("upstream.json")); print(u["repository"], u["tag"], u["packages"][sys.argv[1]])' "$t")
  f=".work/release/$TAG-$t.vsix"
  [ -f "$f" ] || gh release download "$TAG" -R "$REPO" -p "kilo-vscode-$t.vsix" -O "$f"
  echo "$SUM  $f" | sha256sum --check --status || { echo "$f is not the package that upstream.json names"; exit 1; }
  python3 -I layer/apply.py "$f" ".work/out/flatcode-$t.vsix"
done
