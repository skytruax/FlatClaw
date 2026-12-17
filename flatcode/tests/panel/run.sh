#!/usr/bin/env bash
# run.sh <flatcode.vsix> [other.vsix ...]: the panel test. Installs the packages in a real VS Code, connects to the
# stand-in server and works with it. The container has no internet, and every name it asks for is written down.
# The files of panel/ are taken from the working copy, so a change there needs no new package.
# With a real model: NET=<docker network> UPSTREAM=... UPSTREAM_KEY=... MODELS=... run.sh <flatcode.vsix>
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(cd "$HERE/../.." && pwd)"; SHOTS="$ROOT/.work/shots"; NAME=flatcode-panel-test-run
[ $# -ge 1 ] || { sed -n 2,4p "$0"; exit 2; }
rm -rf "$SHOTS" && mkdir -p "$SHOTS" && echo "nameserver 127.0.0.1" > "$ROOT/.work/resolv.conf"
docker build -q -t flatcode-panel-test "$HERE" >/dev/null
mounts=(); inside=(); for p in "$@"; do mounts+=(-v "$(realpath "$p")":"/packages/$(basename "$p")":ro); inside+=("/packages/$(basename "$p")"); done
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" --network "${NET:-none}" --shm-size 1g -v "$ROOT/.work/resolv.conf":/etc/resolv.conf:ro -v "$HERE":/tests:ro -v "$ROOT/prototypes":/prototypes:ro -v "$SHOTS":/shots -v "${PANEL:-$ROOT/panel}":/panel:ro \
  "${mounts[@]}" -e UPSTREAM="${UPSTREAM:-}" -e UPSTREAM_KEY="${UPSTREAM_KEY:-}" -e MODELS="${MODELS:-scripted}" -e SMALL="${SMALL:-}" flatcode-panel-test sleep infinity >/dev/null
[ "${KEEP:-}" ] || trap 'docker rm -f "$NAME" >/dev/null' EXIT
docker exec -d -u root "$NAME" node /tests/dns-log.mjs /tmp/names.log
docker exec -d "$NAME" bash -c 'node /prototypes/control-stub.mjs 4200 > /tmp/stub.log 2>&1'
[ "${SCENARIO:-connect}" != own ] || NEW=1
docker exec -e NEW="${NEW:-}" "$NAME" /tests/start.sh "${inside[@]}"
docker exec "$NAME" node "/tests/${SCENARIO:-connect}.mjs"
