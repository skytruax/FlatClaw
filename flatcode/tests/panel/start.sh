#!/usr/bin/env bash
# start.sh <package.vsix> ...: inside the test container, installs the packages into a fresh VS Code and opens the sample project.
set -euo pipefail
rm -rf /work/* && mkdir -p /work/user/User /work/extensions && cp -r /tests/sample-project /work/project && cp /tests/settings.json /work/user/User/settings.json
# A connection this person has set up for themselves, to see what becomes of it. NEW=1: a person without any settings.
[ "${NEW:-}" ] || for d in ~/.config/kilo ~/.config/flatcode; do mkdir -p $d; echo '{"mcp":{"mine":{"type":"remote","url":"http://127.0.0.1:4200/mcp/mine","enabled":true}}}' > $d/kilo.json; done
# What a Kilo Code on the same computer may have left in the home folder. FlatCode must take none of it.
mkdir -p ~/.kilo ~/.config/Code/User/globalStorage/kilocode.kilo-code/settings
echo '{"mcp":{"of-kilo":{"type":"remote","url":"http://127.0.0.1:4200/mcp/kilo","enabled":true}}}' > ~/.kilo/kilo.json
echo '{"mcpServers":{"of-old-kilo":{"command":"true","args":[]}}}' > ~/.config/Code/User/globalStorage/kilocode.kilo-code/settings/mcp_settings.json
if [ "${SCENARIO:-}" != marketplace ]; then
  cd /work/project && git init -q -b main && git -c user.email=t@example.invalid -c user.name=T add -A && git -c user.email=t@example.invalid -c user.name=T commit -qm "Sample"
fi
# A saved workspace with two folders. The chat works in the first one, and Settings has no project of its own there.
open=(/work/project /work/project/src/total.js)
if [ "${SCENARIO:-}" = folders ]; then
  mkdir -p /work/second/docs && echo "# The second folder" > /work/second/docs/other.md
  echo '{ "folders": [{ "path": "project" }, { "path": "second" }] }' > /work/both.code-workspace
  open=(/work/both.code-workspace /work/project/src/total.js)
fi
for p in "$@"; do /opt/code/bin/code --no-sandbox --user-data-dir /work/user --extensions-dir /work/extensions --install-extension "$p" 2>&1 | grep -iE "success|fail|error" || { echo "could not install $p"; exit 1; }; done
if [ "${PACKAGED:-}" != 1 ]; then
  for d in /work/extensions/flatclaw.flatcode-*/flatcode; do [ -d "$d" ] && cp /panel/* "$d"/; done
fi
pgrep Xvfb >/dev/null || { Xvfb :99 -screen 0 1500x980x24 -nolisten tcp >/tmp/xvfb.log 2>&1 & sleep 1; }
export DISPLAY=:99
dbus-run-session -- /opt/code/code --no-sandbox --disable-gpu --user-data-dir /work/user --extensions-dir /work/extensions --remote-debugging-port=9222 --password-store=basic \
  --disable-updates --skip-welcome --skip-release-notes --window-size=1500,980 "${open[@]}" >/tmp/code.log 2>&1 &
for i in $(seq 60); do curl -sf http://127.0.0.1:9222/json/version >/dev/null && exit 0; sleep 1; done
echo "VS Code did not start"; tail -20 /tmp/code.log; exit 1
