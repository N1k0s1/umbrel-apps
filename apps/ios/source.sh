#!/bin/bash
# Writes source.json, which tells SideStore where to find the app. Usage: source.sh <LifeStore.ipa> <owner/repo>
# The permissions come from Info.plist, because SideStore refuses an app that asks for one not listed here.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
python3 - "$1" "$2" "$(cat "$here/../VERSION")" "$here" <<'P'
import datetime, json, os, plistlib, sys
ipa, repo, version, here = sys.argv[1:]
info = plistlib.load(open(f"{here}/LifeStore/Info.plist", "rb"))
icon = f"https://raw.githubusercontent.com/{repo}/main/apps/ios/LifeStore/Assets.xcassets/AppIcon.appiconset/icon.png"
app = {
  "name": "Life Store", "bundleIdentifier": "store.life.phone", "developerName": "Life Store", "subtitle": "Your own Life Store, on your phone.",
  "localizedDescription": "Shows the pages of a Life Store you run yourself. It asks for the address the first time.", "iconURL": icon, "tintColor": "#170d1c", "category": "utilities",
  "versions": [{"version": version, "buildVersion": version, "date": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "downloadURL": f"https://github.com/{repo}/releases/download/apps-{version}/LifeStore.ipa", "size": os.path.getsize(ipa), "minOSVersion": "17.0"}],
  "appPermissions": {"entitlements": [], "privacy": {k: v for k, v in info.items() if k.endswith("UsageDescription")}},
}
json.dump({"name": "Life Store", "identifier": "store.life.source", "iconURL": icon, "apps": [app], "news": []}, open(f"{here}/source.json", "w"), indent=2)
P
echo >> "$here/source.json"
