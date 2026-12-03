#!/usr/bin/env bash
# provision-tenant.sh: create a tenant on Northflank from nothing.
#
#   ./infra/scripts/provision-tenant.sh [--ref <sha-or-ref>] [--no-inference]
#
# What it creates, in the project named in the tenant file
# (infra/tenant/tenant.conf, or $FLATCLAW_TENANT_CONF):
#
#   1. the project;
#   2. a volume for the model's weights and a weights server over it, reachable
#      inside the project's network only. On its first start the server copies
#      the model folder from TENANT_WEIGHTS_SOURCE, then serves it;
#   3. the tenant's secrets, generated once and kept in a local file
#      (TENANT_SECRETS_FILE, mode 600, never in git);
#   4. the control service: built from your repository with the Dockerfile the
#      tenant file names, a data volume at /data, the Portal's port public, CI
#      off;
#   5. a build of --ref (default: the head of the control branch) and its
#      rollout, by control-deploy.sh;
#   6. the model server with no public port, by inference-up.sh. With
#      --no-inference this step is skipped: the Portal runs and agents have no
#      model until you run inference-up.sh.
#
# Every step looks first and creates only what is missing, so the script can
# be run again after a failure. It changes nothing that already exists and it
# never deletes anything.
#
# Secrets are set on the control service's own environment and nowhere else in
# the project. A project-wide secret group would hand them to every service,
# the model server's third-party image included.
#
# The tenant file needs, beyond what the other scripts read:
#   TENANT_REPO_URL        the repository the control service builds from
#   TENANT_ADMIN_EMAIL     the first admin's sign-in
#   TENANT_WEIGHTS_SOURCE  the address of a file server that holds the model
#                          folder (for example another tenant's weights
#                          server). Without it the weights server is created
#                          empty and you stage the folder by hand.
# infra/control/tenant.conf.example lists the optional ones (plans, sizes,
# seed users, extra environment for the control service).
#
# Sign-in: NORTHFLANK_API_TOKEN (environment or .env.local) when it works,
# otherwise the Northflank CLI's saved sign-in (northflank login).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
REF=""; INFERENCE=1
while [ $# -gt 0 ]; do
  case "$1" in
    --ref) REF="${2:?--ref needs a commit or a ref}"; shift 2 ;;
    --no-inference) INFERENCE=0; shift ;;
    -h|--help) sed -n '2,/^set -euo pipefail/p' "$0" | sed '$d; s/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown argument $1 (see --help)" >&2; exit 2 ;;
  esac
done

TENANT_SKIP_PROJECT_CHECK=1
# shellcheck source=lib/tenant.sh
source "$ROOT/infra/scripts/lib/tenant.sh"
P="$TENANT_PROJECT"
CONTROL="$TENANT_CONTROL_SERVICE"; WSVR="$TENANT_WEIGHTS_SERVICE"; INF="$TENANT_INFERENCE_SERVICE"
MODEL_DIR="$TENANT_MODEL_DIR"

: "${TENANT_REPO_URL:?TENANT_REPO_URL is not set in $TENANT_CONF (the repository the control service builds from)}"
: "${TENANT_ADMIN_EMAIL:?TENANT_ADMIN_EMAIL is not set in $TENANT_CONF (the sign-in of the first admin)}"
REPO_URL="${TENANT_REPO_URL%.git}"
case "$REPO_URL" in
  https://github.com/*) VCS=github ;;
  https://gitlab.com/*) VCS=gitlab ;;
  https://bitbucket.org/*) VCS=bitbucket ;;
  *) echo "ERROR: TENANT_REPO_URL must be an https address on github.com, gitlab.com or bitbucket.org: $REPO_URL" >&2; exit 1 ;;
esac
ACCOUNT="${TENANT_REPO_ACCOUNT:-$(printf '%s' "$REPO_URL" | cut -d/ -f4)}"

say() { printf '\n\033[36m[provision] %s\033[0m\n' "$*"; }
jqpy() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
# 0 when the object is there, 1 when it is not. Any other answer stops the script.
exists() {
  local code; code="$(nf_api_code GET "$1")"
  case "$code" in
    200) return 0 ;;
    404) return 1 ;;
    *) echo "ERROR: GET $1 answered HTTP $code" >&2; exit 1 ;;
  esac
}

# ── JSON builders and the secrets file ────────────────────────────────────────
# Each Python snippet is a function of its own: a here-document inside a quoted
# "$(...)" is fragile to parse, and these are easier to read apart.

project_json() {  # NAME REGION
  python3 - "$@" <<'PY'
import json, sys
print(json.dumps({"name": sys.argv[1], "description": "FlatClaw tenant: the Portal and gateway (control) and an internal model server", "region": sys.argv[2]}))
PY
}

volume_json() {  # NAME SIZE_MB MOUNT_PATH SERVICE
  python3 - "$@" <<'PY'
import json, sys
name, size, mount, svc = sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4]
print(json.dumps({"name": name, "mounts": [{"containerMountPath": mount}],
                  "spec": {"accessMode": "ReadWriteOnce", "storageSize": size, "storageClassName": "nvme"},
                  "attachedObjects": [{"id": svc, "type": "service"}]}))
PY
}

# The weights server's start command: copy the model folder from the source if
# it is not on the volume yet, then serve the volume. The copy is
# infra/scripts/lib/fetch-folder.py, embedded as it is in this repository.
stage_script() {
  cat <<HEAD
set -euo pipefail
cd /workspace/models
echo "[stage] starting at \$(date -u +%FT%TZ)"
if [ -f ".staged-$MODEL_DIR.json" ]; then
  echo "[stage] $MODEL_DIR is already staged"
elif [ -n "$TENANT_WEIGHTS_SOURCE" ]; then
  python3 - "${TENANT_WEIGHTS_SOURCE%/}/$MODEL_DIR/" "/workspace/models/$MODEL_DIR" --marker "/workspace/models/.staged-$MODEL_DIR.json" <<'PYFETCH'
HEAD
  cat "$ROOT/infra/scripts/lib/fetch-folder.py"
  cat <<TAIL
PYFETCH
else
  echo "[stage] no source is set: $MODEL_DIR has to be put on this volume by hand"
fi
ls -la /workspace/models
echo "[stage] done; serving on :80"
exec python3 -m http.server 80
TAIL
}

weights_service_json() {  # SERVICE PLAN VOLUME   (B64 in the environment)
  python3 - "$@" <<'PY'
import json, os, sys
svc, plan, volume = sys.argv[1:4]
print(json.dumps({
  "name": svc,
  "description": f"Model weights for the model server, served inside the project only. Volume {volume} at /workspace/models.",
  "billing": {"deploymentPlan": plan},
  "deployment": {
    "instances": 0,
    "external": {"imagePath": "python:3.11-slim"},
    "docker": {"configType": "customCommand", "customCommand": "bash -c 'echo %s | base64 -d | bash'" % os.environ["B64"]},
  },
  "ports": [{"name": "http", "internalPort": 80, "protocol": "HTTP", "public": False}],
}))
PY
}

# Generate what the secrets file does not hold yet. Prints names only.
write_secrets_file() {  # FILE ADMIN_EMAIL SEED_USERS
  python3 - "$@" <<'PY'
import os, re, secrets, sys
path, admin, seeds = sys.argv[1:4]
have = {}
if os.path.exists(path):
    with open(path) as f:
        for line in f:
            s = line.strip()
            if s and not s.startswith("#") and "=" in s:
                k, v = s.split("=", 1)
                have[k.strip()] = v.strip()
if have.get("PORTAL_ADMIN_EMAIL") not in (None, admin):
    raise SystemExit(f"ERROR: {path} holds another admin sign-in than TENANT_ADMIN_EMAIL. Nothing was changed.")
want = {
    "AUTH_SECRET": lambda: secrets.token_urlsafe(48),
    "PORTAL_SECRETS_KEY": lambda: secrets.token_hex(32),
    "OPENCLAW_GATEWAY_TOKEN": lambda: secrets.token_hex(32),
    "PORTAL_ADMIN_EMAIL": lambda: admin,
    "PORTAL_ADMIN_PASSWORD": lambda: secrets.token_urlsafe(18),
}
for entry in [e.strip() for e in seeds.split(",") if e.strip()]:
    email = entry.split("|")[0].strip()
    want["SEED_PW_" + re.sub(r"[^A-Z0-9]", "_", email.split("@")[0].upper())] = lambda: secrets.token_urlsafe(15)
new = {k: make() for k, make in want.items() if k not in have}
if new:
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
    with os.fdopen(fd, "a") as f:
        if not have:
            f.write("# Secrets of one FlatClaw tenant, written by infra/scripts/provision-tenant.sh.\n"
                    "# The control service has the same values. Never commit this file.\n")
        for k, v in new.items():
            f.write(f"{k}={v}\n")
os.chmod(path, 0o600)
print("  kept:     ", " ".join(sorted(k for k in want if k in have)) or "(none)")
print("  generated:", " ".join(sorted(new)) or "(none)")
PY
}

# The control service's environment as JSON, from the secrets file and the tenant file.
control_env_json() {  # SECRETS_FILE SEED_USERS INFERENCE_URL MODEL_ID TENANT_CONF
  python3 - "$@" <<'PY'
import json, re, sys
path, seeds, inference_url, model_id, conf = sys.argv[1:6]
have = {}
with open(path) as f:
    for line in f:
        s = line.strip()
        if s and not s.startswith("#") and "=" in s:
            k, v = s.split("=", 1)
            have[k.strip()] = v.strip()
env = {k: have[k] for k in ("AUTH_SECRET", "PORTAL_SECRETS_KEY", "OPENCLAW_GATEWAY_TOKEN", "PORTAL_ADMIN_EMAIL", "PORTAL_ADMIN_PASSWORD")}
env.update({"NODE_ENV": "production", "AUTH_TRUST_HOST": "true", "PROD_INFERENCE_URL": inference_url, "PROD_MODEL_ID": model_id})
users = []
for entry in [e.strip() for e in seeds.split(",") if e.strip()]:
    parts = [p.strip() for p in entry.split("|")]
    email = parts[0]
    user = {"email": email, "password": have["SEED_PW_" + re.sub(r"[^A-Z0-9]", "_", email.split("@")[0].upper())]}
    if len(parts) > 1 and parts[1]:
        user["name"] = parts[1]
    if len(parts) > 2 and parts[2]:
        user["role"] = parts[2]
    users.append(user)
if users:
    env["PORTAL_SEED_USERS"] = json.dumps(users)
# TENANT_ENV_<NAME>=value lines in the tenant file become <NAME>=value on the service.
with open(conf) as f:
    for line in f:
        m = re.match(r"\s*TENANT_ENV_([A-Za-z_][A-Za-z0-9_]*)=(.*)$", line.rstrip("\n"))
        if m:
            value = m.group(2).strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1]
            env[m.group(1)] = value
print(json.dumps(env))
PY
}

control_service_json() {  # SERVICE PLAN BUILD_PLAN REPO VCS ACCOUNT BRANCH DOCKERFILE   (ENVJSON in the environment)
  python3 - "$@" <<'PY'
import json, os, sys
svc, plan, build_plan, repo, vcs, account, branch, dockerfile = sys.argv[1:9]
print(json.dumps({
  "name": svc,
  "description": "FlatClaw control: the Portal (public), the OpenClaw gateway (loopback) and the MCP servers in one image",
  "billing": {"deploymentPlan": plan, "buildPlan": build_plan},
  "deployment": {"instances": 0},
  "ports": [{"name": "portal", "internalPort": 3000, "public": True, "protocol": "HTTP"}],
  "buildSettings": {"dockerfile": {"buildEngine": "kaniko", "dockerFilePath": dockerfile, "dockerWorkDir": "/"},
                    "storage": {"ephemeralStorage": {"storageSize": 16384}}},
  "vcsData": {"projectUrl": repo, "projectType": vcs, "accountLogin": account, "projectBranch": branch},
  "buildSource": "git",
  "disabledCI": True,
  "runtimeEnvironment": json.loads(os.environ["ENVJSON"]),
}))
PY
}

echo "tenant file: $TENANT_CONF"
echo "sign-in:     $(nf_auth_source)"
echo "project:     $P ($TENANT_REGION)"
echo "repository:  $REPO_URL, branch $TENANT_CONTROL_BRANCH, $TENANT_CONTROL_DOCKERFILE"

say "1/6 project $P"
if exists "/projects/$P"; then
  echo "  exists"
else
  nf_api POST "/projects" "$(project_json "$P" "$TENANT_REGION")" >/dev/null
  STATUS=""
  for _ in $(seq 1 60); do
    STATUS="$(nf_api GET "/projects/$P" | jqpy 'd["data"].get("lifecycleStatus","")')"
    [ "$STATUS" = "created" ] && break
    sleep 5
  done
  [ "$STATUS" = "created" ] || { echo "ERROR: project $P is still \"$STATUS\" after 5 minutes" >&2; exit 1; }
  echo "  created"
fi
nf_auth "$P"

say "2/6 weights: volume $TENANT_WEIGHTS_VOLUME and service $WSVR (internal only)"
STAGE_STARTED=0
if exists "/projects/$P/services/$WSVR"; then
  echo "  $WSVR exists; left as it is"
else
  nf_api POST "/projects/$P/services/deployment" "$(B64="$(stage_script | base64 -w0)" weights_service_json "$WSVR" "$TENANT_WEIGHTS_PLAN" "$TENANT_WEIGHTS_VOLUME")" >/dev/null
  echo "  $WSVR created (0 instances until its volume is attached)"
fi
if exists "/projects/$P/volumes/$TENANT_WEIGHTS_VOLUME"; then
  echo "  volume $TENANT_WEIGHTS_VOLUME exists"
else
  nf_api POST "/projects/$P/volumes" "$(volume_json "$TENANT_WEIGHTS_VOLUME" "$TENANT_WEIGHTS_VOLUME_MB" /workspace/models "$WSVR")" >/dev/null
  echo "  volume $TENANT_WEIGHTS_VOLUME created ($((TENANT_WEIGHTS_VOLUME_MB / 1024)) GB) and attached to $WSVR"
fi
if [ "$(nf_service_instances "$P" "$WSVR")" = "0" ]; then
  nf_service_resume "$P" "$WSVR"
  STAGE_STARTED=1
fi

say "3/6 secrets (generated once, kept in $TENANT_SECRETS_FILE)"
write_secrets_file "$TENANT_SECRETS_FILE" "$TENANT_ADMIN_EMAIL" "$TENANT_SEED_USERS"

say "4/6 control service $CONTROL and its data volume"
if exists "/projects/$P/services/$CONTROL"; then
  echo "  $CONTROL exists; its settings and environment are left as they are"
else
  ENVJSON="$(control_env_json "$TENANT_SECRETS_FILE" "$TENANT_SEED_USERS" "http://$INF:8000/v1" "$TENANT_MODEL_ID" "$TENANT_CONF")"
  nf_api POST "/projects/$P/services/combined" "$(ENVJSON="$ENVJSON" control_service_json "$CONTROL" "$TENANT_CONTROL_PLAN" "$TENANT_CONTROL_BUILD_PLAN" "$REPO_URL" "$VCS" "$ACCOUNT" "$TENANT_CONTROL_BRANCH" "$TENANT_CONTROL_DOCKERFILE")" >/dev/null
  unset ENVJSON
  echo "  $CONTROL created (CI off, 0 instances until the first build is deployed)"
  echo "  environment set: $(nf_api GET "/projects/$P/services/$CONTROL/runtime-environment" | jqpy '" ".join(sorted((d.get("data") or {}).get("runtimeEnvironment") or {}))')"
fi
if exists "/projects/$P/volumes/$TENANT_DATA_VOLUME"; then
  echo "  volume $TENANT_DATA_VOLUME exists"
else
  nf_api POST "/projects/$P/volumes" "$(volume_json "$TENANT_DATA_VOLUME" "$TENANT_DATA_VOLUME_MB" /data "$CONTROL")" >/dev/null
  echo "  volume $TENANT_DATA_VOLUME created ($((TENANT_DATA_VOLUME_MB / 1024)) GB) and attached to $CONTROL at /data"
fi
PORTAL_DNS="$(nf_api GET "/projects/$P/services/$CONTROL" | jqpy 'next((p.get("dns","") for p in d["data"].get("ports",[]) if p.get("public")), "")')"

say "5/6 build and deploy the control image"
DEPLOYED="$(nf_api GET "/projects/$P/services/$CONTROL" | jqpy '((d["data"].get("deployment") or {}).get("internal") or {}).get("deployedSHA","")')"
if [ -n "$DEPLOYED" ] && [ -z "$REF" ]; then
  echo "  $CONTROL already runs $DEPLOYED; nothing built (give --ref to deploy another commit)"
else
  if [ -z "$REF" ]; then
    # The default is the head of the control branch, and it has to be on the remote already.
    REF="$(git -C "$TENANT_CONF_ROOT" rev-parse --verify "$TENANT_CONTROL_BRANCH^{commit}")"
    REMOTE="$(git -C "$TENANT_CONF_ROOT" ls-remote "$REPO_URL" "refs/heads/$TENANT_CONTROL_BRANCH" | cut -f1)"
    if [ "$REF" != "$REMOTE" ]; then
      echo "ERROR: local $TENANT_CONTROL_BRANCH is $REF and $REPO_URL has ${REMOTE:-no such branch}. Push first, or give --ref." >&2
      exit 1
    fi
  fi
  FLATCLAW_TENANT_CONF="$TENANT_CONF" "$ROOT/infra/scripts/control-deploy.sh" "$REF" --instances 1
fi
if [ -n "$PORTAL_DNS" ]; then
  echo "  waiting for the Portal at https://$PORTAL_DNS (the first boot seeds the gateway and the database)"
  UP=0
  for _ in $(seq 1 90); do
    if [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$PORTAL_DNS/api/auth/csrf" || true)" = "200" ]; then UP=1; break; fi
    sleep 10
  done
  if [ "$UP" = 1 ]; then echo "  the Portal answers"; else echo "  the Portal did not answer within 15 minutes; read the control service's logs before going on" >&2; exit 1; fi
fi

say "6/6 model server"
STAGED=1
if [ "$STAGE_STARTED" = 1 ]; then
  echo "  waiting for the weights server to finish its first start (a first copy of the model takes a while)"
  STAGED=0
  for _ in $(seq 1 240); do
    LOGS="$(nf_service_logs "$P" "$WSVR" 300)"
    if printf '%s\n' "$LOGS" | grep -q '^\[stage\] done'; then STAGED=1; break; fi
    if printf '%s\n' "$LOGS" | grep -q -E 'giving up|not retrying|Traceback|lists no files'; then
      echo "ERROR: the copy of the weights failed. The last lines of $WSVR:" >&2
      printf '%s\n' "$LOGS" | tail -15 >&2
      exit 1
    fi
    printf '%s\n' "$LOGS" | grep -E '^\[fetch\]' | tail -1 | sed 's/^/    /'
    sleep 15
  done
  [ "$STAGED" = 1 ] || { echo "ERROR: $WSVR had not finished after 60 minutes; read its logs" >&2; exit 1; }
  printf '%s\n' "$LOGS" | grep -E '^\[(stage|fetch)\] (done|no source|.*already staged)' | sed 's/^/    /'
  if printf '%s\n' "$LOGS" | grep -q '^\[stage\] no source'; then STAGED=0; fi
fi
if [ "$INFERENCE" = 0 ]; then
  echo "  skipped (--no-inference). Start it with: FLATCLAW_TENANT_CONF=$TENANT_CONF $ROOT/infra/scripts/inference-up.sh"
elif [ "$STAGED" = 0 ]; then
  echo "  skipped: the model folder $MODEL_DIR is not on the weights volume."
  echo "  Put it under /workspace/models/$MODEL_DIR on $WSVR, then run inference-up.sh."
else
  FLATCLAW_TENANT_CONF="$TENANT_CONF" "$ROOT/infra/scripts/inference-up.sh"
fi

say "done"
[ -z "$PORTAL_DNS" ] || echo "  Portal:    https://$PORTAL_DNS"
echo "  Admin:     $TENANT_ADMIN_EMAIL (password: the PORTAL_ADMIN_PASSWORD line of $TENANT_SECRETS_FILE)"
if [ -z "$TENANT_PORTAL_URL" ] && [ -n "$PORTAL_DNS" ]; then
  echo "  Add this line to $TENANT_CONF:  TENANT_PORTAL_URL=https://$PORTAL_DNS"
fi
echo "  The GPU bills while a model server pod is running. Stop it with inference-down.sh."
