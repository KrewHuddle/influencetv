#!/usr/bin/env bash
# Zips the app for sideloading on a developer-mode Roku.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p dist
rm -f dist/influencetv-roku.zip
zip -qr dist/influencetv-roku.zip manifest source components images -x '*.DS_Store'
echo "dist/influencetv-roku.zip"
