#!/usr/bin/env bash
set -eo pipefail
cd "$(dirname "$0")/.."

machine="$(uname -m)"
if [ "$machine" = "x86_64" ]; then
  arch="x64"
elif [ "$machine" = "aarch64" ] || [ "$machine" = "arm64" ]; then
  arch="arm64"
else
  echo "Unsupported architecture: $machine" >&2
  exit 1
fi

npm run build
if [ "$(uname -s)" = "Linux" ]; then
  npx electron-builder --linux AppImage "--$arch"
else
  npx electron-builder --mac dir "--$arch"
fi
