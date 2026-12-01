#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
: "${DEVECO_SDK_HOME:?Set DEVECO_SDK_HOME to command-line-tools/sdk}"
command -v ohpm >/dev/null
command -v hvigorw >/dev/null
ohpm install --all
hvigorw assembleHap --mode module -p product=default -p module=entry@default -p buildMode=release --no-daemon
HAP=entry/build/default/outputs/default/entry-default-unsigned.hap
test -s "$HAP"
mkdir -p build/artifacts
cp "$HAP" build/artifacts/Lanlewa-harmony-0.1.0-UNSIGNED.hap
sha256sum build/artifacts/Lanlewa-harmony-0.1.0-UNSIGNED.hap > build/artifacts/SHA256SUMS.txt
printf '%s\n' 'UNSIGNED HAP: requires your Huawei signing certificate and device profile before installation.' \
  'Target: native HarmonyOS 5.0+ (API 12+). No HarmonyOS device/emulator runtime tests have been performed.' \
  > build/artifacts/READ-ME-FIRST.txt
