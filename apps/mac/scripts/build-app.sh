#!/bin/bash
# Builds "Sidenote Activity.app" (release) with the CLI inside Contents/MacOS, ad-hoc signed.
# Output: apps/mac/dist/Sidenote Activity.app
set -euo pipefail

cd "$(dirname "$0")/.."
APP_NAME="Sidenote Activity"
BUNDLE_ID="com.asierzapata.sidenote-activity"
VERSION="${VERSION:-0.1.0}"

swift build -c release
BIN="$(swift build -c release --show-bin-path)"

APP="dist/$APP_NAME.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN/SidenoteActivity" "$APP/Contents/MacOS/SidenoteActivity"
cp "$BIN/sidenote-activity" "$APP/Contents/MacOS/sidenote-activity"

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>$BUNDLE_ID</string>
  <key>CFBundleName</key><string>$APP_NAME</string>
  <key>CFBundleDisplayName</key><string>$APP_NAME</string>
  <key>CFBundleExecutable</key><string>SidenoteActivity</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>LSMinimumSystemVersion</key><string>15.0</string>
  <key>LSUIElement</key><true/>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST

# Ad-hoc signature (no paid developer account yet). Sign the helper first, then the bundle.
# A stable identity keeps macOS permission grants (Accessibility) across rebuilds; ad-hoc
# signatures change every build. Override with SIDENOTE_SIGN_IDENTITY, falls back to ad-hoc.
IDENTITY="${SIDENOTE_SIGN_IDENTITY:-Sidenote Activity Dev}"
security find-certificate -c "$IDENTITY" >/dev/null 2>&1 || IDENTITY="-"
codesign --force --sign "$IDENTITY" --identifier "$BUNDLE_ID.cli" "$APP/Contents/MacOS/sidenote-activity"
codesign --force --sign "$IDENTITY" --identifier "$BUNDLE_ID" "$APP"
codesign --verify --strict --verbose=2 "$APP"

echo
echo "Built: $PWD/$APP"
echo "CLI:   $PWD/$APP/Contents/MacOS/sidenote-activity"
