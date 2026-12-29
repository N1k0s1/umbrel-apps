#!/bin/bash
# Writes LifeStore/Generated.swift: the parts of the Mac reminders helper that work on a phone too.
# It drops the lines about the Mac's config file, and everything from the command line onwards.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; from="$here/../../life-store/agent/reminders/main.swift"
{ echo "// Made by generate.sh from life-store/agent/reminders/main.swift. Change that file, not this one."
  sed -e '/^let args = /,$d' -e '/^func readConfig()/,/^}/d' -e '/^let home = /d' -e '/^let folder = /d' -e '/^let configFile = /d' "$from"; } > "$here/LifeStore/Generated.swift"
