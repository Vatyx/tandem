#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
url="${1:-ws://127.0.0.1:8787/play}"
dir=$(mktemp -d)
game() {
  "$GODOT" --headless --path godot --log-file "$dir/$1.log" --script network_tests.gd -- "$1" "$url" "${2:-}"
}
game create > "$dir/host" 2>&1 &
host=$!
for i in {1..900}; do
  code=$(awk '/^CODE /{print $2;exit}' "$dir/host")
  if [ -n "$code" ]; then break; fi
  if ! kill -0 "$host" 2>/dev/null; then cat "$dir/host"; exit 1; fi
  sleep 0.1
done
if [ -z "$code" ]; then cat "$dir/host"; exit 1; fi
game join "$code" > "$dir/client" 2>&1 &
client=$!
echo "Testing room $code ($dir)"
status=0
wait "$host" || status=1
wait "$client" || status=1
cat "$dir/host" "$dir/client"
grep -q '^PASS' "$dir/host" && grep -q '^PASS' "$dir/client" || status=1
exit "$status"
