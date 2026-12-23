#!/usr/bin/env bash
# Repackage this checkout's panel and layer without touching the release packages.
set -euo pipefail
root="$(cd "$(dirname "$0")" && pwd)"
target="$(node -p 'process.platform + "-" + process.arch')"
if [[ -f /etc/alpine-release ]]; then target="alpine-${target#linux-}"; fi
source="$root/.work/source/kilo-vscode-$target.vsix"
local_build="$root/.work/local/kilo-vscode-$target.vsix"
if [[ "$local_build" -nt "$source" ]]; then source="$local_build"; fi

if ! command -v code >/dev/null; then
  echo 'VS Code CLI not found. Add code to PATH first.' >&2
  exit 1
fi
if [[ ! -f "$source" || "$root/build/source.py" -nt "$source" || "$root/panel/memory-files.js" -nt "$source" || "$root/upstream.json" -nt "$source" ]]; then
  "$root/build/from-source.sh" local
  source="$local_build"
fi
python3 -I "$root/build/check-package.py" --indexing-only "$source"

tmp="$(mktemp -d "$root/.work/update.XXXXXXXX")"
trap 'rm -rf -- "$tmp"' EXIT
vsix="$tmp/flatcode-$target.vsix"
python3 -I "$root/layer/apply.py" "$source" "$vsix"
python3 -I "$root/build/check-package.py" "$vsix"
code --install-extension "$vsix" --force "$@"
echo 'Run Developer: Reload Window in VS Code to load the update.'
