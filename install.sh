#!/usr/bin/env bash
# Burrow installer
# Usage: curl -fsSL https://raw.githubusercontent.com/charliecpeterson/burrow/main/install.sh | bash

set -euo pipefail

REPO="charliecpeterson/burrow"
INSTALL_DIR="${HOME}/.local/bin"
CONFIG_DIR="${HOME}/.config/burrow"

# ── Colours ─────────────────────────────────────────────────────────────────
red()   { printf '\033[31m%s\033[0m\n' "$*"; }
green() { printf '\033[32m%s\033[0m\n' "$*"; }
dim()   { printf '\033[2m%s\033[0m\n'  "$*"; }
bold()  { printf '\033[1m%s\033[0m\n'  "$*"; }

# ── Platform detection ───────────────────────────────────────────────────────
OS=$(uname -s)
ARCH=$(uname -m)

case "$OS" in
  Darwin)
    case "$ARCH" in
      arm64)  ARTIFACT_PATTERN="aarch64.dmg" ;;
      x86_64) ARTIFACT_PATTERN="x86_64.dmg"  ;;
      *)      red "Unsupported macOS arch: $ARCH"; exit 1 ;;
    esac
    ;;
  Linux)
    case "$ARCH" in
      x86_64)  ARTIFACT_PATTERN="amd64.AppImage" ;;
      aarch64) ARTIFACT_PATTERN="aarch64.AppImage" ;;
      *)       red "Unsupported Linux arch: $ARCH"; exit 1 ;;
    esac
    ;;
  *)
    red "Unsupported OS: $OS"
    exit 1
    ;;
esac

# ── Fetch latest release ─────────────────────────────────────────────────────
bold "Burrow installer"
echo ""
dim "Fetching latest release from github.com/${REPO}..."

RELEASE_JSON=$(curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest")
VERSION=$(echo "$RELEASE_JSON" | grep '"tag_name"' | head -1 | sed 's/.*"tag_name": *"\([^"]*\)".*/\1/')

if [[ -z "$VERSION" ]]; then
  red "Could not determine latest version. Check https://github.com/${REPO}/releases"
  exit 1
fi

DOWNLOAD_URL=$(echo "$RELEASE_JSON" \
  | grep '"browser_download_url"' \
  | grep "$ARTIFACT_PATTERN" \
  | head -1 \
  | sed 's/.*"browser_download_url": *"\([^"]*\)".*/\1/')

if [[ -z "$DOWNLOAD_URL" ]]; then
  red "No artifact matching '$ARTIFACT_PATTERN' in release $VERSION"
  dim "Check https://github.com/${REPO}/releases/tag/${VERSION}"
  exit 1
fi

echo "  Version : $VERSION"
echo "  Platform: $OS/$ARCH"
echo "  Artifact: $(basename "$DOWNLOAD_URL")"
echo ""

# ── Download ─────────────────────────────────────────────────────────────────
TMPDIR=$(mktemp -d)
trap 'rm -rf "$TMPDIR"' EXIT

ARTIFACT="${TMPDIR}/$(basename "$DOWNLOAD_URL")"
dim "Downloading..."
curl -fsSL --progress-bar "$DOWNLOAD_URL" -o "$ARTIFACT"

# ── Install app ──────────────────────────────────────────────────────────────
if [[ "$OS" == "Darwin" ]]; then
  dim "Mounting disk image..."
  MOUNT_POINT=$(hdiutil attach "$ARTIFACT" -nobrowse -noautoopen | tail -1 | awk '{print $NF}')
  trap 'hdiutil detach "$MOUNT_POINT" -quiet 2>/dev/null; rm -rf "$TMPDIR"' EXIT

  if [[ -d "${MOUNT_POINT}/Burrow.app" ]]; then
    dim "Installing to /Applications/Burrow.app..."
    rm -rf /Applications/Burrow.app
    cp -r "${MOUNT_POINT}/Burrow.app" /Applications/
    # Remove quarantine attribute so unsigned builds open without Gatekeeper prompt
    xattr -cr /Applications/Burrow.app 2>/dev/null || true
    green "Installed: /Applications/Burrow.app"
  else
    red "Burrow.app not found in disk image"
    exit 1
  fi

  hdiutil detach "$MOUNT_POINT" -quiet
  trap 'rm -rf "$TMPDIR"' EXIT

elif [[ "$OS" == "Linux" ]]; then
  mkdir -p "$INSTALL_DIR"
  DEST="${INSTALL_DIR}/burrow"
  cp "$ARTIFACT" "$DEST"
  chmod +x "$DEST"
  green "Installed: $DEST"

  if [[ ":$PATH:" != *":${INSTALL_DIR}:"* ]]; then
    dim "  Note: add ${INSTALL_DIR} to your PATH"
  fi
fi

# ── Shell integration ────────────────────────────────────────────────────────
echo ""
dim "Setting up shell integration..."

# Resolve the platform config dir — must match what Tauri's dirs::config_dir()
# returns so we point at the right place regardless of OS.
if [[ "$OS" == "Darwin" ]]; then
  BURROW_CONFIG="${HOME}/Library/Application Support/burrow"
else
  BURROW_CONFIG="${XDG_CONFIG_HOME:-${HOME}/.config}/burrow"
fi

SHELL_LINE="[ -f \"${BURROW_CONFIG}/scripts/burrow.bash\" ] && source \"${BURROW_CONFIG}/scripts/burrow.bash\""

add_to_rc() {
  local rc="$1"
  if [[ -f "$rc" ]]; then
    if ! grep -q "burrow.bash" "$rc" 2>/dev/null; then
      echo "" >> "$rc"
      echo "# Burrow shell integration" >> "$rc"
      echo "$SHELL_LINE" >> "$rc"
      dim "  Added to $rc"
    else
      dim "  Already in $rc — skipped"
    fi
  fi
}

add_to_rc "${HOME}/.bashrc"
add_to_rc "${HOME}/.bash_profile"
add_to_rc "${HOME}/.zshrc"

# ── Done ─────────────────────────────────────────────────────────────────────
echo ""
green "Done! Burrow ${VERSION} installed."
echo ""
echo "  Start: open Burrow from Applications (macOS) or run 'burrow' (Linux)"
echo "  Shell: restart your shell or run: source ~/.config/burrow/burrow.bash"
echo "  Quick AI anywhere: ?  why is the load average high"
echo ""
