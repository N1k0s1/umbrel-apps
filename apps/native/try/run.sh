#!/bin/bash
# Goes through the app on a simulated iPhone, and puts the pictures in a folder. Usage: run.sh <folder>
# Needs Xcode, an iPhone simulator, and server.mjs running. ONLY=testMailAndCalendar runs just that one.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; mkdir -p "$1"; out="$(cd "$1" && pwd)"; work="${WORK:-$(mktemp -d)}"; mkdir -p "$work"
phone="${PHONE:-$(xcrun simctl list devices available -j | /usr/bin/python3 -c "import json,sys; print([d['udid'] for r, ds in sorted(json.load(sys.stdin)['devices'].items()) if 'iOS' in r for d in ds if d['name'].startswith('iPhone') and 'Max' not in d['name']][-1])")}"
taps=(-project "$here/Taps.xcodeproj" -scheme Taps -destination "id=$phone" -derivedDataPath "$work/taps")
xcodebuild -quiet -project "$here/../Sauron.xcodeproj" -target Sauron -configuration Release -sdk iphonesimulator ARCHS=arm64 SYMROOT="$work/build" OBJROOT="$work/objects" CODE_SIGN_IDENTITY=- SWIFT_OPTIMIZATION_LEVEL=-Onone build &
xcodebuild -quiet build-for-testing "${taps[@]}" & wait %1; wait %2
xcrun simctl boot "$phone" 2>/dev/null || true; xcrun simctl bootstatus "$phone" >/dev/null
xcrun simctl spawn "$phone" defaults write com.apple.keyboard.preferences DidShowContinuousPathIntroduction -bool true
xcrun simctl uninstall "$phone" store.life.phone || true; xcrun simctl install "$phone" "$work/build/Release-iphonesimulator/Sauron.app"
code=0; rm -rf "$work/taps.xcresult" "$work/pictures"
xcodebuild test-without-building "${taps[@]}" ${ONLY:+"-only-testing:Taps/Taps/$ONLY"} -resultBundlePath "$work/taps.xcresult" > "$work/taps.log" 2>&1 || code=1
grep -E "Taps.swift:[0-9]+: error|Test Case|\*\* TEST|error:" "$work/taps.log" || true
[ -z "${GITHUB_ACTIONS:-}" ] || grep -E "Taps.swift:[0-9]+: error" "$work/taps.log" | sed 's/^/::error::/' | head -5 || true
xcrun xcresulttool export attachments --path "$work/taps.xcresult" --output-path "$work/pictures" >/dev/null
/usr/bin/python3 - "$work/pictures" "$out" <<'PY'
import json, re, shutil, sys
for t in json.load(open(sys.argv[1] + '/manifest.json')):
    for a in t['attachments']:
        m = re.match(r'(\d+ [a-z ]+)', a['suggestedHumanReadableName'])
        if m: shutil.copy(f"{sys.argv[1]}/{a['exportedFileName']}", f"{sys.argv[2]}/{m[1].strip()}.png")
PY
exit "$code"
