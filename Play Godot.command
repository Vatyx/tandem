#!/bin/zsh
set -eu
cd -- "${0:A:h}"
for binary in "$PWD/../../work/godot/Godot.app/Contents/MacOS/Godot" /Applications/Godot.app/Contents/MacOS/Godot "${commands[godot]:-}"; do
  if [[ -x "$binary" ]]; then
    if [[ ! -d godot/.godot/imported ]]; then "$binary" --headless --path godot --import; fi
    exec "$binary" --path godot
  fi
done
print -u2 'Install Godot 4.8 or open godot/project.godot in the Godot editor.'
exit 1
