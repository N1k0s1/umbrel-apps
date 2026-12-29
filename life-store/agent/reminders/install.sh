#!/bin/bash
# Installs or updates two-way Apple Reminders on this Mac. Safe to run again. Install the agent first.
# macOS asks once for access to Reminders, and again after an update that changes the app.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
DATA="$HOME/Library/Application Support/LifeStore"; LABEL=store.life.reminders
APP="$HOME/Applications/Life Store Reminders.app"; PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
[ -f "$DATA/config.json" ] || { echo "Install the agent first, with agent/install.sh."; exit 1; }
[ -d /Library/Developer/CommandLineTools ] || { echo "This needs Apple's Command Line Tools. Run: xcode-select --install"; exit 1; }

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
# Only built when the source changed, because macOS forgets the permission when the app does.
want="$(cat "$here/main.swift" "$here/build.sh" | shasum -a 256 | cut -d' ' -f1)"
if [ ! -d "$APP" ] || [ "$(cat "$DATA/reminders.build" 2>/dev/null)" != "$want" ]; then
  mkdir -p "$HOME/Applications"
  bash "$here/build.sh" "$HOME/Applications"
  echo "$want" > "$DATA/reminders.build"
fi

cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$APP/Contents/MacOS/Life Store Reminders</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>60</integer>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>$HOME/Library/Logs/life-store-reminders.log</string>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/life-store-reminders.log</string>
</dict></plist>
PLIST

# The agent's own hourly read of the Reminders database would now send the same reminders in an older shape.
"$HOME/Applications/Life Store Agent.app/Contents/MacOS/Life Store Agent" -e '
  const fs = require("fs"), f = process.argv[1], c = JSON.parse(fs.readFileSync(f, "utf8"));
  if (!(c.off ||= []).includes("reminders")) { c.off.push("reminders"); fs.writeFileSync(f, JSON.stringify(c, null, 2) + "\n", { mode: 0o600 }); }' "$DATA/config.json"
launchctl kickstart -k "gui/$(id -u)/store.life.agent" 2>/dev/null || true

for try in $(seq 10); do
  launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null && break
  [ "$try" = 10 ] && { echo "macOS would not start it. Run this again in a minute."; exit 1; }
  sleep 2
done
echo "Life Store Reminders is running. If macOS asks, choose Allow Full Access."
echo "Log: ~/Library/Logs/life-store-reminders.log"
