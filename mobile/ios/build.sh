#!/usr/bin/env bash
set -euo pipefail
if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "iOS builds require macOS with Xcode. Use the repository's iOS Preview workflow from Windows." >&2
  exit 1
fi
project_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
mode="${1:-simulator}"
common=(-project "$project_dir/Lanlewa.xcodeproj" -scheme Lanlewa -derivedDataPath "$project_dir/build/DerivedData" CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO)
case "$mode" in
  simulator)
    xcodebuild "${common[@]}" -configuration Debug -destination 'generic/platform=iOS Simulator' build
    ;;
  archive)
    xcodebuild "${common[@]}" -configuration Release -destination 'generic/platform=iOS' \
      -archivePath "$project_dir/build/Lanlewa-unsigned.xcarchive" archive
    echo 'Unsigned archive only: Apple signing is required before installation on an iPhone.'
    ;;
  test)
    : "${IOS_SIMULATOR_ID:?Set IOS_SIMULATOR_ID to an available iPhone simulator UDID}"
    xcodebuild "${common[@]}" -configuration Debug -destination "platform=iOS Simulator,id=$IOS_SIMULATOR_ID" \
      -parallel-testing-enabled NO -resultBundlePath "$project_dir/build/UITests.xcresult" test
    ;;
  *) echo 'Usage: bash build.sh [simulator|archive|test]' >&2; exit 2 ;;
esac
