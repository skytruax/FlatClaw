# shellcheck shell=bash
# infra/scripts/lib/tenant.sh: which deployment the infra scripts act on.
#
# Source it from a bash script after setting ROOT to the repository root:
#
#   ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
#   source "$ROOT/infra/scripts/lib/tenant.sh"
#
# It reads the tenant file (plain NAME=value lines, no secrets; start from
# infra/control/tenant.conf.example):
#
#   $FLATCLAW_TENANT_CONF, or infra/tenant/tenant.conf
#
# then loads the Northflank helper and proves the sign-in can see that project,
# so a script never acts on a project it was not pointed at. After it returns,
# the TENANT_* names below are set and nf_api / nf_service_* are ready.

TENANT_CONF="${FLATCLAW_TENANT_CONF:-$ROOT/infra/tenant/tenant.conf}"
if [ ! -f "$TENANT_CONF" ]; then
  {
    echo "ERROR: no tenant file at $TENANT_CONF."
    echo "  Copy infra/control/tenant.conf.example to infra/tenant/tenant.conf and fill it in,"
    echo "  or point FLATCLAW_TENANT_CONF at one."
  } >&2
  exit 1
fi
# shellcheck disable=SC1090
source "$TENANT_CONF"

: "${TENANT_PROJECT:?TENANT_PROJECT is not set in $TENANT_CONF}"
TENANT_CONTROL_SERVICE="${TENANT_CONTROL_SERVICE:-control}"
TENANT_CONTROL_BRANCH="${TENANT_CONTROL_BRANCH:-main}"
TENANT_CONTROL_DOCKERFILE="${TENANT_CONTROL_DOCKERFILE:-/infra/control/Dockerfile}"
TENANT_INFERENCE_SERVICE="${TENANT_INFERENCE_SERVICE:-inference}"
TENANT_WEIGHTS_SERVICE="${TENANT_WEIGHTS_SERVICE:-weights-server}"
TENANT_GPU_PLAN="${TENANT_GPU_PLAN:-nf-gpu-h100-80-1g}"
TENANT_GPU_TYPE="${TENANT_GPU_TYPE:-h100-80}"
TENANT_MODEL_ID="${TENANT_MODEL_ID:-gemma-4-31b-it}"
TENANT_MODEL_DIR="${TENANT_MODEL_DIR:-gemma-4-31B-it}"
TENANT_PORTAL_URL="${TENANT_PORTAL_URL:-}"

# The API token is optional (the Northflank CLI's sign-in is the fallback). Only
# that one line is read from .env.local: nothing else in the file is exported.
if [ -z "${NORTHFLANK_API_TOKEN:-}" ] && [ -f "$ROOT/.env.local" ]; then
  NORTHFLANK_API_TOKEN="$(sed -n 's/^NORTHFLANK_API_TOKEN=//p' "$ROOT/.env.local" | tail -n 1)"
fi

# shellcheck source=northflank.sh
source "$ROOT/infra/scripts/lib/northflank.sh"
nf_auth "$TENANT_PROJECT"
