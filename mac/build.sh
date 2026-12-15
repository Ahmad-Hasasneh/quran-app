#!/bin/bash
# Builds "القرآن الكريم.app" from the shared page in ../app and installs it in /Applications.
# Run: ./build.sh             build and install (with your private lists, if app/data-extra.js exists)
#      ./build.sh noinstall   build into ./build only
#      ./build.sh release     public build (no private lists) zipped into ../dist, not installed
set -euo pipefail
cd "$(dirname "$0")"
TV=../app
NAME="القرآن الكريم"
APP="build/$NAME.app"
WEB="$APP/Contents/Resources/web"

# Fonts, fetched once, so the Arabic text looks right offline
if [ ! -f fonts/fonts.css ]; then
  mkdir -p fonts
  UA='Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'
  curl -sfL -A "$UA" 'https://fonts.googleapis.com/css2?family=Amiri:wght@400;700&family=Noto+Kufi+Arabic:wght@400;600;700&display=swap' -o fonts/fonts.tmp
  i=0
  for u in $(grep -o 'https://fonts.gstatic.com/[^)]*' fonts/fonts.tmp | sort -u); do
    i=$((i + 1)); f="f$i.${u##*.}"
    curl -sfL "$u" -o "fonts/$f"
    sed -i '' "s#$u#$f#g" fonts/fonts.tmp
  done
  mv fonts/fonts.tmp fonts/fonts.css
fi

rm -rf build
mkdir -p "$APP/Contents/MacOS" "$WEB" build/icon.iconset
for arch in arm64 x86_64; do # one app for Apple-chip and Intel Macs
  swiftc -swift-version 5 -O -target $arch-apple-macos13 main.swift -o build/Quran-$arch
done
lipo -create build/Quran-arm64 build/Quran-x86_64 -output "$APP/Contents/MacOS/Quran"
cp "$TV/app.js" "$TV/data.js" "$WEB/"
if [ "${1:-}" != release ] && [ -f "$TV/data-extra.js" ]; then cp "$TV/data-extra.js" "$WEB/"; fi
cp -R fonts "$WEB/fonts"
sed 's#<link rel="stylesheet" href="https://fonts.googleapis.com[^>]*>#<link rel="stylesheet" href="fonts/fonts.css">#' "$TV/index.html" > "$WEB/index.html"
grep -q 'fonts/fonts.css' "$WEB/index.html" || { echo "font link not replaced"; exit 1; }

cp icon-1024.png build/icon-1024.png # the logo: القرآن المرتل in Aref Ruqaa (SIL Open Font License), gold on green
for s in 16 32 128 256 512; do
  sips -z $s $s build/icon-1024.png --out "build/icon.iconset/icon_${s}x${s}.png" >/dev/null
  sips -z $((s * 2)) $((s * 2)) build/icon-1024.png --out "build/icon.iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns build/icon.iconset -o "$APP/Contents/Resources/icon.icns"

VERSION=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$TV/appinfo.json")
cat > "$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleExecutable</key><string>Quran</string>
  <key>CFBundleIdentifier</key><string>com.hasasneh.quran.mac</string>
  <key>CFBundleName</key><string>$NAME</string>
  <key>CFBundleDisplayName</key><string>$NAME</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.music</string>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
EOF
xattr -cr "$APP" # Finder/download attributes make codesign refuse
codesign --force -s - "$APP"
echo "built $APP ($VERSION)"

if [ "${1:-}" = release ]; then
  mkdir -p ../dist
  ditto -c -k --keepParent "$APP" "../dist/Quran-$VERSION-mac.zip"
  echo "release: dist/Quran-$VERSION-mac.zip"
elif [ "${1:-}" != noinstall ]; then
  rm -rf "/Applications/$NAME.app"
  cp -R "$APP" /Applications/
  echo "installed /Applications/$NAME.app"
fi
