#!/bin/bash
# Builds "Life Store.app" into a folder. Usage: build.sh <folder>
# Needs Apple's Command Line Tools (xcode-select --install), not Xcode.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; app="$1/Life Store.app"; v="$(cat "$here/../VERSION")"
[ -d /Library/Developer/CommandLineTools ] && export DEVELOPER_DIR=/Library/Developer/CommandLineTools
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "$here/AppIcon.icns" "$app/Contents/Resources/AppIcon.icns"
sed "s/@VERSION@/$v/" "$here/Info.plist" > "$app/Contents/Info.plist"
swiftc -O -swift-version 5 -target "$(uname -m)-apple-macos14.0" "$here"/*.swift "$here"/../shared/*.swift -o "$app/Contents/MacOS/Life Store"
codesign --force --sign - --identifier store.life.app "$app"
echo "Built $app"
