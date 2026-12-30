#!/bin/bash
# Writes source.json, which tells SideStore where to find the app. Usage: source.sh <Sauron.ipa> <owner/repo>
# The permissions come from Info.plist, because SideStore refuses an app that asks for one not listed here.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
python3 - "$1" "$2" "$(cat "$here/../VERSION")" "$here" <<'P'
import datetime, json, os, plistlib, sys
ipa, repo, version, here = sys.argv[1:]
info = plistlib.load(open(f"{here}/../native/Sauron/Info.plist", "rb"))
icon = f"https://raw.githubusercontent.com/{repo}/main/apps/native/Sauron/Assets.xcassets/AppIcon.appiconset/icon.png"
app = {
  "name": "Sauron", "bundleIdentifier": "store.life.phone", "developerName": "Sauron", "subtitle": "Your own life, on your phone.",
  "localizedDescription": "Sauron on your phone: your day, people, messages, reminders, journal, money and more, from the server you run yourself. It asks for the address the first time.", "iconURL": icon, "tintColor": "#170d1c", "category": "utilities",
  "versions": [{"version": version, "buildVersion": version, "date": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "downloadURL": f"https://github.com/{repo}/releases/download/apps-{version}/Sauron.ipa", "size": os.path.getsize(ipa), "minOSVersion": "18.0"}],
  "appPermissions": {"entitlements": [], "privacy": {k: v for k, v in info.items() if k.endswith("UsageDescription")}},
}
json.dump({"name": "Sauron", "identifier": "store.life.source", "iconURL": icon, "apps": [app], "news": []}, open(f"{here}/source.json", "w"), indent=2)
P
echo >> "$here/source.json"
