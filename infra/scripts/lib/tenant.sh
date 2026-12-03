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
#
# provision-tenant.sh creates the project, so it sets TENANT_SKIP_PROJECT_CHECK=1
# before sourcing this file: the sign-in is then checked without the project.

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

# The repository the tenant file sits in. A ref given to control-deploy.sh is
# resolved there, so one clone's scripts can act on another clone's tenant.
if TENANT_CONF_ROOT="$(git -C "$(dirname "$TENANT_CONF")" rev-parse --show-toplevel 2>/dev/null)"; then :; else TENANT_CONF_ROOT="$ROOT"; fi

# Read only by provision-tenant.sh, which creates what the names above point at.
TENANT_REGION="${TENANT_REGION:-us-central}"
TENANT_REPO_URL="${TENANT_REPO_URL:-}"
TENANT_REPO_ACCOUNT="${TENANT_REPO_ACCOUNT:-}"
TENANT_CONTROL_PLAN="${TENANT_CONTROL_PLAN:-nf-compute-200-8}"
TENANT_CONTROL_BUILD_PLAN="${TENANT_CONTROL_BUILD_PLAN:-nf-compute-400-16}"
TENANT_DATA_VOLUME="${TENANT_DATA_VOLUME:-${TENANT_PROJECT}-data}"
TENANT_DATA_VOLUME_MB="${TENANT_DATA_VOLUME_MB:-20480}"
TENANT_WEIGHTS_PLAN="${TENANT_WEIGHTS_PLAN:-nf-compute-200}"
TENANT_WEIGHTS_VOLUME="${TENANT_WEIGHTS_VOLUME:-model-weights}"
TENANT_WEIGHTS_VOLUME_MB="${TENANT_WEIGHTS_VOLUME_MB:-204800}"
TENANT_WEIGHTS_SOURCE="${TENANT_WEIGHTS_SOURCE:-}"
TENANT_ADMIN_EMAIL="${TENANT_ADMIN_EMAIL:-}"
TENANT_SEED_USERS="${TENANT_SEED_USERS:-}"
TENANT_SECRETS_FILE="${TENANT_SECRETS_FILE:-.env.$TENANT_PROJECT}"
# A relative path is taken from the root of the tenant file's repository.
case "$TENANT_SECRETS_FILE" in /*) ;; *) TENANT_SECRETS_FILE="$TENANT_CONF_ROOT/$TENANT_SECRETS_FILE" ;; esac

# The API token is optional (the Northflank CLI's sign-in is the fallback). Only
# that one line is read from .env.local: nothing else in the file is exported.
if [ -z "${NORTHFLANK_API_TOKEN:-}" ] && [ -f "$ROOT/.env.local" ]; then
  NORTHFLANK_API_TOKEN="$(sed -n 's/^NORTHFLANK_API_TOKEN=//p' "$ROOT/.env.local" | tail -n 1)"
fi

# shellcheck source=northflank.sh
source "$ROOT/infra/scripts/lib/northflank.sh"
if [ "${TENANT_SKIP_PROJECT_CHECK:-0}" = "1" ]; then nf_auth; else nf_auth "$TENANT_PROJECT"; fi
