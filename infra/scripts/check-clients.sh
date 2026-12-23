#!/usr/bin/env bash
# Run with bash from a checkout with flatcoworker dependencies installed.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
mode=${1:-quick}
case "$mode" in
  quick|linux|windows) ;;
  *) echo 'usage: bash infra/scripts/check-clients.sh [quick|linux|windows]' >&2; exit 2 ;;
esac

cd "$root/flatcode"
npm test
cd "$root/flatcoworker"
npm run build:ui
npm run test:core
if [[ $mode == quick ]]; then exit 0; fi

# Keep test executables separate from the app being used on this desktop.
export CARGO_TARGET_DIR="$PWD/src-tauri/target/local-checks"
if [[ $mode == linux ]]; then
  # Optional offline container adapter: sources at /work and Cargo in /work/src-tauri.
  if [[ -n ${CLIENT_LINUX_RUNNER:-} ]]; then
    runner=(bash "$CLIENT_LINUX_RUNNER")
    "${runner[@]}" cargo test --locked --quiet --target-dir target/local-checks
    "${runner[@]}" cargo build --release --locked --quiet --target-dir target/local-checks
    node verify-core.mjs "$CARGO_TARGET_DIR/release/flatcoworker"
    # The offline WebKit image provides Node but no npm. Use the same suite list.
    read -ra suite <<< "$(node -p 'require("./package.json").scripts["test:desktop"]')"
    timeout -k 10s 420s "${runner[@]}" xvfb env COWORKER_EXE=/work/src-tauri/target/local-checks/release/flatcoworker "${suite[@]}"
    exit 0
  fi
  cargo test --locked --manifest-path src-tauri/Cargo.toml
  cargo build --release --locked --manifest-path src-tauri/Cargo.toml
  export COWORKER_EXE="$CARGO_TARGET_DIR/release/flatcoworker"
  node verify-core.mjs "$COWORKER_EXE"
  timeout -k 10s 420s xvfb-run -a -s '-screen 0 1440x960x24' npm run test:desktop
  exit 0
fi

# Offline cross-link check, not a substitute for MSVC, WebView2 or installer tests.
mkdir -p "$CARGO_TARGET_DIR"
targets=(x86_64-pc-windows-gnullvm aarch64-pc-windows-gnullvm)
docker run --rm --pull=never --network=none --user "$(id -u):$(id -g)" \
  -e HOME=/tmp -e CARGO_NET_OFFLINE=true -e CARGO_HOME=/cargo -e CARGO_TARGET_DIR=/targets -e CARGO_BUILD_JOBS=4 \
  -e RC_x86_64_pc_windows_gnullvm=x86_64-w64-mingw32-windres \
  -e RC_aarch64_pc_windows_gnullvm=aarch64-w64-mingw32-windres \
  --mount "type=bind,src=$PWD/dist/rust-cargo,dst=/cargo,readonly" \
  --mount "type=bind,src=$root/flatcode/upstream.json,dst=/flatcode/upstream.json,readonly" \
  --mount "type=bind,src=$PWD/package.json,dst=/work/package.json,readonly" \
  --mount "type=bind,src=$PWD/out/native,dst=/work/out/native,readonly" \
  --mount "type=bind,src=$PWD/src-tauri,dst=/work/src-tauri,readonly" \
  --mount "type=bind,src=$CARGO_TARGET_DIR,dst=/targets" \
  --tmpfs "/work/src-tauri/gen:uid=$(id -u),gid=$(id -g),mode=0700" \
  -w /work/src-tauri flatcoworker-rust-local:cross \
  cargo build --locked --release --quiet --target "${targets[0]}" --target "${targets[1]}"
for target in "${targets[@]}"; do
  node verify-core.mjs "$CARGO_TARGET_DIR/$target/release/flatcoworker.exe"
done
