#!/usr/bin/env bash
# inference-down.sh: stop a tenant's model server, which stops the GPU billing.
#
# Pauses the inference service and the weights server (the weights server is
# only needed while the model server boots). The control service stays up:
# sign-in, settings and connections keep working, agent turns do not until
# inference-up.sh has run again. The provider settings in the gateway are left
# as they are, so the next start needs no reconfiguration.
#
#   ./infra/scripts/inference-down.sh
#
# Which project and services: infra/tenant/tenant.conf (or $FLATCLAW_TENANT_CONF).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=lib/tenant.sh
source "$ROOT/infra/scripts/lib/tenant.sh"

say() { printf '\n\033[36m[inference-down] %s\033[0m\n' "$*"; }

say "pausing $TENANT_INFERENCE_SERVICE in $TENANT_PROJECT (GPU billing stops now)"
nf_service_pause "$TENANT_PROJECT" "$TENANT_INFERENCE_SERVICE"

say "pausing $TENANT_WEIGHTS_SERVICE in $TENANT_PROJECT"
nf_service_pause "$TENANT_PROJECT" "$TENANT_WEIGHTS_SERVICE"

say "done. The control service stays up; the GPU is down."
echo "  Start it again with: ./infra/scripts/inference-up.sh"
