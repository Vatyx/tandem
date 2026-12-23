#!/bin/zsh
# Developer workflow. Rebuild, check the private game service and peer link,
# then restart just the adjacent app. Never quit other copies of Tandem.
set -eu
cd -- "${0:A:h}"
app="${PWD:h}/Tandem.app"
binary="$app/Contents/MacOS/Tandem"
./build-mac.command
"$binary" --check-startup
for pid in $(/usr/bin/pgrep -x Tandem || true); do
  if [[ "$(/bin/ps -p "$pid" -o command= || true)" == "$binary" ]]; then
    /bin/kill -TERM "$pid"
    for i in {1..60}; do
      if ! /bin/kill -0 "$pid" 2>/dev/null; then break; fi
      /bin/sleep 0.05
    done
    if /bin/kill -0 "$pid" 2>/dev/null; then
      print -u2 "The previous Tandem window has not finished closing."
      exit 1
    fi
  fi
done
/usr/bin/open "$app"
