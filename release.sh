#!/bin/bash
# Public downloads for a GitHub release, in ./dist: the Mac app (zip) and the LG TV package (ipk).
# Neither includes the private lists. Needs ares-cli (npm i -g @webos-tools/cli) for the TV package.
set -euo pipefail
cd "$(dirname "$0")"
rm -rf dist
mkdir dist
mac/build.sh release
TMP=$(mktemp -d)
cp app/index.html app/app.js app/data.js app/appinfo.json app/icon.png app/largeIcon.png "$TMP/"
ares-package "$TMP" -o dist >/dev/null
V=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' app/appinfo.json)
mv dist/*.ipk "dist/Quran-$V-lgtv.ipk"
rm -rf "$TMP"
ls -lh dist
