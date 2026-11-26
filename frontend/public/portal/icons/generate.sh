#!/usr/bin/env bash
# Rebuild the portal's PNG icons from the local SVG. Requires ImageMagick (magick).
set -euo pipefail
cd -- "$(dirname -- "$0")"
magick -background none icon.svg -resize 192x192 -strip icon-192.png
magick -background none icon.svg -resize 512x512 -strip icon-512.png
magick -background none icon.svg -resize 512x512 -strip icon-maskable-512.png
magick -background none icon.svg -resize 180x180 -strip apple-touch-icon.png
