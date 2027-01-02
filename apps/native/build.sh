#!/bin/bash
# Builds Sauron for the iPhone or the Mac into a folder. Usage: build.sh iphone|mac <folder>. Needs Xcode.
# The iPhone one is unsigned, because SideStore signs it on the phone. The Mac one is signed for this Mac only.
set -euo pipefail
cmp "$(dirname "$0")/../../life-store/src/ui/when.js" "$(dirname "$0")/Sauron/when.js" || { echo "The app has an older when.js than the web pages. Copy life-store/src/ui/when.js over it."; exit 1; }
here="$(cd "$(dirname "$0")" && pwd)"; mkdir -p "$2"; out="$(cd "$2" && pwd)"; v="$(cat "$here/../VERSION")"; work="$(mktemp -d)"
make() { xcodebuild -quiet -project "$here/Sauron.xcodeproj" -target Sauron -configuration Release -sdk "$1" SYMROOT="$work/build" OBJROOT="$work/objects" MARKETING_VERSION="$v" CURRENT_PROJECT_VERSION="$v" CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" "${@:2}" build; }
case "$1" in
  iphone) make iphoneos; mkdir "$work/Payload"; cp -R "$work/build/Release-iphoneos/Sauron.app" "$work/Payload/"
    [ "$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$work/Payload/Sauron.app/Info.plist")" = "$v" ]; [ "$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$work/Payload/Sauron.app/Info.plist")" = store.life.phone ]
    rm -f "$out/Sauron.ipa"; (cd "$work" && zip -qry "$out/Sauron.ipa" Payload); echo "Built $out/Sauron.ipa" ;;
  mac) make macosx; codesign --force --sign - --identifier store.life.app "$work/build/Release/Sauron.app"; codesign --verify --strict "$work/build/Release/Sauron.app"; ditto "$work/build/Release/Sauron.app" "$out/Sauron.app"; echo "Built $out/Sauron.app" ;;
  *) echo "Usage: build.sh iphone|mac <folder>"; exit 1 ;;
esac
