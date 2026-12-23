#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
GODOT="${GODOT:-godot}"
out="$PWD/dist/godot"
mkdir -p "$out"
stage=$(mktemp -d "$out/stage.XXXXXX")
mkdir "$stage/windows"
if [ ! -f godot/addons/webrtc_native/webrtc_native.gdextension ]; then
  curl -fLsS https://github.com/godotengine/webrtc-native/releases/download/1.2.2-stable/godot-extension-webrtc_native.zip -o "$stage/webrtc.zip"
  echo "98e9446921740d995bd9ca1be48798dc3c2ceed51e044a25ce18b3cff11f56e5  $stage/webrtc.zip" | shasum -a 256 -c -
  unzip -qo "$stage/webrtc.zip" -d godot
fi
"$GODOT" --headless --path godot --import
"$GODOT" --headless --path godot --export-release macOS "$stage/Tandem.app"
"$GODOT" --headless --path godot --export-release Windows "$stage/windows/Tandem.exe"
for folder in "$stage/windows" "$stage/Tandem.app/Contents/Resources"; do
  mkdir -p "$folder/licenses"
  cp godot/addons/webrtc_native/LICENSE.* "$folder/licenses/"
done
codesign --force --deep -s - "$stage/Tandem.app"
codesign --verify --deep --strict "$stage/Tandem.app"
ditto -c -k --keepParent "$stage/Tandem.app" "$stage/Tandem-macOS.zip"
(cd "$stage/windows" && zip -q -r ../Tandem-Windows.zip .)
cp "$stage"/Tandem-*.zip "$out"
cd "$out"
shasum -a 256 Tandem-macOS.zip Tandem-Windows.zip > SHA256SUMS.txt
echo "Built $stage"
