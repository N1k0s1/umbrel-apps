#!/bin/bash
# Builds an unsigned "LifeStore.ipa" into a folder. Usage: build.sh <folder>
# Needs Xcode, so it normally runs on GitHub. SideStore signs the result on the phone.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; mkdir -p "$1"; out="$(cd "$1" && pwd)"; v="$(cat "$here/../VERSION")"; work="$(mktemp -d)"
"$here/generate.sh"
xcodebuild -project "$here/LifeStore.xcodeproj" -target LifeStore -configuration Release -sdk iphoneos \
  SYMROOT="$work/build" OBJROOT="$work/objects" MARKETING_VERSION="$v" CURRENT_PROJECT_VERSION="$v" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" build
mkdir "$work/Payload"
cp -R "$work/build/Release-iphoneos/LifeStore.app" "$work/Payload/"
[ "$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$work/Payload/LifeStore.app/Info.plist")" = "$v" ]
(cd "$work" && zip -qry "$out/LifeStore.ipa" Payload)
echo "Built $out/LifeStore.ipa"
