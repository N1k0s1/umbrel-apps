#!/bin/bash
# Checks the iPhone code on a Mac without Xcode, against the iPhone frameworks that come with the Command Line Tools.
# It finds most mistakes, but only the build on GitHub proves it works for a phone.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; export DEVELOPER_DIR=/Library/Developer/CommandLineTools
# The newest SDK keeps @State in a plugin that only comes with Xcode, so this uses the one before.
sdk="$(ls -d $DEVELOPER_DIR/SDKs/MacOSX26*.sdk | tail -1)"
"$here/generate.sh"
swiftc -typecheck -parse-as-library -swift-version 5 -sdk "$sdk" -target arm64-apple-ios17.0-macabi \
  -Fsystem "$sdk/System/iOSSupport/System/Library/Frameworks" -I "$sdk/System/iOSSupport/usr/lib/swift" "$here"/LifeStore/*.swift "$here"/../shared/*.swift
echo "The iPhone code checks out."
