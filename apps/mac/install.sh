#!/bin/bash
# Installs or updates Life Store in ~/Applications. Safe to run again. Any older copy goes to the Trash.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; to="$HOME/Applications/Life Store.app"; new="$(mktemp -d)"
[ -d /Library/Developer/CommandLineTools ] || { echo "This needs Apple's Command Line Tools. Run: xcode-select --install"; exit 1; }
bash "$here/build.sh" "$new"
pkill -f "$to/Contents/MacOS/Life Store" || true
for _ in $(seq 20); do pgrep -f "$to/Contents/MacOS/Life Store" >/dev/null || break; sleep 0.25; done
mkdir -p "$HOME/Applications"
[ ! -e "$to" ] || /usr/bin/trash "$to"
mv "$new/Life Store.app" "$to"
open "$to"
echo "Life Store is in ~/Applications, and open. To keep it in the Dock, right-click its icon: Options, Keep in Dock."
