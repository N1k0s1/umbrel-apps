#!/bin/bash
# Installs or updates the Life Store agent on this Mac. Safe to run again.
#   ./install.sh <store address> <ingest token>
# The token is only needed the first time.
set -euo pipefail
NODE=v26.15.1
APP="$HOME/Library/Application Support/LifeStore"
LABEL=store.life.agent
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
here="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$APP" "$HOME/Library/LaunchAgents"
chmod 700 "$APP"

# A small app of its own, so macOS shows "Life Store Agent" in its permission lists, and an upgrade
# of Node elsewhere never breaks it.
BUNDLE="$HOME/Applications/Life Store Agent.app"
BIN="$BUNDLE/Contents/MacOS/Life Store Agent"
if [ ! -x "$BIN" ] || [ "$("$BIN" -v)" != "$NODE" ]; then
  mkdir -p "$BUNDLE/Contents/MacOS" "$BUNDLE/Contents/Resources"
  if [ -x "$APP/node" ] && [ "$("$APP/node" -v)" = "$NODE" ]; then
    mv -f "$APP/node" "$BIN" # from an older version of this installer
  else
    arch=$([ "$(uname -m)" = arm64 ] && echo arm64 || echo x64)
    name="node-$NODE-darwin-$arch"
    tmp="$(mktemp -d)"
    curl -fsSL -o "$tmp/$name.tar.gz" "https://nodejs.org/dist/$NODE/$name.tar.gz"
    curl -fsSL -o "$tmp/sums" "https://nodejs.org/dist/$NODE/SHASUMS256.txt"
    (cd "$tmp" && grep " $name.tar.gz\$" sums | shasum -a 256 -c -)
    tar -xzf "$tmp/$name.tar.gz" -C "$tmp" "$name/bin/node"
    mv -f "$tmp/$name/bin/node" "$BIN"
  fi
  cp "$here/AppIcon.icns" "$BUNDLE/Contents/Resources/AppIcon.icns"
  cat > "$BUNDLE/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>$LABEL</string>
  <key>CFBundleName</key><string>Life Store Agent</string>
  <key>CFBundleDisplayName</key><string>Life Store Agent</string>
  <key>CFBundleExecutable</key><string>Life Store Agent</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>LSUIElement</key><true/>
  <key>NSAppleEventsUsageDescription</key><string>Reads which songs you have played from Music.</string>
</dict></plist>
EOF
  codesign --force --sign - --identifier "$LABEL" "$BUNDLE"
fi

cp "$here/agent.mjs" "$here/parse.mjs" "$here/../src/util.js" "$APP/"
if [ ! -f "$APP/config.json" ]; then
  [ $# -ge 2 ] || { echo "Usage: ./install.sh <store address> <ingest token>"; exit 1; }
  umask 077
  printf '{\n  "url": "%s",\n  "token": "%s",\n  "device": "%s",\n  "skip_profiles": [],\n  "blocked_sites": [],\n  "files": [],\n  "skip_folders": [],\n  "notes": [],\n  "skip_ai_projects": [],\n  "skip_ai_words": [],\n  "areas": {},\n  "off": []\n}\n' "$1" "$2" "$(scutil --get LocalHostName)" > "$APP/config.json"
fi

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$BIN</string><string>--disable-warning=ExperimentalWarning</string><string>$APP/agent.mjs</string><string>run</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>60</integer>
  <key>ProcessType</key><string>Background</string>
  <key>LowPriorityIO</key><true/>
  <key>StandardOutPath</key><string>$HOME/Library/Logs/life-store-agent.log</string>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/life-store-agent.log</string>
</dict></plist>
EOF
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
# The old copy can take up to 20 seconds to stop if it is in the middle of a read.
for try in $(seq 20); do
  launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null && break
  [ "$try" = 20 ] && { echo "macOS would not start the agent. Run this again in a minute."; exit 1; }
  sleep 2
done
echo "The agent is running. Log: ~/Library/Logs/life-store-agent.log"
echo "For Messages, calls, Notes, Safari, Photos and screen time, turn on Life Store Agent under"
echo "System Settings, Privacy and Security, Full Disk Access. It is in the Applications folder of your home folder."
