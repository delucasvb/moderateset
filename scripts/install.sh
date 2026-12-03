#!/usr/bin/env bash
set -eo pipefail
cd "$(dirname "$0")/.."

if [ "$(uname -s)" != "Linux" ]; then
  echo "install.sh installs the Linux AppImage; on macOS, copy dist/mac*/Moderateset.app to /Applications." >&2
  exit 1
fi

scripts/build.sh

target="$HOME/.local/bin/moderateset"
install -D -m 755 dist/Moderateset.AppImage "$target"
install -D -m 644 build/icon.svg "$HOME/.local/share/icons/hicolor/scalable/apps/moderateset.svg"

desktop="$HOME/.local/share/applications/moderateset.desktop"
mkdir -p "$(dirname "$desktop")"
cat > "$desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Moderateset
Comment=Browse, label and resume Claude Code and Codex sessions
Exec="$target"
Icon=moderateset
Terminal=false
Categories=Development;
StartupWMClass=Moderateset
DESKTOP
echo "Installed $target and $desktop"
