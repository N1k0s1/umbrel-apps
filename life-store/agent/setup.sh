#!/bin/bash
# Sets up a Mac for Life Store from nothing. Safe to run again: it skips what is already done.
#   ./setup.sh http://<your umbrel>:38591 [folder where Claude Code should have access]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
conf="$HOME/.config/life-store"
url="${1:-$(cat "$conf/url" 2>/dev/null || true)}"; url="${url%/}"
[ -n "$url" ] || { echo "Usage: ./setup.sh http://<your umbrel>:38591 [project folder]"; exit 1; }
mkdir -p "$conf"; chmod 700 "$conf"; umask 077
echo "$url" > "$conf/url"
code() { curl -s -m 10 -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $(cat "$conf/admin-token" 2>/dev/null)" "$url/api/status" || true; }
if [ "$(code)" != 200 ]; then
  echo "Open $url, sign in, and create a token that can \"Manage this app\"."
  read -rsp "Paste it here: " t; echo
  printf %s "$t" > "$conf/admin-token"
  [ "$(code)" = 200 ] || { echo "The store did not accept that token, or $url cannot be reached."; exit 1; }
fi
token() { # token <kind> <name>
  curl -fsS -H "Authorization: Bearer $(cat "$conf/admin-token")" -H 'Content-Type: application/json' -d "{\"kind\":\"$1\",\"name\":\"$2\"}" "$url/api/tokens" | sed 's/.*"token":"\([^"]*\)".*/\1/'
}
name="$(scutil --get LocalHostName)"

if [ -f "$HOME/Library/Application Support/LifeStore/config.json" ]; then bash "$here/install.sh"; else bash "$here/install.sh" "$url" "$(token ingest "$name agent")"; fi
open -R "$HOME/Applications/Life Store Agent.app"
open "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_AllFiles"
read -rp "Drag Life Store Agent into the Full Disk Access list and turn it on. Press Enter when done. " _
launchctl kickstart -k "gui/$(id -u)/store.life.agent"

project="${2:-}"
if [ -n "$project" ] && command -v claude >/dev/null; then
  cd "$project"
  if claude mcp get life >/dev/null 2>&1; then echo "Claude Code already has Life Store in $project."; else
    claude mcp add --transport http --scope local life "$url/mcp" --header "Authorization: Bearer $(token read "Claude Code on $name")" >/dev/null
    echo "Claude Code can now search Life Store in $project."
  fi
fi
echo
echo "Next, connect your accounts:"
node "$here/connect.mjs"
echo
echo "iPhone: in Health Auto Export, add a REST API automation to $url/ingest/v1/health"
echo "with the header Authorization: Bearer <a \"Send data in\" token from the setup page>."
