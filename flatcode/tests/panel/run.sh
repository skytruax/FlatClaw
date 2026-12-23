#!/usr/bin/env bash
# run.sh <flatcode.vsix> [other.vsix ...]: the panel test. Installs the packages in a real VS Code, connects to the
# stand-in server and works with it. The container has no internet, and every name it asks for is written down.
# The files of panel/ are taken from the working copy, so a change there needs no new package.
# OFFLINE=1 uses only the cached image and dependencies. PACKAGED=1 tests the VSIX without the panel overlay.
# With a real model: NET=<docker network> UPSTREAM=... UPSTREAM_KEY=... MODELS=... run.sh <flatcode.vsix>
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(cd "$HERE/../.." && pwd)"; SHOTS="$ROOT/.work/shots/${SCENARIO:-connect}"; NAME=flatcode-panel-test-run-${SCENARIO:-connect}
[ $# -ge 1 ] || { sed -n 2,4p "$0"; exit 2; }
[[ "${SCENARIO:-connect}" =~ ^[a-z]+$ ]] || exit 2
mkdir -p "$SHOTS" && echo "nameserver 127.0.0.1" > "$SHOTS/resolv.conf"
if [ "${OFFLINE:-}" = 1 ] || [ "${SCENARIO:-}" = marketplace ] || [ "${SCENARIO:-}" = claude ]; then
  [ "${NET:-none}" = none ] && [ -z "${UPSTREAM:-}${UPSTREAM_KEY:-}" ] || { echo "Offline panel tests require an isolated network and scripted model." >&2; exit 2; }
  docker image inspect flatcode-panel-test >/dev/null
  export npm_config_offline=true
else
  docker build -q -t flatcode-panel-test "$HERE" >/dev/null
fi
mounts=(); inside=(); for p in "$@"; do mounts+=(-v "$(realpath "$p")":"/packages/$(basename "$p")":ro); inside+=("/packages/$(basename "$p")"); done
if [ "${SCENARIO:-}" = claude ]; then
  mounts+=(-v "$ROOT/local-packages/claude-code:/claude-code:ro" -e SCENARIO=claude)
  NEW=1
fi
# start.sh opens two folders in one window for this one.
if [ "${SCENARIO:-}" = folders ]; then mounts+=(-e SCENARIO=folders); fi
if [ "${SCENARIO:-}" = marketplace ]; then
  mounts+=(--mount "type=bind,src=$ROOT/../mcp/public/business,dst=/mcp/public/business,readonly"
           --mount "type=bind,src=$ROOT/../mcp/public/problems.mjs,dst=/mcp/public/problems.mjs,readonly"
           --mount "type=bind,src=$ROOT/../mcp/public/upstream/catalog.json,dst=/mcp/public/upstream/catalog.json,readonly" -e SCENARIO=marketplace)
fi
if [ "${SCENARIO:-}" = indexing ]; then
  # Preload the same native dependency the engine normally fetches at first use. The editor stays offline.
  db="@lancedb/lancedb/dist/index.js"
  if [ ! -f "$ROOT/.work/indexing/node_modules/$db" ]; then
    npm install --prefix "$ROOT/.work/indexing" --no-audit --no-fund --no-save --ignore-scripts @lancedb/lancedb@0.26.2
  fi
  mounts+=(-v "$ROOT/.work/indexing/node_modules:/indexing/node_modules:ro" -e "KILO_LANCEDB_PATH=/indexing/node_modules/$db")
fi
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" --network "${NET:-none}" --shm-size 1g -v "$SHOTS/resolv.conf":/etc/resolv.conf:ro -v "$HERE":/tests:ro -v "$ROOT/prototypes":/prototypes:ro -v "${PANEL:-$ROOT/panel}":/panel:ro \
  "${mounts[@]}" -e UPSTREAM="${UPSTREAM:-}" -e UPSTREAM_KEY="${UPSTREAM_KEY:-}" -e MODELS="${MODELS:-scripted}" -e SMALL="${SMALL:-}" flatcode-panel-test sleep infinity >/dev/null
# The CI runner and the image's node user can have different UIDs.
collect_shots() {
  local status=$?
  docker cp "$NAME:/shots/." "$SHOTS" || status=1
  if [ -z "${KEEP:-}" ]; then docker rm -f "$NAME" >/dev/null || status=1; fi
  exit "$status"
}
trap collect_shots EXIT
docker exec -d -u root "$NAME" node /tests/dns-log.mjs /tmp/names.log
docker exec -d "$NAME" bash -c 'node /prototypes/control-stub.mjs 4200 > /tmp/stub.log 2>&1'
case "${SCENARIO:-connect}" in own|inventory) NEW=1 ;; esac
docker exec -e NEW="${NEW:-}" -e PACKAGED="${PACKAGED:-}" "$NAME" /tests/start.sh "${inside[@]}"
docker exec -e NEW="${NEW:-}" "$NAME" node "/tests/${SCENARIO:-connect}.mjs"
