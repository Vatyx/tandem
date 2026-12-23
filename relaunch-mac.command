#!/bin/zsh
# Rebuild the Electron shell only when native or server code changes.
set -eu
cd -- "${0:A:h}"
app="${PWD:h}/Tandem.app"
binary="$app/Contents/MacOS/Tandem"
local_node="$PWD/../../work/toolchain/node_modules/.bin"
if [[ -x "$local_node/node" ]]; then
  export PATH="$local_node:$PATH"
  export electron_config_cache="$PWD/../../work/electron-cache"
  export npm_config_cache="$PWD/../../work/npm-cache"
fi
unset ELECTRON_RUN_AS_NODE
if [[ -d "$app" ]]; then
  identifier=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Contents/Info.plist")
  [[ "$identifier" == local.tandem.cursorplay && ! -L "$app" ]] || exit 1
fi
npm run build:mac
for pid in $(/usr/bin/pgrep -x Tandem || true); do
  running=$(/bin/ps -p "$pid" -o command= || true)
  if [[ "$running" == "$binary" || "$running" == "$binary --dev" ]]; then
    /bin/kill -TERM "$pid"
    for i in {1..100}; do
      if ! /bin/kill -0 "$pid" 2>/dev/null; then break; fi
      /bin/sleep 0.05
    done
    if /bin/kill -0 "$pid" 2>/dev/null; then
      print -u2 "The previous Tandem window has not finished closing."
      exit 1
    fi
  fi
done
backup=$(mktemp -d "$PWD/dist/previous.XXXXXX")
if [[ -d "$app" ]]; then mv "$app" "$backup/previous"; fi
if ! mv dist/Tandem-darwin-arm64/Tandem.app "$app"; then
  if [[ -d "$backup/previous" ]]; then mv "$backup/previous" "$app"; fi
  exit 1
fi
if [[ -d "$backup/previous" ]]; then
  mv "$backup/previous/Contents" "$backup/Contents.previous"
  rmdir "$backup/previous"
fi
"$binary" --check-startup --dev
/usr/bin/open "$app" --args --dev
