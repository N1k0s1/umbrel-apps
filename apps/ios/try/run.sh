#!/bin/bash
# Opens the app on a simulated iPhone, taps through it, and puts the pictures in a folder. Usage: run.sh <folder>
# Needs Xcode, an iPhone simulator, and server.mjs running. It is heavy, so it normally runs on GitHub.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; mkdir -p "$1"; out="$(cd "$1" && pwd)"; work="$(mktemp -d)"
say() { echo "$(date +%T) $*, load $(sysctl -n vm.loadavg | cut -d' ' -f2)"; }
phone="$(xcrun simctl list devices available -j | /usr/bin/python3 -c "import json,sys; print([d['udid'] for r, ds in sorted(json.load(sys.stdin)['devices'].items()) if 'iOS' in r for d in ds if d['name'].startswith('iPhone') and 'Max' not in d['name']][-1])")"
taps=(-project "$here/Taps.xcodeproj" -scheme Taps -destination "id=$phone" -derivedDataPath "$work/taps")

# Everything is built before the phone starts, because starting one takes all the machine has.
"$here/../generate.sh"; say "building"
xcodebuild -quiet -project "$here/../LifeStore.xcodeproj" -target LifeStore -sdk iphonesimulator ARCHS=arm64 SYMROOT="$work/build" OBJROOT="$work/objects" CODE_SIGNING_ALLOWED=NO build
xcodebuild -quiet build-for-testing "${taps[@]}"

say "starting the phone"; xcrun simctl boot "$phone" || true; xcrun simctl bootstatus "$phone" >/dev/null
# A new phone covers its keyboard with a tip about sliding, the first time.
xcrun simctl spawn "$phone" defaults write com.apple.keyboard.preferences DidShowContinuousPathIntroduction -bool true
xcrun simctl install "$phone" "$work/build/Release-iphonesimulator/LifeStore.app"
say "letting it settle"; for _ in $(seq 24); do [ "$(sysctl -n vm.loadavg | cut -d' ' -f2 | cut -d. -f1)" -lt 12 ] && break; sleep 10; done
# The first launch on a new phone is slow, so it is done once here, where being slow is not a failure.
for _ in 1 2 3; do say "first launch"; ( xcrun simctl launch "$phone" store.life.phone & p=$!; ( sleep 90; kill "$p" 2>/dev/null ) & wait "$p" ) && break; sleep 10; done
sleep 5; xcrun simctl terminate "$phone" store.life.phone || true

say "tapping"; code=0
xcodebuild test-without-building "${taps[@]}" -resultBundlePath "$work/taps.xcresult" | grep --line-buffered -E "Waiting|Taps.swift:[0-9]+: error|Test Case|\*\* TEST|error:" || code=1
xcrun xcresulttool export attachments --path "$work/taps.xcresult" --output-path "$work/pictures" >/dev/null
/usr/bin/python3 - "$work/pictures" "$out" <<'PY'
import json, re, shutil, sys
for t in json.load(open(sys.argv[1] + '/manifest.json')):
    for a in t['attachments']:
        # The test's own pictures start with a number. The rest are Xcode's notes, and the one worth keeping says what was on the screen.
        if a['suggestedHumanReadableName'].startswith('App UI hierarchy'): shutil.copy(f"{sys.argv[1]}/{a['exportedFileName']}", f"{sys.argv[2]}/0 what was there.txt")
        m = re.match(r'(\d+ [a-z ]+)', a['suggestedHumanReadableName'])
        if m: shutil.copy(f"{sys.argv[1]}/{a['exportedFileName']}", f"{sys.argv[2]}/{m[1].strip()}.png")
PY
[ "$code" = 0 ] || xcrun simctl spawn "$phone" log show --last 10m --style compact --predicate 'subsystem == "store.life"' | tail -40
exit "$code"
