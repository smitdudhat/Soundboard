#!/bin/sh
# Builds drivers/mac/KeySoundMic.driver from the BlackHole source. Needs Xcode.
# Optional: SIGN_ID="Developer ID Application: ..." to sign for distribution (default: ad-hoc).
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
git clone --depth 1 https://github.com/ExistentialAudio/BlackHole.git "$WORK/BlackHole"
cd "$WORK/BlackHole"
xcodebuild -project BlackHole.xcodeproj -configuration Release -target BlackHole \
  CONFIGURATION_BUILD_DIR="$WORK/out" PRODUCT_BUNDLE_IDENTIFIER=com.keysound.mic \
  CODE_SIGN_IDENTITY=- CODE_SIGNING_REQUIRED=NO DEVELOPMENT_TEAM= \
  GCC_PREPROCESSOR_DEFINITIONS='$GCC_PREPROCESSOR_DEFINITIONS kDriver_Name=\"KeySoundMic\" kDevice_Name=\"KeySound\ Mic\" kDevice2_Name=\"KeySound\ Mic\ Mirror\" kManufacturer_Name=\"KeySound\" kPlugIn_BundleID=\"com.keysound.mic\" kPlugIn_Icon=\"KeySound.icns\"'
DEST="$ROOT/drivers/mac/KeySoundMic.driver"
rm -rf "$DEST" && cp -R "$WORK/out/BlackHole.driver" "$DEST"
rm -f "$DEST/Contents/Resources/BlackHole.icns"
ICONSET="$WORK/ks.iconset"; mkdir -p "$ICONSET"
for s in 16 32 128 256 512; do
  sips -z $s $s "$ROOT/build/icon-mac.png" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
  sips -z $((s*2)) $((s*2)) "$ROOT/build/icon-mac.png" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$DEST/Contents/Resources/KeySound.icns"
strip -S -x "$DEST/Contents/MacOS/BlackHole" # drop debug data, which embeds local build paths
codesign --force --options runtime --sign "${SIGN_ID:--}" "$DEST"
cp LICENSE "$ROOT/drivers/mac/LICENSE-driver.txt"
echo "Built $DEST"
