#!/usr/bin/env bash
# from-source.sh [platform ...]: builds FlatCode from Kilo's source at the commit that upstream.json names, in a container.
#
#   ./build/from-source.sh                 all eight platforms
#   ./build/from-source.sh linux-x64       only this one, a few minutes
#   ./build/from-source.sh local           just the host engine for update.sh, leaving release artifacts alone
#   ./build/from-source.sh published       the ones upstream.json lists under "publish"
#   ./build/from-source.sh layer           reuse .work/source/ after panel or layer changes, not engine changes
#
# Kilo's own build scripts make .work/source/kilo-vscode-<platform>.vsix, and the layer makes .work/out/flatcode-<platform>.vsix
# from it. Needs Docker. All platforms need 25 GB of free disk and 8 GB of memory, one needs 10 GB.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
pin() { python3 -I -c 'import json,sys; u=json.load(open(sys.argv[1])); v=u[sys.argv[2]]; print(v if isinstance(v, str) else " ".join(v))' "$HERE/upstream.json" "$1"; }
mkdir -p "$HERE/.work/source" "$HERE/.work/out"
layer() {
  local packages=("$HERE"/.work/source/kilo-vscode-*.vsix)
  [ -f "${packages[0]}" ] || { echo 'No cached engines. Run ./build/from-source.sh first.' >&2; exit 1; }
  python3 -I "$HERE/build/check-package.py" --indexing-only "${packages[@]}"
  export HERE; rm -f "$HERE"/.work/out/flatcode-*.vsix
  printf '%s\n' "${packages[@]##*/}" | sed 's/^kilo-vscode-//; s/\.vsix$//' | sort | xargs -P 4 -I{} bash -euo pipefail -c '
    python3 -I "$HERE/layer/apply.py" "$HERE/.work/source/kilo-vscode-{}.vsix" "$HERE/.work/out/flatcode-{}.vsix" >"$HERE/.work/out/{}.log" 2>&1 || { tail -3 "$HERE/.work/out/{}.log"; exit 1; }
    rm "$HERE/.work/out/{}.log"; echo "made .work/out/flatcode-{}.vsix"'
  cd "$HERE/.work/out" && sha256sum flatcode-*.vsix > SHA256SUMS
}
if [ "${1:-}" = layer ]; then layer; exit; fi
ONLY="$*"; [ "$ONLY" != published ] || ONLY="$(pin publish)"
OUT="$HERE/.work/source"
if [ "$ONLY" = local ]; then
  ONLY="$(node -p 'process.platform + "-" + process.arch')"
  [ ! -f /etc/alpine-release ] || ONLY="alpine-${ONLY#linux-}"
  OUT="$HERE/.work/local"
  mkdir -p "$OUT"
else
  rm -rf "$OUT"/*
fi
docker build -q -t flatcode-build "$HERE/build" >/dev/null
docker run --rm --user "$(id -u):$(id -g)" -v "$OUT":/out -v "$HERE":/flatcode:ro -e REPO="$(pin repository)" -e TAG="$(pin tag)" -e COMMIT="$(pin commit)" -e KILO_VERSION="$(pin version)" -e ONLY="$ONLY" flatcode-build bash -euo pipefail -c '
  step() { local log="/out/$1.log" t=$SECONDS; shift; "$@" >"$log" 2>&1 || { echo "failed, the end of $log:"; tail -40 "$log"; exit 1; }; echo "$(basename "$log" .log): $((SECONDS - t)) s"; }
  mkdir -p "$HOME" && cd "$HOME"
  git -c advice.detachedHead=false clone -q --depth 1 --branch "$TAG" "https://github.com/$REPO" k && cd k
  [ "$(git rev-parse HEAD)" = "$COMMIT" ] || { echo "$TAG is now $(git rev-parse HEAD), not the pinned $COMMIT"; exit 1; }
  step 1-install bun install --frozen-lockfile
  python3 -I /flatcode/build/source.py .
  step 2-notices node /flatcode/build/notices.mjs . /out/THIRD_PARTY_NOTICES.txt
  single=; [ "$ONLY" != "$(node -p "process.platform + \"-\" + process.arch")" ] || single=--single
  if [ "$ONLY" ]; then
    # Kilo'"'"'s script packs every platform it knows. Here it gets the list we want.
    sed -i "s/^const targets = \[/const every = [/; s/^const binDir = /const targets = every.filter((t) => process.env.ONLY!.split(\" \").includes(t.target))\nconst binDir = /" packages/kilo-vscode/script/build.ts
    grep -q "^const targets = every" packages/kilo-vscode/script/build.ts && grep -q "^const every = " packages/kilo-vscode/script/build.ts || { echo "STOP: the list of platforms in Kilo'"'"'s build script has moved"; exit 1; }
  fi
  cd packages/opencode   && step 3-engines  env KILO_RELEASE=1 bun script/build.ts $single
  cd ../kilo-vscode      && step 4-packages bun script/build.ts
  cp out/kilo-vscode-*.vsix /out/'
if [ "${1:-}" != local ]; then layer; fi
