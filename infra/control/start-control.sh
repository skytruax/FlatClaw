#!/usr/bin/env bash
# FlatClaw control container entrypoint. Runs the OpenClaw gateway and the
# Portal in one container, sharing HOME (=/data, a persistent volume) so
# ~/.openclaw and ~/.openclaw-portal are the same paths both already expect.
#
# On first boot it seeds ~/.openclaw/openclaw.json with a gateway token + the
# internal inference provider. On later boots the persisted config (incl. any
# config.set changes the Portal made) is preserved.
#
# OpenClaw keeps its state (config, sessions, pairing, schedules) on the volume,
# and a newer OpenClaw refuses to serve state an older one wrote until
# `openclaw doctor --fix` has migrated it (exit code 78). This script runs that
# migration once per OpenClaw version, and again if the gateway asks for it. The
# migration is one-way: rolling the image back needs a backup of the volume
# taken before the upgrade (infra/control/README.md).
set -euo pipefail

: "${HOME:=/data}"
GW_PORT="${OPENCLAW_GATEWAY_PORT:-18789}"
PORTAL_PORT="${PORT:-3000}"
CFG_DIR="$HOME/.openclaw"
CFG="$CFG_DIR/openclaw.json"
DB_PATH="${PORTAL_DB_PATH:-$HOME/.openclaw-portal/portal.db}"

mkdir -p "$CFG_DIR" "$(dirname "$DB_PATH")"

# OpenClaw (2026.12 on) refuses to read its config when $HOME is writable by
# group or others and has no sticky bit: "Directory $HOME is writable by group
# or others", and every command, Doctor included, stops there. A platform
# volume is normally mounted group-writable (Kubernetes fsGroup), and that mode
# comes back at every pod start, so it is corrected here on every boot. Only
# the top directory changes; what lives under it keeps its own owner and mode.
if [ -n "$(find "$HOME" -maxdepth 0 -perm /022 ! -perm -1000)" ]; then
  chmod go-w "$HOME"
  echo "[start-control] $HOME was writable by group or others; made it private (OpenClaw requires it)"
fi

say() { printf '\n\033[36m[start-control] %s\033[0m\n' "$*"; }

# ── what the image build found ───────────────────────────────────────────────
# One line per MCP server built into this image (the entry file its service
# plugin looks for), plus the defaults a server declares in its package.json.
# infra/control/gen-image-env.mjs writes the file at build time. A name that is
# already set on the service wins, so any of them can be overridden at run time.
IMAGE_ENV="${FLATCLAW_IMAGE_ENV:-/opt/flatclaw/flatclaw.env}"
if [ -f "$IMAGE_ENV" ]; then
  loaded=0
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in ''|'#'*) continue ;; esac
    name="${line%%=*}"; value="${line#*=}"
    if [ -z "${!name+x}" ]; then export "$name=$value"; loaded=$((loaded + 1)); fi
  done < "$IMAGE_ENV"
  say "loaded $loaded default(s) from $IMAGE_ENV"
else
  say "no $IMAGE_ENV in this image: no MCP server entry points are set"
fi

# ── gateway mode ─────────────────────────────────────────────────────────────
# shared (default): this script runs the one gateway below, then the Portal.
# per-user: the Portal (root in this container) runs one OpenClaw gateway per
# user, each under its own Unix account, state directory, port and token
# (portal/lib/gateways/). Nothing here starts a gateway; the shared state at
# $HOME/.openclaw is left as it is (it is the source of a migration and the
# way back: unset FLATCLAW_GATEWAY_MODE and redeploy).
if [ "${FLATCLAW_GATEWAY_MODE:-shared}" = "per-user" ]; then
  say "gateway mode: per-user (the Portal supervises one gateway per user; no shared gateway)"
  say "starting portal on :$PORTAL_PORT"
  cd /app/portal
  # The Portal runs as a child of this script, not via exec, so that on
  # SIGTERM the script can outlive it: the Portal (Next.js) exits on the
  # signal almost at once, and if it were PID 1's child the container would
  # end with it and every gateway would be killed before releasing its state
  # ownership lease (the next pod's gateways then fail to start for up to
  # five minutes). Here the script stops the Portal, signals every gateway,
  # and waits until none is left before it exits.
  PORT="$PORTAL_PORT" HOSTNAME=0.0.0.0 node server.js &
  PORTAL_PID=$!
  gateway_pids() {
    local p c
    for p in /proc/[0-9]*; do
      c="$(tr '\0' ' ' < "$p/cmdline" 2>/dev/null)"
      case "$c" in openclaw-gateway*) echo "${p#/proc/}" ;; esac
    done
  }
  on_term_per_user() {
    # Only the Portal is signalled here: it sends each gateway exactly one
    # SIGTERM (a second one makes OpenClaw exit at once, lease and all). This
    # script just outlives the Portal until no gateway process is left.
    say "stopping (signal): asking the portal to shut its gateways down"
    kill -TERM "$PORTAL_PID" 2>/dev/null || true
    local i
    for i in $(seq 1 60); do
      [ -z "$(gateway_pids)" ] && break
      sleep 0.5
    done
    if [ -n "$(gateway_pids)" ]; then
      say "some gateways still running after 30s; leaving them to the container runtime"
    else
      say "all gateways stopped"
    fi
    wait "$PORTAL_PID" 2>/dev/null || true
    exit 0
  }
  trap on_term_per_user TERM INT
  wait "$PORTAL_PID"
  PORTAL_EXIT=$?
  say "portal exited ($PORTAL_EXIT)"
  exit "$PORTAL_EXIT"
fi
say "gateway mode: shared"

# ── seed gateway config on first boot (idempotent: only when absent) ─────────
if [ ! -f "$CFG" ]; then
  say "seeding $CFG (first boot)"
  GW_PORT="$GW_PORT" python3 - "$CFG" <<'PY'
import json, os, secrets, sys
cfg_path = sys.argv[1]
token = os.environ.get("OPENCLAW_GATEWAY_TOKEN") or secrets.token_hex(32)
inf_url = os.environ.get("PROD_INFERENCE_URL", "").strip()
model = os.environ.get("PROD_MODEL_ID", "gemma-4-31b-it").strip()
port = int(os.environ.get("GW_PORT", "18789"))
# Mirror the fields the gateway requires to start unattended (matches a working
# `openclaw onboard --mode local` config). bind=loopback keeps the gateway on
# 127.0.0.1 only — reachable by the co-located Portal + the dashboard proxy,
# never on the pod's external interface.
#
# No `controlUi.dangerouslyDisableDeviceAuth`: OpenClaw retired it in 2026.8.
# The Portal connects as a backend client with its own device identity
# (portal/lib/openclaw/device-identity.ts); over loopback the gateway pairs it
# without an approval step.
cfg = {
    "gateway": {
        "mode": "local",
        "auth": {"mode": "token", "token": token},
        "port": port,
        "bind": "loopback",
        "tailscale": {"mode": "off"},
    },
    "models": {"providers": {}},
}
if inf_url:
    inf_api = os.environ.get("PROD_INFERENCE_API", "").strip() or "openai-completions"
    inf_key = os.environ.get("PROD_INFERENCE_API_KEY", "").strip() or "no-auth-needed"
    cfg["models"]["providers"]["openai"] = {
        "baseUrl": inf_url,
        "apiKey": inf_key,
        "api": inf_api,
        "timeoutSeconds": 600,
        "models": [{
            "id": model, "name": "Gemma 4 31B (FlatClaw)" if model == "gemma-4-31b-it" else f"{model} (FlatClaw)",
            "api": inf_api, "contextWindow": 262144,
            "maxTokens": 8192, "reasoning": True, "input": ["text"],
            "compat": {"supportsTools": True, "supportsReasoningEffort": True},
        }],
    }
with open(cfg_path, "w") as f:
    json.dump(cfg, f, indent=2)
print("seeded gateway token + " + ("inference provider" if inf_url else "NO provider (PROD_INFERENCE_URL unset)"))
PY
else
  say "reusing existing $CFG"
fi

# ── reconcile declarative settings on EVERY boot ────────────────────────────
# Provider wiring is declarative: set PROD_INFERENCE_URL (secret) + restart the
# control service, and the gateway points at that inference endpoint. Idempotent
# — a no-op when the URL already matches. Lets us wire/rewire inference (e.g.
# after the H100 comes up on an internal URL) without touching the seed logic.
# Web search is reconciled here too, whether or not an inference URL is set.
PROD_INFERENCE_URL="${PROD_INFERENCE_URL:-}" PROD_MODEL_ID="${PROD_MODEL_ID:-gemma-4-31b-it}" \
python3 - "$CFG" <<'PY'
import json, os, sys
cfg_path = sys.argv[1]
url = os.environ.get("PROD_INFERENCE_URL", "").strip()
model = os.environ.get("PROD_MODEL_ID", "gemma-4-31b-it").strip()
# No fallback to an empty config if this fails to parse: writing one back would
# wipe every agent, MCP server and policy on the volume. Let the boot fail.
cfg = json.load(open(cfg_path))
changed = []
if url:
    prov = cfg.setdefault("models", {}).setdefault("providers", {})
    inf_api = os.environ.get("PROD_INFERENCE_API", "").strip() or "openai-completions"
    inf_key = os.environ.get("PROD_INFERENCE_API_KEY", "").strip() or "no-auth-needed"
    desired = {
        "baseUrl": url, "apiKey": inf_key, "api": inf_api,
        "timeoutSeconds": 600,
        "models": [{
            "id": model, "name": "Gemma 4 31B (FlatClaw)" if model == "gemma-4-31b-it" else f"{model} (FlatClaw)",
            "api": inf_api, "contextWindow": 262144, "maxTokens": 8192,
            "reasoning": True, "input": ["text"],
            "compat": {"supportsTools": True, "supportsReasoningEffort": True},
        }],
    }
    # The portal re-pushes its own saved inference settings at boot (when an
    # admin has saved any), so a saved choice outlives this environment seed.
    # The display name is the one the portal writes
    # (portal/lib/settings/inference-config.ts): two spellings would make the
    # two rewrite each other's entry on every boot.
    if prov.get("openai") != desired:
        prov["openai"] = desired
        changed.append("inference provider")
    # Point agents at OUR served model. Without this the gateway falls back to
    # its built-in default, which our provider doesn't serve — every agent turn
    # would target a phantom model. Set the default; provision.ts deliberately
    # leaves per-agent model unset so all agents inherit this.
    want_model = f"openai/{model}"
    defaults = cfg.setdefault("agents", {}).setdefault("defaults", {})
    if defaults.get("model") != want_model:
        defaults["model"] = want_model
        changed.append(f"agents.defaults.model -> {want_model}")
# Web search: the keyless DuckDuckGo provider. It used to ship inside OpenClaw
# and was picked automatically; since 2026.8 it is a separate plugin (installed
# from the image below) and has to be named.
plugins = cfg.setdefault("plugins", {}).setdefault("entries", {})
if plugins.get("duckduckgo", {}).get("enabled") is not True:
    plugins.setdefault("duckduckgo", {})["enabled"] = True
    changed.append("duckduckgo plugin enabled")
search = cfg.setdefault("tools", {}).setdefault("web", {}).setdefault("search", {})
if "provider" not in search:
    search["provider"] = "duckduckgo"
    changed.append("web search provider")
if changed:
    json.dump(cfg, open(cfg_path, "w"), indent=2)
    print("[start-control] reconciled: " + ", ".join(changed))
else:
    print("[start-control] provider, web search + default model already current")
PY

# ── migrate OpenClaw state when the installed version changed ───────────────
# `openclaw doctor --fix` rewrites retired config keys and upgrades the state
# databases to what this OpenClaw expects. It takes a minute or more, so it
# runs when the version on the volume differs from the one in the image, and
# again below if the gateway itself reports that maintenance is required.
OPENCLAW_VERSION="$(cat /opt/flatclaw/openclaw-version 2>/dev/null || openclaw --version | awk '{print $2}')"
MIGRATED_MARK="$CFG_DIR/.flatclaw-migrated-for"

install_bundled_plugins() {
  # Plugins OpenClaw no longer bundles, baked into the image at the matching
  # version. Installing from the tarball needs no network; the flags accept a
  # non-registry source and the plugin's declared capabilities.
  local tarball
  for tarball in /opt/flatclaw/openclaw-plugins/*.tgz; do
    [ -f "$tarball" ] || continue
    say "installing bundled plugin $(basename "$tarball")"
    openclaw plugins install "$tarball" --force --accept-capabilities
  done
}

migrate_state() {
  say "migrating OpenClaw state for $OPENCLAW_VERSION ($1)"
  # Doctor goes first. A config written by an older OpenClaw is invalid to this
  # one, and `openclaw plugins install` refuses to run on an invalid config, so
  # the config has to be repaired before anything can be installed.
  #
  # This pass can end with work left over: with no route to the npm registry it
  # cannot fetch the plugins OpenClaw stopped bundling, and it parks the steps
  # that wait on them (session history is one). Its exit code is therefore
  # reported, not trusted; the config check below is what decides.
  local first=0
  openclaw doctor --fix --non-interactive || first=$?
  [ "$first" = "0" ] || say "first doctor pass exited $first; checking the config before going on"
  openclaw config validate
  install_bundled_plugins
  # Second pass, with the plugins in place: finishes whatever was parked. This
  # one has to succeed.
  openclaw doctor --fix --non-interactive
  printf '%s\n' "$OPENCLAW_VERSION" > "$MIGRATED_MARK"
}

if [ "$(cat "$MIGRATED_MARK" 2>/dev/null || true)" != "$OPENCLAW_VERSION" ]; then
  migrate_state "state on the volume was last migrated for '$(cat "$MIGRATED_MARK" 2>/dev/null || echo none)'"
fi

# ── OpenClaw gateway (background) ───────────────────────────────────────────
start_gateway() {
  # The FlatClaw tenant baseline goes into the config before the gateway reads
  # it: the gateway then never runs on OpenClaw's own defaults, and settings
  # that would restart a running gateway are already in place. Same code the
  # Portal applies at boot (portal/lib/openclaw/tenant-baseline.ts).
  # (Checked by hand: `set -e` does not apply inside a function called from an
  # `if`, which is how this one is called.)
  if ! node /app/portal/tools/apply-tenant-baseline.cjs "$CFG"; then
    say "the tenant baseline could not be applied to $CFG; not starting the gateway"
    return 1
  fi
  say "starting openclaw gateway on :$GW_PORT"
  openclaw gateway --port "$GW_PORT" &
  GW_PID=$!
  # /startupz answers 200 once startup has finished (503 while it has not).
  for _ in $(seq 1 180); do
    if wget -q -O /dev/null "http://127.0.0.1:$GW_PORT/startupz" 2>/dev/null; then
      say "gateway is up"; return 0
    fi
    if ! kill -0 "$GW_PID" 2>/dev/null; then
      GW_EXIT=0; wait "$GW_PID" || GW_EXIT=$?
      say "gateway process exited during startup (exit $GW_EXIT)"; return 1
    fi
    sleep 1
  done
  say "gateway did not finish starting within 180s"; return 1
}

GW_EXIT=0
if ! start_gateway; then
  # 78 = "maintenance required": the state needs Doctor before it can be served.
  [ "$GW_EXIT" = "78" ] || exit 1
  migrate_state "gateway exited 78"
  start_gateway || exit 1
fi

# ── Portal (Next standalone) ────────────────────────────────────────────────
say "starting portal on :$PORTAL_PORT"
cd /app/portal
PORT="$PORTAL_PORT" HOSTNAME=0.0.0.0 node server.js &
PORTAL_PID=$!

# ── shutdown: pass SIGTERM on, so the gateway releases its state lease ───────
# Since OpenClaw 2026.9 a gateway holds an ownership lease in its state
# database (5 minute TTL, renewed while it runs). A gateway that is killed
# instead of stopped leaves the lease behind, and the next gateway on that
# volume refuses to start ("Another Gateway owner lease is still active") until
# the lease expires: up to five minutes of outage after every redeploy. bash
# does not forward signals to its children on its own, so this does.
on_term() {
  say "stopping (signal): asking the gateway and the portal to shut down"
  kill -TERM "$GW_PID" "$PORTAL_PID" 2>/dev/null || true
  wait "$GW_PID" "$PORTAL_PID" 2>/dev/null || true
  exit 0
}
trap on_term TERM INT

# ── if either process exits, bring the container down so Northflank restarts ─
wait -n "$GW_PID" "$PORTAL_PID"
say "a child process exited; shutting the container down for a clean restart"
kill -TERM "$GW_PID" "$PORTAL_PID" 2>/dev/null || true
wait "$GW_PID" "$PORTAL_PID" 2>/dev/null || true
exit 1
