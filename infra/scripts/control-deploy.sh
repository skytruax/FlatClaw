#!/usr/bin/env bash
# control-deploy.sh: build one commit and roll it out on a tenant's control service.
#
# The control service's CI is off on purpose (a push builds nothing), so a
# rollout is: make sure the service builds from the branch and Dockerfile the
# tenant file names, start a build for the commit, point the deployment at that
# build, wait for the rollout. This script does all four.
#
#   ./infra/scripts/control-deploy.sh <sha-or-ref> [--instances N]
#
# Which project and service: infra/tenant/tenant.conf (or $FLATCLAW_TENANT_CONF).
# The ref is resolved in the repository that holds the tenant file, and the
# commit must already be on the remote the service builds from.
# A rollout restarts the control service and aborts runs in flight.
# For an OpenClaw version change, back up the data volume first: the state
# migration on the first boot is one-way (infra/control/README.md).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
REF="${1:?usage: control-deploy.sh <sha-or-ref> [--instances N]}"
INSTANCES=""; [ "${2:-}" = "--instances" ] && INSTANCES="${3:?--instances needs a number}"
# shellcheck source=lib/tenant.sh
source "$ROOT/infra/scripts/lib/tenant.sh"
SHA=$(git -C "$TENANT_CONF_ROOT" rev-parse --verify "$REF^{commit}")
PROJECT="$TENANT_PROJECT"; SVC="$TENANT_CONTROL_SERVICE"; BRANCH="$TENANT_CONTROL_BRANCH"; DOCKERFILE="$TENANT_CONTROL_DOCKERFILE"

say() { printf '\n\033[36m[control-deploy] %s\033[0m\n' "$*"; }
jqpy() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }

say "1/4 source settings of $PROJECT/$SVC"
CUR="$(nf_api GET "/projects/$PROJECT/services/$SVC")"
CUR_BRANCH="$(printf '%s' "$CUR" | jqpy '(d["data"].get("vcsData") or {}).get("projectBranch","")')"
CUR_DOCKERFILE="$(printf '%s' "$CUR" | jqpy '((d["data"].get("buildSettings") or {}).get("dockerfile") or {}).get("dockerFilePath","")')"
PATCH=""
[ "$CUR_BRANCH" = "$BRANCH" ] || PATCH="\"vcsData\":{\"projectBranch\":\"$BRANCH\"}"
if [ "$CUR_DOCKERFILE" != "$DOCKERFILE" ]; then
  PATCH="${PATCH:+$PATCH,}\"buildSettings\":{\"dockerfile\":{\"dockerFilePath\":\"$DOCKERFILE\",\"dockerWorkDir\":\"/\"}}"
fi
if [ -n "$PATCH" ]; then
  nf_api PATCH "/projects/$PROJECT/services/combined/$SVC" "{$PATCH}" >/dev/null
  echo "  was branch=$CUR_BRANCH dockerfile=$CUR_DOCKERFILE; now branch=$BRANCH dockerfile=$DOCKERFILE"
else
  echo "  branch=$BRANCH dockerfile=$DOCKERFILE (unchanged)"
fi

say "2/4 start a build of $SHA"
BUILD_ID=$(nf_api POST "/projects/$PROJECT/services/$SVC/build" "{\"sha\":\"$SHA\"}" | jqpy 'd["data"]["id"]')
echo "  build $BUILD_ID"
STATUS="UNKNOWN"
for i in $(seq 1 180); do
  STATUS=$(nf_api GET "/projects/$PROJECT/services/$SVC/build?perPage=10" | jqpy "next((b['status'] for b in d['data']['builds'] if b['id']=='$BUILD_ID'), 'UNKNOWN')")
  case "$STATUS" in
    SUCCESS) echo "  build succeeded"; break ;;
    FAILURE|FAILED|ABORTED|CANCELLED|CRASHED) echo "  build $STATUS (read its log in the Northflank UI: $PROJECT, $SVC, Builds)"; exit 1 ;;
    *) printf '  %s… (%ds)\r' "$STATUS" $((i*10)); sleep 10 ;;
  esac
done
[ "$STATUS" = "SUCCESS" ] || { echo "  build did not finish in 30 min (last status $STATUS)"; exit 1; }

say "3/4 deploy build $SHA"
nf_api POST "/projects/$PROJECT/services/$SVC/deployment" "{\"internal\":{\"id\":\"$SVC\",\"branch\":\"$BRANCH\",\"buildSHA\":\"$SHA\"}}" >/dev/null
if [ -n "$INSTANCES" ]; then
  nf_api POST "/projects/$PROJECT/services/$SVC/scale" "{\"instances\":$INSTANCES}" >/dev/null
  echo "  instances=$INSTANCES"
fi

say "4/4 wait for the rollout"
ROLLED=0
for i in $(seq 1 120); do
  S=$(nf_api GET "/projects/$PROJECT/services/$SVC" | jqpy "(d['data'].get('deployment',{}).get('internal',{}).get('deployedSHA',''), (d['data'].get('status',{}).get('deployment') or {}).get('status',''))")
  echo "  $S"
  case "$S" in *"'$SHA'"*COMPLETED*|*"'$SHA'"*RUNNING*) ROLLED=1; break ;; esac
  sleep 15
done
[ "$ROLLED" = 1 ] || { echo "  the rollout did not complete in 30 min; check the service in the Northflank UI"; exit 1; }
echo "  rolled out. Watch the control logs for: state migration (after an OpenClaw change), gateway up, portal up."
[ -z "$TENANT_PORTAL_URL" ] || echo "  portal: $TENANT_PORTAL_URL"
