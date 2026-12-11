#!/bin/bash
# Renders the built-in backgrounds into extension/art. Needs Blender 5.2 and ffmpeg.
# Usage: art/build.sh [samples] [theme ...]
set -e
cd "$(dirname "$0")/.."
BLENDER="${BLENDER:-/Applications/Blender 5.2.app/Contents/MacOS/Blender}"
SAMPLES="${1:-256}"
shift || true
THEMES="${*:-shatter arrow coins diamond crown}"
TMP="$(mktemp -d)"
mkdir -p extension/art
for theme in $THEMES; do
  "$BLENDER" -b --factory-startup -P art/render.py -- "$theme" "$TMP/$theme.png" "$SAMPLES" 2>&1 | grep -E "Error|Traceback" || true
  # Glow tint as red:green:blue
  case $theme in
    shatter) t="rr=1.15:gg=0.30:bb=0.36" ;;
    arrow)   t="rr=0.25:gg=1.10:bb=0.70" ;;
    coins)   t="rr=1.10:gg=0.68:bb=0.25" ;;
    diamond) t="rr=0.30:gg=0.80:bb=1.15" ;;
    crown)   t="rr=0.70:gg=0.35:bb=1.15" ;;
  esac
  ffmpeg -v error -y -i "$TMP/$theme.png" -filter_complex "[0]format=gbrp,split=3[a][b][c];[b]curves=all='0/0 0.45/0 1/1',gblur=sigma=14,colorchannelmixer=$t[g1];[c]curves=all='0/0 0.4/0 1/0.8',gblur=sigma=60,colorchannelmixer=$t[g2];[a][g1]blend=all_mode=screen[x];[x][g2]blend=all_mode=screen" -q:v 2 -pix_fmt yuvj444p "extension/art/$theme.jpg"
done
rm -r "$TMP"
