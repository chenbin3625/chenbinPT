#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
version="${1:?version required}"
cd "$root"

echo "[release] installing dependencies for $version"
npm ci
