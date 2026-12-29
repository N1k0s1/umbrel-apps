#!/bin/bash
# Tests the parts both apps share: reading an address, and where a link opens.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; out="$(mktemp -d)"
[ -d /Library/Developer/CommandLineTools ] && export DEVELOPER_DIR=/Library/Developer/CommandLineTools
cp "$here/test.swift" "$out/main.swift"
swiftc -swift-version 5 -target "$(uname -m)-apple-macos14.0" "$out/main.swift" "$here"/shared/*.swift -o "$out/test"
"$out/test"
