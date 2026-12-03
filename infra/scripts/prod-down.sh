#!/usr/bin/env bash
# prod-down.sh: stop the developer lane's model.
#
# Unregisters the provider from the local gateway, closes the port forward, pauses the tenant's
# model server and its weights server (inference-down.sh), and restarts the local gateway. Safe
# to run when some or all of that is already done.
#
# Which project and service: infra/tenant/tenant.conf (or $FLATCLAW_TENANT_CONF).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ENV_FILE="$ROOT/.env.local"
GATEWAY_CFG="${OPENCLAW_CONFIG:-$HOME/.openclaw/openclaw.json}"
STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/flatclaw"
FORWARD_UNIT="flatclaw-model-forward"
FORWARD_PID="$STATE_DIR/model-forward.pid"

[ -f "$ENV_FILE" ] || { echo "ERROR: $ENV_FILE not found"; exit 1; }
[ -f "$GATEWAY_CFG" ] || { echo "ERROR: no gateway config at $GATEWAY_CFG"; exit 1; }
if [ -z "${NORTHFLANK_API_TOKEN:-}" ]; then
  NORTHFLANK_API_TOKEN="$(sed -n 's/^NORTHFLANK_API_TOKEN=//p' "$ENV_FILE" | tail -n 1)"
fi
export NORTHFLANK_API_TOKEN

say() { printf '\n\033[36m[prod-down] %s\033[0m\n' "$*"; }

say "1/4 unregister the provider from the local gateway's config"
python3 - "$GATEWAY_CFG" <<'UNREGISTER'
import json, sys
p = sys.argv[1]
cfg = json.load(open(p))
prov = cfg.get("models", {}).get("providers", {})
changed = False
if "openai" in prov:
    del prov["openai"]
    changed = True
    print("  removed the openai provider")
else:
    print("  the openai provider is not registered (already removed)")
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
UNREGISTER

say "2/4 close the port forward"
if command -v systemctl >/dev/null 2>&1 && systemctl --user is-active --quiet "$FORWARD_UNIT"; then
  systemctl --user stop "$FORWARD_UNIT"
  echo "  stopped the unit $FORWARD_UNIT"
elif [ -f "$FORWARD_PID" ] && kill -0 "$(cat "$FORWARD_PID")" 2>/dev/null; then
  kill "$(cat "$FORWARD_PID")"
  rm -f "$FORWARD_PID"
  echo "  stopped the forward process"
else
  rm -f "$FORWARD_PID"
  echo "  no forward is running"
fi

say "3/4 pause the model server and its weights server (GPU billing stops)"
"$ROOT/infra/scripts/inference-down.sh"

say "4/4 restart the local gateway"
sed -i '/^PROD_INFERENCE_URL=/d; /^PROD_MODEL_ID=/d' "$ENV_FILE"
systemctl --user restart openclaw-gateway.service
sleep 3

say "DONE: the model server is paused and the provider is unregistered"
echo "  Bring it back: $ROOT/infra/scripts/prod-up.sh"
