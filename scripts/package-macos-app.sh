#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
MACOS_DIR="$ROOT_DIR/apps/macos"
DIST_DIR="$ROOT_DIR/dist/macos"
APP_BUNDLE="$DIST_DIR/Hermes 365 Companion.app"

echo "Building Hermes365Companion (release)..."
cd "$MACOS_DIR"
swift build -c release

BIN_PATH="$(swift build -c release --show-bin-path)/Hermes365Companion"
rm -rf "$APP_BUNDLE"
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources"
cp "$BIN_PATH" "$APP_BUNDLE/Contents/MacOS/Hermes365Companion"

cat > "$APP_BUNDLE/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>Hermes365Companion</string>
  <key>CFBundleIdentifier</key>
  <string>com.hermes365.companion</string>
  <key>CFBundleName</key>
  <string>Hermes 365 Companion</string>
  <key>CFBundleShortVersionString</key>
  <string>0.1.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSUIElement</key>
  <true/>
</dict>
</plist>
PLIST

plutil -lint "$APP_BUNDLE/Contents/Info.plist" >/dev/null

# Ad-hoc sign so LaunchServices/notifications treat this as a proper app bundle.
# Distribution signing/notarization still requires a Developer ID certificate.
if command -v codesign >/dev/null 2>&1; then
  codesign --force --deep --sign - "$APP_BUNDLE"
  codesign --verify --strict "$APP_BUNDLE"
  echo "Ad-hoc signed and verified: $APP_BUNDLE"
else
  echo "WARN: codesign not found; bundle left unsigned." >&2
fi

echo "Packaged macOS app bundle at: $APP_BUNDLE"
