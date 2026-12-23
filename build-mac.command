#!/bin/zsh
# Build a self-contained app for this Mac's architecture. The installed
# app does not need a separate Node runtime or developer tools.
set -eu
cd -- "${0:A:h}"

fail() {
  print -u2 -- "$1"
  exit 1
}

for source in server.mjs lan.mjs native-server.mjs mac/Tandem.swift mac/Tandem.icns public/index.html; do
  [[ -f "$source" ]] || fail "Missing game file: $source"
done

# nvm installs a standalone executable with the license for its dependencies.
# Reject binaries linked to Homebrew or other non-system shared libraries.
arch=$(/usr/bin/uname -m)
node_path=''
for candidate in "${TANDEM_NODE:-}" "${NVM_DIR:-$HOME/.nvm}"/versions/node/v*/bin/node(NnOn) "${commands[node]:-}" /opt/homebrew/bin/node /usr/local/bin/node; do
  [[ -x "$candidate" ]] || continue
  candidate="${candidate:A}"
  [[ -f "${candidate:h:h}/LICENSE" ]] || continue
  /usr/bin/lipo "$candidate" -verify_arch "$arch" 2>/dev/null || continue
  if /usr/bin/otool -L "$candidate" | /usr/bin/awk 'NR>1 {print $1}' | /usr/bin/grep -qEv '^(/usr/lib/|/System/Library/)'; then
    continue
  fi
  "$candidate" -e 'process.exit(parseInt(process.versions.node)>=18?0:1)' || continue
  node_path="$candidate"
  break
done
[[ -n "$node_path" ]] || fail "Use a standalone Node.js 18+ build with its license, such as an nvm installation."

destination="${TANDEM_BUILD_DIR:-${PWD:h}}"
cache="${TANDEM_CACHE_DIR:-$HOME/Library/Caches/Tandem}"
/bin/mkdir -p "$destination" "$cache/modules"
app="$destination/Tandem.app"
if [[ -e "$app" ]]; then
  existing=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Contents/Info.plist" 2>/dev/null || true)
  [[ "$existing" == local.tandem.cursorplay && ! -L "$app" ]] || fail "Another app already exists at $app."
fi

stage=$(/usr/bin/mktemp -d "$cache/package.XXXXXX")
bundle="$stage/Tandem.app"
bin="$bundle/Contents/MacOS"
res="$bundle/Contents/Resources"
/bin/mkdir -p "$bin" "$res"
print "Compiling Tandem for $arch…"
/usr/bin/xcrun swiftc -swift-version 5 -target "${arch}-apple-macosx12.0" \
  -O -module-cache-path "$cache/modules" mac/Tandem.swift -o "$bin/Tandem"

/bin/cp "$node_path" "$bin/node"
/bin/cp "${node_path:h:h}/LICENSE" "$res/Node-LICENSE.txt"
/bin/cp server.mjs lan.mjs native-server.mjs mac/Tandem.icns "$res/"
/usr/bin/ditto --noextattr --norsrc public "$res/public"
/bin/cat >"$bundle/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>local.tandem.cursorplay</string>
  <key>CFBundleName</key><string>Tandem</string>
  <key>CFBundleDisplayName</key><string>Tandem</string>
  <key>CFBundleExecutable</key><string>Tandem</string>
  <key>CFBundleIconFile</key><string>Tandem.icns</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleShortVersionString</key><string>0.1</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSPrincipalClass</key><string>NSApplication</string>
  <key>NSLocalNetworkUsageDescription</key><string>Tandem finds and connects to players on your local network.</string>
  <key>NSAppTransportSecurity</key><dict>
    <key>NSAllowsLocalNetworking</key><true/>
  </dict>
  <key>CFBundleURLTypes</key><array><dict>
    <key>CFBundleURLName</key><string>local.tandem.cursorplay.invite</string>
    <key>CFBundleTypeRole</key><string>Viewer</string>
    <key>CFBundleURLSchemes</key><array><string>tandem</string></array>
  </dict></array>
</dict></plist>
PLIST

/usr/bin/plutil -lint "$bundle/Contents/Info.plist"
/usr/bin/codesign --force --sign - "$bin/node"
/usr/bin/codesign --force --sign - "$bundle"
/usr/bin/codesign --verify --deep --strict "$bundle"
"$bin/node" --check "$res/native-server.mjs"

# Keep the last successful build available until the new one passes checks.
if [[ -d "$app" ]]; then
  /bin/mv "$app" "$stage/previous"
fi
if ! /bin/mv "$bundle" "$app"; then
  if [[ -d "$stage/previous" ]]; then /bin/mv "$stage/previous" "$app"; fi
  fail "Could not install the built app at $app."
fi
if [[ -d "$stage/previous" ]]; then
  /bin/rm -rf -- "$stage/previous"
fi
/bin/rmdir "$stage"
print "Built $app"
