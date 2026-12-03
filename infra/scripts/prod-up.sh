#!/usr/bin/env bash
# prod-up.sh: bring up the flagship model for the developer lane, a Portal and a gateway on this machine.
#
# The model server is a tenant's own. The project and the service come from the tenant file
# (infra/tenant/tenant.conf, or $FLATCLAW_TENANT_CONF). It has no public port, so this script
# reaches it through the Northflank CLI's port forward and registers that local address as the
# gateway's `openai` provider. Nothing on the internet can reach the model.
#
#   1/4 start the tenant's model server (inference-up.sh: the weights server, then the GPU service)
#   2/4 open the port forward and wait until the model answers through it. The forward keeps
#       running after this script: as the user systemd unit flatclaw-model-forward where systemd
#       is there, otherwise as a background process with its pid in the state folder
#   3/4 register the provider in the local gateway's config (~/.openclaw/openclaw.json). What the
#       gateway is told about the model (context window, timeouts, thinking level, compaction)
#       is there, with the reason for each setting
#   4/4 restart the local gateway
#
# PROD_UP_WAIT_STEPS: how many 30 s polls to wait for the model in step 2 (default 60, which is
# 30 minutes). A scheduled start sets it much higher: when no GPU node is free the pod waits in
# staging for hours, and a waiting pod costs nothing. Do not run this script again while the pod
# is staging: wait here instead.
#
# Run it again when the model server is already up and it only refreshes the forward and the
# gateway's settings. Cost: the GPU bills while its pod is running. Stop it with prod-down.sh.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ENV_FILE="$ROOT/.env.local"
GATEWAY_CFG="${OPENCLAW_CONFIG:-$HOME/.openclaw/openclaw.json}"
STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/flatclaw"
FORWARD_UNIT="flatclaw-model-forward"
FORWARD_LOG="$STATE_DIR/model-forward.log"
FORWARD_PID="$STATE_DIR/model-forward.pid"

[ -f "$ENV_FILE" ] || { echo "ERROR: $ENV_FILE not found"; exit 1; }
[ -f "$GATEWAY_CFG" ] || { echo "ERROR: no gateway config at $GATEWAY_CFG (install and start OpenClaw first: infra/scripts/install-openclaw.sh)"; exit 1; }
# Only the Northflank token is taken from .env.local, when it has one. The rest of that file
# stays out of this script's environment.
if [ -z "${NORTHFLANK_API_TOKEN:-}" ]; then
  NORTHFLANK_API_TOKEN="$(sed -n 's/^NORTHFLANK_API_TOKEN=//p' "$ENV_FILE" | tail -n 1)"
fi
export NORTHFLANK_API_TOKEN
# shellcheck source=lib/tenant.sh
source "$ROOT/infra/scripts/lib/tenant.sh"
PROJECT="$TENANT_PROJECT"
SVC="$TENANT_INFERENCE_SERVICE"
PROD_MODEL_ID="$TENANT_MODEL_ID"
NF_BIN="$(command -v northflank)" || { echo "ERROR: the Northflank CLI is not on PATH. The port forward needs it (npm i -g @northflank/cli, then northflank login)"; exit 1; }

say() { printf '\n\033[36m[prod-up] %s\033[0m\n' "$*"; }

# systemd keeps the forward alive and starts it again when the pod is replaced. Without systemd
# it is a plain background process, and the wait loop below starts it again when it has gone.
if command -v systemd-run >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
  FORWARD_MODE=systemd
else
  FORWARD_MODE=process
fi
FORWARD_SINCE="$(date '+%Y-%m-%d %H:%M:%S')"

forward_running() {
  if [ "$FORWARD_MODE" = systemd ]; then
    systemctl --user is-active --quiet "$FORWARD_UNIT"
  else
    [ -f "$FORWARD_PID" ] && kill -0 "$(cat "$FORWARD_PID")" 2>/dev/null
  fi
}

forward_start() {
  mkdir -p "$STATE_DIR"
  if [ "$FORWARD_MODE" = systemd ]; then
    systemd-run --user --quiet --collect --unit="$FORWARD_UNIT" \
      --setenv=PATH="$PATH" --property=Restart=on-failure --property=RestartSec=5 \
      "$NF_BIN" forward service --projectId "$PROJECT" --serviceId "$SVC" --skipHostnames
  else
    nohup "$NF_BIN" forward service --projectId "$PROJECT" --serviceId "$SVC" --skipHostnames > "$FORWARD_LOG" 2>&1 &
    echo "$!" > "$FORWARD_PID"
  fi
}

forward_stop() {
  if [ "$FORWARD_MODE" = systemd ]; then
    systemctl --user stop "$FORWARD_UNIT"
  else
    kill "$(cat "$FORWARD_PID")"
    rm -f "$FORWARD_PID"
  fi
}

# "ip:port" once the forward has said where it listens, or nothing yet. A journal that cannot be
# read yet counts as "nothing yet": the wait loop asks again and reports a timeout if it never comes.
forward_address() {
  local out=""
  if [ "$FORWARD_MODE" = systemd ]; then
    out="$(journalctl --user -u "$FORWARD_UNIT" --no-pager -o cat --since "$FORWARD_SINCE" 2>/dev/null)" || out=""
  elif [ -f "$FORWARD_LOG" ]; then
    out="$(cat "$FORWARD_LOG")"
  fi
  printf '%s\n' "$out" | sed -n 's/.*is exposed on \([0-9.]*:[0-9]*\).*/\1/p' | tail -n 1
}

say "1/4 start the model server of $PROJECT ($SVC)"
"$ROOT/infra/scripts/inference-up.sh"

WAIT_STEPS="${PROD_UP_WAIT_STEPS:-60}"
say "2/4 open the port forward and wait for the model (up to $((WAIT_STEPS / 2)) min: the pod is scheduled, fetches the weights and loads them; a pod still waiting for a GPU node costs nothing)"
if forward_running; then forward_stop; fi
ADDR=""
for i in $(seq 1 "$WAIT_STEPS"); do
  if ! forward_running; then forward_start; fi
  for _ in 1 2 3 4 5 6; do
    ADDR="$(forward_address)"
    [ -n "$ADDR" ] && break
    sleep 1
  done
  # The probe fails for as long as the model is loading. That is the thing being waited for.
  if [ -n "$ADDR" ] && curl -fsS --max-time 4 "http://$ADDR/v1/models" >/dev/null 2>&1; then
    echo "  the model answers at http://$ADDR/v1 after about $(( (i - 1) / 2 )) min"
    break
  fi
  if [ "$i" = "$WAIT_STEPS" ]; then
    echo "  TIMEOUT after $((WAIT_STEPS / 2)) min: the pod is still waiting for a GPU node, or the model server failed to start."
    echo "  Look at the service's logs in Northflank ($PROJECT, $SVC). The GPU service is left as it is: stop it with prod-down.sh."
    exit 2
  fi
  sleep 30
done
PROD_INFERENCE_URL="http://$ADDR/v1"

say "3/4 register the provider in the local gateway's config"
python3 - <<PY
import json
p = "$GATEWAY_CFG"
cfg = json.load(open(p))
prov = cfg.setdefault("models", {}).setdefault("providers", {})
if "openai-dev" in prov:
    del prov["openai-dev"]
    print("  unregistered dev provider (openai-dev)")
prov["openai"] = {
  "baseUrl": "$PROD_INFERENCE_URL",
  "apiKey": "no-auth-needed",
  "api": "openai-completions",
  # Provider request timeout. ALSO lifts openclaw's "LLM idle watchdog" for
  # this (remote) provider from its 120 s default to 300 s — the 31B can stay
  # silent for minutes during prefill + a deep think / long write generation
  # on a big context, which otherwise aborts the turn with reason=timeout. See
  # openclaw/src/agents/pi-embedded-runner/run/llm-idle-timeout.ts.
  "timeoutSeconds": 600,
  "models": [{
    "id": "$PROD_MODEL_ID",
    "name": "Gemma 4 31B (FlatClaw H100)",
    "api": "openai-completions",
    "contextWindow": 262144,
    "maxTokens": 8192,
    "reasoning": True,
    "input": ["text"],
    "compat": {"supportsTools": True, "supportsReasoningEffort": True}
  }]
}
# Point agents.defaults.model at the lane that's now active. Without this,
# existing agents inherit a stale provider/model and fail with "Unknown
# model" the moment we swap lanes.
defaults = cfg.setdefault("agents", {}).setdefault("defaults", {})
defaults["model"] = "openai/$PROD_MODEL_ID"
# A model allow-list that leaves this lane's model out makes the default model
# unusable: the gateway lists and serves only allowed models (models.list then
# names none of ours and real-model-check.ts refuses to start). Add it; other
# entries are left alone.
policy = defaults.get("modelPolicy")
if isinstance(policy, dict) and isinstance(policy.get("allow"), list) and "openai/$PROD_MODEL_ID" not in policy["allow"]:
    policy["allow"].append("openai/$PROD_MODEL_ID")
    print("  added openai/$PROD_MODEL_ID to agents.defaults.modelPolicy.allow")
# The context window is the model entry's contextWindow above (262144).
# (No backticks anywhere in this heredoc: it is unquoted so $GATEWAY_CFG
# expands, which means bash would run anything in backticks as a command.)
# openclaw 2026.8 removed agents.defaults.contextTokens ("cannot be represented
# per model"); a config that still sets it does not validate.
# Why 262144: Gemma 4 31B-IT genuinely supports 256k tokens —
# text_config.max_position_embeddings=262144, no RoPE scaling involved. SGLang
# serves --context-length 262144 (driven by the MAX_CONTEXT env on the service
# — see step 1 / the header). Note: the *active concurrent* KV pool (SGLang's
# max_total_num_tokens) profiles to ~113k regardless, because Gemma 4's 5:1
# sliding:full attention means widening the window barely grows the pool —
# that's a per-request ceiling, not a window cap, and openclaw's compaction
# reserve stays under it. Bump --mem-fraction-static via SGLANG_EXTRA_ARGS
# (not entrypoint.sh) to recover more pool, watching for OOM headroom.
# Overall per-turn timeout (default is none → the 120 s LLM idle watchdog is
# the effective ceiling). 1800 s: long multi-step agentic turns (site builds,
# bulk uploads) were hitting the old 600 s cap while ACTIVELY working — a tool
# call succeeded seconds before the abort (2026-07-08, pitfall_game turn). The
# provider idle watchdog (600 s of silence, set above) remains the real hang
# catcher; this cap only bounds runaway-but-busy turns.
defaults["timeoutSeconds"] = 1800
# Gemma 4 31B has a thinking channel. Prod default is "medium" — "high"
# produces 1-3+ minutes of silent prefill+reasoning on big tool-heavy
# contexts, which trips openclaw's idle watchdog and aborts the turn
# (reason=timeout). "medium" stays responsive. Users can bump an individual
# session to "high" via the chat thinking-level dropdown (the raised
# 300 s idle watchdog above gives those turns the slack to complete).
# See plan.md → "OpenClaw configuration deep reference" for the lane matrix.
defaults["thinkingDefault"] = "medium"
# No contextLimits.toolResultMaxChars: retired in openclaw 2026.8 — tool results
# are capped from the model's context window now.
# --- Compaction (defensible defaults; see plan.md → "trust openclaw") ---
# Five keys we set deliberately. Everything else (mode/maxHistoryShare/
# reserveTokens/keepRecentTokens/truncateAfterCompaction/model/timeoutSeconds)
# we leave to openclaw's safeguard implementation, which sizes from
# contextTokens correctly.
defaults["compaction"] = {
    "notifyUser": True,                 # portal renders compaction markers
    "postIndexSync": "async",           # don't block user on RAG/memory sync
    "qualityGuard": {"enabled": True, "maxRetries": 1},  # one retry on bad summary
    "recentTurnsPreserve": 3,           # keep last 3 turns verbatim post-compact
    "midTurnPrecheck": {"enabled": False},  # off — fires on first turn falsely
}
# Wipe any prior contextPruning override; openclaw's defaults handle
# per-turn pruning fine.
defaults.pop("contextPruning", None)
# Stored sessions are NOT rewritten here any more. Up to openclaw 2026.7 they
# lived in ~/.openclaw/agents/<id>/sessions/sessions.json and this script
# patched their model / thinkingLevel / contextTokens in place. Since 2026.8
# sessions are rows in each agent's SQLite database, which only the gateway
# may write. A session with no explicit model follows agents.defaults.model,
# so it moves to this lane by itself; one that was pinned to the other lane's
# model has to be re-pointed in the chat UI (or started fresh).

json.dump(cfg, open(p, "w"), indent=2)
print(f"  registered the openai provider with $PROD_MODEL_ID (timeoutSeconds=600 → idle watchdog 600s)")
print(f"  set agents.defaults.model = openai/$PROD_MODEL_ID")
print(f"  set agents.defaults.thinkingDefault = medium")
print(f"  set agents.defaults.timeoutSeconds = 1800")
print(f"  set agents.defaults.compaction.{{notifyUser=true, postIndexSync=async, qualityGuard.enabled=true, recentTurnsPreserve=3, midTurnPrecheck.enabled=false}} (budget knobs left to safeguard defaults)")
print(f"  cleared agents.defaults.contextPruning (openclaw default per-turn pruning)")
PY

sed -i '/^PROD_INFERENCE_URL=/d; /^PROD_MODEL_ID=/d' "$ENV_FILE"
# An append to a file with no final newline glues the new line onto the last value
# (it happened to an API key once), so end the file with a newline first.
[ -z "$(tail -c1 "$ENV_FILE")" ] || echo >> "$ENV_FILE"
echo "PROD_INFERENCE_URL=$PROD_INFERENCE_URL" >> "$ENV_FILE"
echo "PROD_MODEL_ID=$PROD_MODEL_ID" >> "$ENV_FILE"

say "4/4 restart the local gateway"
systemctl --user restart openclaw-gateway.service
sleep 4

say "DONE: the model is registered with the local gateway (refresh http://localhost:3000)"
echo "  Provider address: $PROD_INFERENCE_URL (a port forward to $SVC in $PROJECT; no public address)"
echo "  Model:            $PROD_MODEL_ID"
if [ "$FORWARD_MODE" = systemd ]; then
  echo "  The forward:      systemctl --user status $FORWARD_UNIT"
else
  echo "  The forward:      process $(cat "$FORWARD_PID"), log $FORWARD_LOG"
fi
echo "  The GPU bills while it runs. Bring it down: $ROOT/infra/scripts/prod-down.sh"
