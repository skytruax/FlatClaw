#!/usr/bin/env bash
# try.sh [--no-install]: FlatCode on this computer, beside Kilo Code, before a FlatClaw server has its FlatCode routes.
#
# It makes the package for this computer if there is none, installs it in VS Code, and runs the stand-in server with the
# models named in .work/try.env (git ignores that folder). Stop it with Ctrl+C. To remove FlatCode again:
# code --uninstall-extension flatclaw.flatcode
#
# .work/try.env, for example:
#   UPSTREAM=https://host/openai/v1          any provider with an OpenAI-compatible address
#   KEY_FILE=../.env.local                   where the provider's key is, read from this folder
#   KEY_NAME=PROVIDER_API_KEY                and under which name
#   MODELS='[{"id":"ergo","upstream":"Amazon-FMR/Ergo","name":"Amazon Ergo"}]'
#   SMALL=ergo                               the model that writes the titles
set -euo pipefail
cd "$(dirname "$0")"
case "$(uname -s)-$(uname -m)" in Linux-x86_64) T=linux-x64;; Linux-aarch64) T=linux-arm64;; Darwin-arm64) T=darwin-arm64;; Darwin-x86_64) T=darwin-x64;; *) echo "no package for $(uname -sm)"; exit 1;; esac
PACKAGE=".work/out/flatcode-$T.vsix"; mkdir -p .work/out
[ -f "$PACKAGE" ] || ./build/from-release.sh "$T"
set -a; [ ! -f .work/try.env ] || . .work/try.env; set +a
if [ "${KEY_FILE:-}" ]; then UPSTREAM_KEY="$(sed -n "s/^${KEY_NAME}=//p" "$KEY_FILE" | head -1 | tr -d "\"'")"; [ "$UPSTREAM_KEY" ] || { echo "$KEY_FILE has no $KEY_NAME"; exit 1; }; export UPSTREAM_KEY; fi
[ -f .work/try.key ] || (umask 077; echo "flatcode_local_$(head -c 24 /dev/urandom | base64 | tr -d '+/=')" > .work/try.key)
[ "${1:-}" = "--no-install" ] || code --install-extension "$PACKAGE" --force
cat <<TEXT

Open FlatCode from the bar at the left of VS Code and enter:
  Server address   http://localhost:${PORT:-4200}
  Key              $(cat .work/try.key)

TEXT
STUB_KEY="$(cat .work/try.key)" exec node prototypes/control-stub.mjs "${PORT:-4200}"
