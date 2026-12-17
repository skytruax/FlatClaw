#!/bin/bash
set -euo pipefail
set +x
export LC_ALL=C
[[ $(uname -s) == Darwin && ${RUNNER_ENVIRONMENT:-} == github-hosted ]]
[[ ${GITHUB_EVENT_NAME:-} == workflow_dispatch && ${GITHUB_REF_PROTECTED:-} == true ]]
: "${APPLE_P12_BASE64:?}" "${APPLE_P12_PASSWORD:?}" "${APPLE_API_KEY_BASE64:?}"
[[ ${APPLE_TEAM_ID:?} =~ ^[A-Z0-9]{10}$ && ${APPLE_API_KEY_ID:?} =~ ^[A-Z0-9]{10}$ ]]
[[ ${APPLE_API_ISSUER:?} =~ ^[[:xdigit:]]{8}(-[[:xdigit:]]{4}){3}-[[:xdigit:]]{12}$ ]]

work=$(mktemp -d "$RUNNER_TEMP/flatcoworker.XXXXXXXX")
keychain="$work/signing.keychain-db"
mount="$work/mounted"
cleanup() {
  if [[ -f $keychain ]]; then security delete-keychain "$keychain"; fi
  if [[ -d $mount/FlatCoworker.app ]]; then hdiutil detach "$mount"; fi
  rm -rf "$work"
}
trap cleanup EXIT

# Keep both private keys out of the source tree, builder environment and smoke test.
(umask 077; printf '%s' "$APPLE_P12_BASE64" | base64 -D > "$work/cert.p12")
api_key=$APPLE_API_KEY_BASE64
password=$APPLE_P12_PASSWORD
unset APPLE_P12_BASE64 APPLE_P12_PASSWORD APPLE_API_KEY_BASE64
unlock=$(openssl rand -hex 32)
login=$(security default-keychain -d user | cut -d '"' -f2)
security create-keychain -p "$unlock" "$keychain"
security set-keychain-settings -lut 5400 "$keychain"
security unlock-keychain -p "$unlock" "$keychain"
security list-keychains -d user -s "$keychain" "$login"
security import "$work/cert.p12" -k "$keychain" -P "$password" -T /usr/bin/codesign
security set-key-partition-list -S apple-tool:,apple: -s -k "$unlock" "$keychain" >/dev/null
unset unlock password
rm "$work/cert.p12"
identity=$(security find-identity -v -p codesigning "$keychain" | awk -v team="$APPLE_TEAM_ID" \
  '/"Developer ID Application: / && index($0, "(" team ")\"") { print $2 }')
[[ $identity =~ ^[0-9A-F]{40}$ ]] || { echo 'Expected one Developer ID Application identity for the configured team' >&2; exit 1; }

verify_signature() {
  local details
  codesign --verify --strict --deep --verbose=2 "$1"
  details=$(codesign --display --verbose=4 "$1" 2>&1)
  grep -Fxq "TeamIdentifier=$APPLE_TEAM_ID" <<< "$details"
  grep -Eq '^Authority=Developer ID Application: ' <<< "$details"
  grep -Eq '^Timestamp=.+' <<< "$details"
  if [[ $1 == *.app ]]; then
    grep -Eq 'flags=.*\(.*runtime.*\)' <<< "$details"
    grep -Fxq 'Identifier=com.flatclaw.flatcoworker' <<< "$details"
  fi
}

notarize() {
  local status
  status=$(xcrun notarytool submit "$1" --wait --timeout 30m --output-format json \
    --key "$work/key.p8" --key-id "$APPLE_API_KEY_ID" --issuer "$APPLE_API_ISSUER" | plutil -extract status raw -o - -)
  [[ $status == Accepted ]] || { echo "Notarization status: $status" >&2; exit 1; }
  xcrun stapler staple "$2"
  xcrun stapler validate "$2"
  verify_signature "$2"
}

CSC_KEYCHAIN="$keychain" CSC_NAME="$identity" node signing/build.mjs
app=dist/mac/FlatCoworker.app
if [[ $ARCH == arm64 ]]; then app=dist/mac-arm64/FlatCoworker.app; fi
verify_signature "$app"
(umask 077; printf '%s' "$api_key" | base64 -D > "$work/key.p8")
unset api_key
ditto -c -k --keepParent "$app" "$work/app.zip"
notarize "$work/app.zip" "$app"
spctl --assess --type execute --verbose=4 "$app"

dmg="dist/$INSTALLER"
mkdir "$work/disk"
ditto "$app" "$work/disk/FlatCoworker.app"
ln -s /Applications "$work/disk/Applications"
hdiutil create -volname FlatCoworker -srcfolder "$work/disk" -format UDZO "$dmg"
codesign --sign "$identity" --keychain "$keychain" --timestamp "$dmg"
security delete-keychain "$keychain"
notarize "$dmg" "$dmg"
rm "$work/key.p8"
spctl --assess --type open --context context:primary-signature --verbose=4 "$dmg"

digest=$(shasum -a 256 "$dmg" | cut -d ' ' -f1)
hdiutil attach -readonly -nobrowse -mountpoint "$mount" "$dmg"
app="$mount/FlatCoworker.app"
verify_signature "$app"
xcrun stapler validate "$app"
spctl --assess --type execute --verbose=4 "$app"
COWORKER_EXE="$app/Contents/MacOS/FlatCoworker" node --test test/desktop.mjs
hdiutil detach "$mount"
[[ $(shasum -a 256 "$dmg" | cut -d ' ' -f1) == "$digest" ]]
printf '%s\n' "$digest" > "$dmg.sha256"
