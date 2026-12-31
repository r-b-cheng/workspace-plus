#!/bin/bash
# On macOS after npm ci, run from the repository root with the original Icon-Assets.zip.
set -euo pipefail

archive=${1:?Usage: scripts/generate-icons.sh Icon-Assets.zip}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
unzip -q "$archive" 'Workspace-Icon/*' -d "$tmp"
source_dir="$tmp/Workspace-Icon"
light="$source_dir/Light/Previews"
icons=src-tauri/icons

# Mobile launchers mask the square artwork themselves. Desktop assets use the
# designer's rounded, shaded artwork, including the size-specific small exports.
node_modules/.bin/tauri icon "$source_dir/Light/Unmasked.png" -o "$tmp/mobile"
node_modules/.bin/tauri icon "$light/1024.png" -o "$tmp/desktop"
cp -R "$tmp/mobile/android" "$tmp/mobile/ios" "$icons/"
cp "$tmp/desktop/"*.png "$tmp/desktop/icon.ico" "$icons/"
cp "$source_dir/Light/Unmasked.svg" "$icons/app-icon.svg"
for size in 32 64 128; do
  cp "$light/$size.png" "$icons/${size}x${size}.png"
done
cp "$light/256.png" "$icons/128x128@2x.png"
cp "$light/512.png" "$icons/icon.png"
cp "$source_dir/Dark/Previews/128.png" "$icons/app-mark-dark.png"
cp "$source_dir/Mono/Previews/128.png" "$icons/app-mark-mono.png"

iconset="$tmp/icon.iconset"
mkdir "$iconset"
for size in 16 32 128 256 512; do
  cp "$light/$size.png" "$iconset/icon_${size}x${size}.png"
  cp "$light/$((size * 2)).png" "$iconset/icon_${size}x${size}@2x.png"
done
iconutil -c icns "$iconset" -o "$icons/icon.icns"
