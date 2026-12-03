#!/usr/bin/env bash
# inference-up.sh: bring up a tenant's model server, inside the project's network only.
#
# Gemma 4 31B-IT FP8 on one H100 (SGLang) by default, with NO public port: the
# control service reaches it over the project's internal network and nothing on
# the internet can. The model, its folder on the weights server and the GPU
# plan come from the tenant file.
#
# Weights are fetched again at every boot from the project's own weights
# server onto the pod's ephemeral disk (62.5 GB for the default model, about
# ten minutes). The GPU pod has no volume: Northflank rejects RWO volumes on GPU
# workloads. The fetch is infra/scripts/lib/fetch-folder.py, which retries: on a
# pod that has just been scheduled the weights server's name can fail to
# resolve for a while.
#
# When the service is up, the control service's PROD_INFERENCE_URL is pointed
# at it if it is not already (start-control.sh reconciles the provider on boot;
# a change to that variable redeploys the control service).
#
# Cost: the GPU bills while a pod is RUNNING (a queued or staging pod does
# not). Expect several minutes of staging before a pod is scheduled, sometimes
# much longer when no GPU node is free. Stop it with inference-down.sh.
#
#   ./infra/scripts/inference-up.sh
#
# Which project and services: infra/tenant/tenant.conf (or $FLATCLAW_TENANT_CONF).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=lib/tenant.sh
source "$ROOT/infra/scripts/lib/tenant.sh"
PROJECT="$TENANT_PROJECT"
INF_SVC="$TENANT_INFERENCE_SERVICE"
WSVR_SVC="$TENANT_WEIGHTS_SERVICE"
WSVR_URL="http://${WSVR_SVC}:80"          # reached over the project's internal network
GPU_PLAN="$TENANT_GPU_PLAN"
GPU_TYPE="$TENANT_GPU_TYPE"
MODEL_ID="$TENANT_MODEL_ID"
GEMMA_DIR="$TENANT_MODEL_DIR"
CONTROL_SVC="$TENANT_CONTROL_SERVICE"

say() { printf '\n\033[36m[inference-up] %s\033[0m\n' "$*"; }
api() { nf_api "$@"; }

say "1/4 start this project's weights server (the boot fetch source)"
nf_service_resume "$PROJECT" "$WSVR_SVC"

# The start command: fetch the weights, lift the 128k clamp in the model's
# config to its real 256k window, launch SGLang. It has to be in the CREATE
# payload: Northflank's service update accepts docker.customEntrypoint and does
# not persist it. So a new service is created with it, and an existing service
# is started as it is.
build_entrypoint_b64() {
  # Three pieces: a shell head, the fetch script as it is in this repository,
  # and a shell tail. Only the head and tail go through variable expansion.
  {
    cat <<HEAD
set -euo pipefail
mkdir -p /workspace/models/$GEMMA_DIR
python3 - "$WSVR_URL/$GEMMA_DIR/" /workspace/models/$GEMMA_DIR <<'PYFETCH'
HEAD
    cat "$ROOT/infra/scripts/lib/fetch-folder.py"
    cat <<TAIL
PYFETCH
python3 - <<'PYP'
import json,glob
for f in glob.glob("/workspace/models/$GEMMA_DIR/config.json"):
    c=json.load(open(f))
    for k in ("text_config","vision_config"):
        if k in c and isinstance(c[k],dict): c[k]["max_position_embeddings"]=262144
    c["max_position_embeddings"]=262144; json.dump(c,open(f,"w"))
PYP
echo "[launch] SGLang on :8000"
exec python3 -m sglang.launch_server --model-path /workspace/models/$GEMMA_DIR \
  --host 0.0.0.0 --port 8000 --context-length 262144 --tp 1 --quantization fp8 \
  --kv-cache-dtype fp8_e5m2 --served-model-name $MODEL_ID \
  --tool-call-parser gemma4 --reasoning-parser gemma4 --enable-metrics \
  --max-running-requests 1 --cuda-graph-max-bs-decode 1 --mem-fraction-static 0.92
TAIL
  } | base64 -w0
}

INF_CODE="$(nf_api_code GET "/projects/$PROJECT/services/$INF_SVC")"
case "$INF_CODE" in
  200|404) ;;
  *) echo "ERROR: could not read service $INF_SVC in $PROJECT (HTTP $INF_CODE)"; exit 1 ;;
esac
if [ "$INF_CODE" = "404" ]; then
  say "2/4 create the internal-only service $INF_SVC (start command baked in)"
  B64=$(build_entrypoint_b64)
  # NB: create endpoint is /services/deployment (POST /services 405s). GPU plan
  # needs the explicit gpu block; the H100 node needs >=512000MB ephemeral, and
  # that (like the entrypoint) must be in CREATE — a later PATCH won't apply it.
  CREATE_JSON="$(B64="$B64" python3 - "$PROJECT" "$INF_SVC" "$GPU_PLAN" "$GPU_TYPE" "$MODEL_ID" <<'PY'
import json, os, sys
project, svc, plan, gpu_type, model = sys.argv[1:6]
entry = "bash -c 'echo %s | base64 -d | bash'" % os.environ["B64"]
print(json.dumps({
  "name": svc,
  "description": f"{model} on SGLang. Internal only: the control service is the only client.",
  "billing": {"deploymentPlan": plan},
  "deployment": {
    "instances": 1,
    "external": {"registryProvider": "dockerhub", "privateImage": False, "imagePath": "lmsysorg/sglang:dev"},
    "gpu": {"enabled": True, "configuration": {"gpuType": gpu_type, "gpuCount": 1, "timesliced": False, "gpuProvider": "NVIDIA"}},
    "storage": {"ephemeralStorage": {"storageSize": 512000}, "shmSize": 239616},
    "docker": {"configType": "customEntrypoint", "customEntrypoint": entry},
  },
  "ports": [{"name": "http", "internalPort": 8000, "protocol": "HTTP", "public": False}],
}))
PY
)"
  api POST "/projects/$PROJECT/services/deployment" "$CREATE_JSON" >/dev/null
  echo "  created (internal only, start command baked in, instances=1)"
else
  say "2/4 $INF_SVC exists: start it (its stored start command is used as it is)"
  # Say where that stored command fetches the weights from. A service created
  # before this project had its own weights server keeps the old address, and
  # then depends on another project being up without anything showing it.
  STORED_FETCH="$(api GET "/projects/$PROJECT/services/$INF_SVC" | python3 -c '
import base64, json, re, sys
entry = (((json.load(sys.stdin)["data"].get("deployment") or {}).get("docker") or {}).get("customEntrypoint") or "")
m = re.search(r"echo (\S+) \| base64 -d", entry)
script = base64.b64decode(m.group(1)).decode("utf-8", "replace") if m else entry
# An older service fetches with wget; a newer one hands the address to the fetch script.
urls = re.findall(r"wget[^\n]*?\"(https?://[^\"\s]+)\"", script) or re.findall(r"python3 - \"(https?://[^\"\s]+)\"", script)
print(urls[0] if urls else "")
')"
  case "$STORED_FETCH" in
    "") echo "  (could not read a weights address out of the stored start command)" ;;
    "$WSVR_URL"/*) echo "  weights: $STORED_FETCH (this project's weights server)" ;;
    *) echo "  WARNING: the stored start command fetches weights from $STORED_FETCH"
       echo "           and not from this project's $WSVR_SVC. That address has to be up for $INF_SVC to boot."
       echo "           To fix it, delete $INF_SVC and run this script again: it is created with the right address." ;;
  esac
  nf_service_resume "$PROJECT" "$INF_SVC"
fi

say "3/4 point the control service at the internal inference address"
INTERNAL_URL="http://${INF_SVC}:8000/v1"
CUR=$(api GET "/projects/$PROJECT/services/$CONTROL_SVC/runtime-environment")
# Writing the runtime environment redeploys control (minutes of portal downtime
# while the gateway lease clears), so only write it when something changes.
if printf '%s' "$CUR" | python3 -c '
import sys,json
env=(json.load(sys.stdin).get("data") or {}).get("runtimeEnvironment") or {}
sys.exit(0 if env.get("PROD_INFERENCE_URL")=="'"$INTERNAL_URL"'" and env.get("PROD_MODEL_ID")=="'"$MODEL_ID"'" else 1)'; then
  echo "  $CONTROL_SVC already points at $INTERNAL_URL ($MODEL_ID); no redeploy"
else
  NEW=$(printf '%s' "$CUR" | python3 -c '
import sys,json
env=(json.load(sys.stdin).get("data") or {}).get("runtimeEnvironment") or {}
env["PROD_INFERENCE_URL"]="'"$INTERNAL_URL"'"; env["PROD_MODEL_ID"]="'"$MODEL_ID"'"
print(json.dumps({"runtimeEnvironment":env}))')
  api POST "/projects/$PROJECT/services/$CONTROL_SVC/runtime-environment" "$NEW" >/dev/null
  echo "  PROD_INFERENCE_URL=$INTERNAL_URL set on $CONTROL_SVC; it redeploys and reconciles the provider"
fi

say "4/4 done: the GPU service is starting"
echo "  Scheduling often takes several minutes (a queued pod does not bill)."
echo "  State:  northflank get service --projectId $PROJECT --serviceId $INF_SVC"
echo "  When a pod is running, from the control container:"
echo "    wget -qO- http://$INF_SVC:8000/v1/models   # lists $MODEL_ID"
echo "  then send a chat turn in the Portal. Stop it with: ./infra/scripts/inference-down.sh"
