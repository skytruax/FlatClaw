#!/usr/bin/env bash
# prod-down.sh — pause the FlatClaw prod inference box and unregister it from openclaw.
#
# Safe to run when prod is already paused or not registered: each service is
# paused only if it is running. Pauses inference (and weights-server when dev
# inference is also at zero), strips the openai provider entry from
# openclaw.json, clears PROD_* env vars.

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ENV_FILE="$ROOT/.env.local"
GATEWAY_CFG="$HOME/.openclaw/openclaw.json"
PROJECT="flatclaw-demo"
WSVR="weights-server"
DEV_SVC="inference-dev"
PROD_SVC="inference"

[ -f "$ENV_FILE" ] || { echo "ERROR: $ENV_FILE not found"; exit 1; }
set -a; source "$ENV_FILE"; set +a
# Northflank access: the API token when it works, otherwise the CLI's sign-in.
# shellcheck source=lib/northflank.sh
source "$ROOT/infra/scripts/lib/northflank.sh"
nf_auth "$PROJECT"

say() { printf '\n\033[36m[prod-down] %s\033[0m\n' "$*"; }
say "1/4 unregister prod provider from openclaw.json"
python3 - <<PY
import json
p = "$GATEWAY_CFG"
cfg = json.load(open(p))
prov = cfg.get("models", {}).get("providers", {})
changed = False
if "openai" in prov:
    del prov["openai"]
    changed = True
    print("  removed openai (prod) provider")
else:
    print("  openai (prod) not registered (already removed)")
# prod-up.sh adds the lane's model to an existing allow-list; take it back out.
policy = cfg.get("agents", {}).get("defaults", {}).get("modelPolicy")
if isinstance(policy, dict) and isinstance(policy.get("allow"), list):
    kept = [m for m in policy["allow"] if not m.startswith("openai/")]
    if kept != policy["allow"]:
        policy["allow"] = kept
        changed = True
        print("  removed the lane's model from agents.defaults.modelPolicy.allow")
if changed:
    json.dump(cfg, open(p, "w"), indent=2)
PY

say "2/4 pause inference (stops H100 billing)"
nf_service_pause "$PROJECT" "$PROD_SVC"

say "3/4 maybe pause weights-server (only if dev is also paused)"
# A paused service reads deployment.instances = 0 (the API has no "paused" field).
if [ "$(nf_service_instances "$PROJECT" "$DEV_SVC")" = "0" ]; then
  nf_service_pause "$PROJECT" "$WSVR"
else
  echo "  dev is up; leaving weights-server running"
fi

say "4/4 strip PROD_* env vars + restart local gateway"
sed -i '/^PROD_INFERENCE_URL=/d; /^PROD_MODEL_ID=/d' "$ENV_FILE"
systemctl --user restart openclaw-gateway.service
sleep 3

say "DONE — prod box paused, prod model unregistered"
echo "  Standby cost: ~\$20/mo (volume only)"
echo "  Bring it back: $ROOT/infra/scripts/prod-up.sh"
