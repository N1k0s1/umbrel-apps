#!/bin/bash
# Opens the app on a simulated iPhone, taps through it, and puts the pictures in a folder. Usage: run.sh <folder>
# Needs Xcode, an iPhone simulator, and server.mjs running. It is heavy, so it normally runs on GitHub.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; mkdir -p "$1"; out="$(cd "$1" && pwd)"; work="$(mktemp -d)"
phone="$(xcrun simctl list devices available -j | /usr/bin/python3 -c "import json,sys; print([d['udid'] for r, ds in sorted(json.load(sys.stdin)['devices'].items()) if 'iOS' in r for d in ds if d['name'].startswith('iPhone') and 'Max' not in d['name']][-1])")"
xcrun simctl boot "$phone" || true
"$here/../generate.sh"; echo "$(date +%T) building"
xcodebuild -quiet -project "$here/../LifeStore.xcodeproj" -target LifeStore -sdk iphonesimulator ARCHS=arm64 SYMROOT="$work/build" OBJROOT="$work/objects" CODE_SIGNING_ALLOWED=NO build
xcrun simctl bootstatus "$phone" >/dev/null
# A new phone covers its keyboard with a tip about sliding, the first time.
xcrun simctl spawn "$phone" defaults write com.apple.keyboard.preferences DidShowContinuousPathIntroduction -bool true
echo "$(date +%T) the phone is on"; xcrun simctl install "$phone" "$work/build/Release-iphonesimulator/LifeStore.app"
code=0; xcodebuild test -project "$here/Taps.xcodeproj" -scheme Taps -destination "id=$phone" -derivedDataPath "$work/taps" -resultBundlePath "$work/taps.xcresult" | grep --line-buffered -E "Waiting|Taps.swift:[0-9]+: error|Test Case|\*\* TEST|error:" || code=1
xcrun xcresulttool export attachments --path "$work/taps.xcresult" --output-path "$work/pictures" >/dev/null
/usr/bin/python3 - "$work/pictures" "$out" <<'PY'
import json, re, shutil, sys
for t in json.load(open(sys.argv[1] + '/manifest.json')):
    for a in t['attachments']:
        # The test's own pictures start with a number. The rest are Xcode's notes.
        m = re.match(r'(\d+ [a-z ]+)', a['suggestedHumanReadableName'])
        if m: shutil.copy(f"{sys.argv[1]}/{a['exportedFileName']}", f"{sys.argv[2]}/{m[1].strip()}.png")
PY
exit "$code"
