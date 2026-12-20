#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
MACOS_DIR="$ROOT_DIR/apps/macos"
DIST_DIR="$ROOT_DIR/dist/macos"
APP_BUNDLE="$DIST_DIR/Hermes 365 Companion.app"
INSTALL_TO_APPLICATIONS=false

for arg in "$@"; do
  case "$arg" in
    --install) INSTALL_TO_APPLICATIONS=true ;;
  esac
done

APP_VERSION="$(node -e "console.log(JSON.parse(require('fs').readFileSync('$ROOT_DIR/package.json','utf8')).version)" 2>/dev/null || echo "0.4.0")"

echo "Building Hermes365Companion v${APP_VERSION} (release)..."
cd "$MACOS_DIR"
swift build -c release

BIN_PATH="$(swift build -c release --show-bin-path)/Hermes365Companion"
rm -rf "$APP_BUNDLE"
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources"
cp "$BIN_PATH" "$APP_BUNDLE/Contents/MacOS/Hermes365Companion"

cat > "$APP_BUNDLE/Contents/Info.plist" <<PLIST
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
  <string>${APP_VERSION}</string>
  <key>CFBundleVersion</key>
  <string>${APP_VERSION}</string>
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

if [ "$INSTALL_TO_APPLICATIONS" = true ]; then
  TARGET="/Applications/Hermes 365 Companion.app"
  rm -rf "$TARGET"
  cp -R "$APP_BUNDLE" "$TARGET"
  echo "Installed macOS app bundle to: $TARGET"
fi
