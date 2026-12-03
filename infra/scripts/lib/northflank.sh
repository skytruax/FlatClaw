# shellcheck shell=bash
# infra/scripts/lib/northflank.sh: one way for the infra scripts to reach the Northflank API.
#
# Source it from a bash script, then:
#
#   nf_auth [PROJECT]             Find a credential that works, once. With PROJECT it also proves
#                                 the credential can see that project, which catches a sign-in
#                                 to the wrong team before anything is changed. Call it in the
#                                 script body (not inside $(...)): when nothing works it prints
#                                 what it tried and exits 1.
#   nf_api METHOD PATH [JSON]     Call https://api.northflank.com/v1PATH and print the response
#                                 body. An HTTP error prints "METHOD PATH -> HTTP nnn: body" on
#                                 stderr and returns 1, so `set -e` stops the script unless the
#                                 caller handles that call on purpose.
#   nf_api_code METHOD PATH [JSON]  Print only the HTTP status. For "does it exist" checks.
#
# Credential, in this order:
#   1. NORTHFLANK_API_TOKEN (environment or .env.local), when the API accepts it;
#   2. the Northflank CLI's saved sign-in (`northflank login`): the context named by
#      NORTHFLANK_CONTEXT, otherwise the CLI's current context.
#
# The token stays in this shell's memory. It is never printed, exported, written to disk or put
# on a command line (curl reads the header and the request body from file descriptors, so
# neither shows up in `ps`).

NF_API_BASE="${NORTHFLANK_API_BASE:-https://api.northflank.com/v1}"
_NF_TOKEN=""
_NF_SOURCE=""
_NF_PROJECT_CHECKED=""

# The token of the chosen CLI context, or nothing when there is no such sign-in.
_nf_cli_token() {
  python3 - "${NORTHFLANK_CONTEXT:-}" <<'PY'
import json, os, sys
path = os.path.expanduser("~/.northflank/config.json")
if not os.path.exists(path):
    sys.exit(0)
with open(path) as f:
    cfg = json.load(f)
want = sys.argv[1] or cfg.get("current") or ""
for ctx in cfg.get("contexts", []):
    if ctx.get("name") == want and ctx.get("token"):
        sys.stdout.write(ctx["token"])
        break
PY
}

# _nf_curl TOKEN METHOD PATH [JSON] -> "<body>\n<http status>"
_nf_curl() {
  local token="$1" method="$2" path="$3" data="${4:-}"
  if [ -n "$data" ]; then
    printf '%s' "$data" | curl -sS --max-time "${NF_API_TIMEOUT:-60}" -w '\n%{http_code}' -X "$method" \
      -H @<(printf 'Authorization: Bearer %s\n' "$token") -H 'Content-Type: application/json' \
      --data-binary @- "$NF_API_BASE$path"
  else
    curl -sS --max-time "${NF_API_TIMEOUT:-60}" -w '\n%{http_code}' -X "$method" \
      -H @<(printf 'Authorization: Bearer %s\n' "$token") "$NF_API_BASE$path"
  fi
}

# The HTTP status a given token gets for one GET, or "000" with curl's own message on stderr.
_nf_probe() {
  local resp
  resp="$(_nf_curl "$1" GET "$2")" || { echo "000"; return 0; }
  echo "${resp##*$'\n'}"
}

nf_auth() {
  local project="${1:-}" probe code cli tried=""
  if [ -n "$_NF_TOKEN" ] && { [ -z "$project" ] || [ "$_NF_PROJECT_CHECKED" = "$project" ]; }; then
    return 0
  fi
  probe="/projects${project:+/$project}"
  if [ -n "${NORTHFLANK_API_TOKEN:-}" ]; then
    code="$(_nf_probe "$NORTHFLANK_API_TOKEN" "$probe")"
    if [ "$code" = "200" ]; then
      _NF_TOKEN="$NORTHFLANK_API_TOKEN"; _NF_SOURCE="NORTHFLANK_API_TOKEN"; _NF_PROJECT_CHECKED="$project"
      return 0
    fi
    tried="NORTHFLANK_API_TOKEN answered HTTP $code"
  else
    tried="NORTHFLANK_API_TOKEN is not set"
  fi
  cli="$(_nf_cli_token)"
  if [ -n "$cli" ]; then
    code="$(_nf_probe "$cli" "$probe")"
    if [ "$code" = "200" ]; then
      _NF_TOKEN="$cli"; _NF_SOURCE="the Northflank CLI sign-in"; _NF_PROJECT_CHECKED="$project"
      return 0
    fi
    tried="$tried; the CLI sign-in${NORTHFLANK_CONTEXT:+ ($NORTHFLANK_CONTEXT)} answered HTTP $code"
  else
    tried="$tried; no CLI sign-in${NORTHFLANK_CONTEXT:+ named $NORTHFLANK_CONTEXT} was found"
  fi
  {
    echo "ERROR: no Northflank credential works${project:+ for project \"$project\"}: $tried."
    echo "  401 = expired or revoked. 403 or 404 = signed in to a team that cannot see this project."
    echo "  Fix: put a valid NORTHFLANK_API_TOKEN in .env.local, or run: northflank login"
  } >&2
  exit 1
}

# Which credential nf_auth settled on, for a script's opening line. Never the token itself.
nf_auth_source() { printf '%s' "${_NF_SOURCE:-none yet}"; }

nf_api() {
  local method="$1" path="$2" data="${3:-}" resp code body attempt
  [ -n "$_NF_TOKEN" ] || nf_auth
  for attempt in 1 2 3; do
    if resp="$(_nf_curl "$_NF_TOKEN" "$method" "$path" "$data")"; then
      code="${resp##*$'\n'}"; body="${resp%$'\n'*}"
    else
      code="000"; body="curl could not complete the request (its message is above)"
    fi
    # A read is safe to repeat when the API is busy or briefly unreachable. A write is not.
    case "$method:$code" in
      GET:000|GET:429|GET:502|GET:503|GET:504) [ "$attempt" -lt 3 ] && { sleep $((attempt * 3)); continue; } ;;
    esac
    break
  done
  if [ "$code" -ge 200 ] 2>/dev/null && [ "$code" -lt 300 ]; then
    printf '%s\n' "$body"
    return 0
  fi
  echo "northflank: $method $path -> HTTP $code: $(printf '%s' "$body" | head -c 500)" >&2
  if [ "$code" = "401" ]; then
    echo "  The credential ($_NF_SOURCE) stopped working. Sign in again (northflank login) or replace NORTHFLANK_API_TOKEN." >&2
  fi
  return 1
}

nf_api_code() {
  local resp
  [ -n "$_NF_TOKEN" ] || nf_auth
  resp="$(_nf_curl "$_NF_TOKEN" "$1" "$2" "${3:-}")" || { echo "000"; return 0; }
  echo "${resp##*$'\n'}"
}

# How many instances a service is set to run. A paused service reads 0: the API has no
# separate "paused" field.
nf_service_instances() {  # PROJECT SERVICE
  nf_api GET "/projects/$1/services/$2" \
    | python3 -c 'import json, sys; print(json.load(sys.stdin)["data"]["deployment"]["instances"])'
}

# Start a service that is at zero instances. One that is already running is left alone, so a
# second call changes nothing and nothing has to be ignored.
# A service reaches zero either by a pause or by a scale to zero, and the API does not say
# which. Resume answers 409 "not paused" for the second kind: that one answer means "scale it
# instead". Any other failure stops the caller. The result is read back to be sure.
nf_service_resume() {  # PROJECT SERVICE [INSTANCES]
  local n code want="${3:-1}"
  n="$(nf_service_instances "$1" "$2")"
  if [ "$n" != "0" ]; then
    echo "  $2: already at $n instance(s)"
    return 0
  fi
  code="$(nf_api_code POST "/projects/$1/services/$2/resume" "{\"instances\":$want}")"
  case "$code" in
    2??) ;;
    409) nf_api POST "/projects/$1/services/$2/scale" "{\"instances\":$want}" >/dev/null ;;
    *) echo "ERROR: resume of $2 in $1 answered HTTP $code" >&2; return 1 ;;
  esac
  n="$(nf_service_instances "$1" "$2")"
  if [ "$n" = "0" ]; then
    echo "ERROR: $2 in $1 is still at 0 instances after resume (HTTP $code)" >&2
    return 1
  fi
  echo "  $2: started ($n instance(s))"
}

# The newest lines of a service's runtime log, oldest first, one line each, without the
# container runtime's own prefix ("<time> stdout F ").
nf_service_logs() {  # PROJECT SERVICE [LINES]
  nf_api GET "/projects/$1/services/$2/logs?lineLimit=${3:-100}" | python3 -c '
import json, sys
rows = json.load(sys.stdin).get("data") or []
for row in sorted(rows, key=lambda r: r.get("unixTs", "")):
    line = row.get("log", "")
    parts = line.split(" ", 3)
    print(parts[3] if len(parts) == 4 and parts[1] in ("stdout", "stderr") else line)'
}

# Stop a running service (billing for its plan stops). One already at zero is left alone.
nf_service_pause() {  # PROJECT SERVICE
  local n
  n="$(nf_service_instances "$1" "$2")"
  if [ "$n" = "0" ]; then
    echo "  $2: already at 0 instances"
  else
    nf_api POST "/projects/$1/services/$2/pause" '{}' >/dev/null
    echo "  $2: paused"
  fi
}
