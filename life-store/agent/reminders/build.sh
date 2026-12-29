#!/bin/bash
# Builds "Life Store Reminders.app" into a folder. Usage: build.sh <folder>
# Needs Apple's Command Line Tools (xcode-select --install), not Xcode.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; app="$1/Life Store Reminders.app"
[ -d /Library/Developer/CommandLineTools ] && export DEVELOPER_DIR=/Library/Developer/CommandLineTools
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "$here/../AppIcon.icns" "$app/Contents/Resources/AppIcon.icns"
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>store.life.reminders</string>
  <key>CFBundleName</key><string>Life Store Reminders</string>
  <key>CFBundleDisplayName</key><string>Life Store Reminders</string>
  <key>CFBundleExecutable</key><string>Life Store Reminders</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSUIElement</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/></dict>
  <key>NSRemindersFullAccessUsageDescription</key><string>Shows your reminders in Life Store, and adds, changes and ticks off the ones you change there.</string>
</dict></plist>
PLIST
swiftc -O -swift-version 5 -target "$(uname -m)-apple-macos14.0" "$here/main.swift" -o "$app/Contents/MacOS/Life Store Reminders"
codesign --force --sign - --identifier store.life.reminders "$app"
