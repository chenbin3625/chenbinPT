#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
version="${1:?version required}"
tag="${2:?tag required}"
outdir="${3:?output directory required}"
: "$tag"

: "${SOURCE_DATE_EPOCH:?SOURCE_DATE_EPOCH is required}"

cd "$root"

echo "[release] building Chrome extension"
npm run build:dist
echo "[release] building Firefox extension"
npm run build:dist-firefox

rm -rf build
mkdir -p build
find dist-chrome dist-firefox -exec touch -d "@$SOURCE_DATE_EPOCH" {} +
(cd dist-chrome && TZ=UTC zip -X -q -r "$root/build/extension-chrome.zip" .)
(cd dist-firefox && TZ=UTC zip -X -q -r "$root/build/extension-firefox.zip" .)

npm run pack:release-manifest

mkdir -p "$outdir"
cp build/extension-chrome.zip build/extension-firefox.zip build/latest.json "$outdir/"

echo "[release] built $(find "$outdir" -maxdepth 1 -type f | wc -l) files for $version"
