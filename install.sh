#!/usr/bin/env bash
# Install tmg into ~/TMWorks/tmg, replacing any previous copy.
# Also installs the desktop entry for the current user (application menu and
# desktop shortcut) with paths pointing at the installed folder.
set -euo pipefail

APP_NAME="tmg"
APP_TITLE="TMG"
LAUNCHER="run-tmg.sh"
DESKTOP_NAME="TMG.desktop"
SRC_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ROOT="${TMWORKS_ROOT:-$HOME/TMWorks}"
DEST="$ROOT/$APP_NAME"
DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
APPS_DIR="$DATA_HOME/applications"
ICON_DIR="$DATA_HOME/icons/hicolor/scalable/apps"

die() { printf 'install: %s\n' "$*" >&2; exit 1; }

TMP=""
DESKTOP_TMP=""
cleanup() {
  [[ -z "$TMP" ]] || rm -rf -- "$TMP"
  [[ -z "$DESKTOP_TMP" ]] || rm -f -- "$DESKTOP_TMP"
}
trap cleanup EXIT

[[ -d "$SRC_DIR" ]] || die "source directory not found: $SRC_DIR"
[[ "$SRC_DIR" != "/" && "$SRC_DIR" != "$HOME" ]] ||
  die "run install.sh from the extracted package folder"

mkdir -p -- "$ROOT"
TMP="$(mktemp -d "$ROOT/.${APP_NAME}.install.XXXXXX")"
cp -a -- "$SRC_DIR/." "$TMP/"
rm -rf -- "$DEST"
mv -- "$TMP" "$DEST"
TMP=""
chmod +x "$DEST/$LAUNCHER" 2>/dev/null || true

# Install the desktop entry where the application menu looks for it and point
# Exec/Icon at this installation instead of the /opt/tmos/apps default.
DESKTOP_SRC="$DEST/$DESKTOP_NAME"
if [[ -f "$DESKTOP_SRC" ]]; then
  mkdir -p -- "$APPS_DIR"
  ICON_VALUE="$DEST/favicon.svg"
  if [[ -f "$DEST/favicon.svg" ]]; then
    mkdir -p -- "$ICON_DIR"
    cp -f -- "$DEST/favicon.svg" "$ICON_DIR/$APP_NAME.svg"
    ICON_VALUE="$APP_NAME"
  fi
  VERSION=""
  if [[ -f "$DEST/APP_VERSION" ]]; then
    VERSION="$(tr -d '[:space:]' < "$DEST/APP_VERSION")"
  fi
  DESKTOP_FINAL="$APPS_DIR/$APP_NAME.desktop"
  DESKTOP_TMP="$(mktemp "${DESKTOP_FINAL}.XXXXXX")"
  while IFS= read -r line || [[ -n "$line" ]]; do
    case "$line" in
      Exec=*) printf 'Exec="%s"\n' "$DEST/$LAUNCHER" ;;
      Icon=*) printf 'Icon=%s\n' "$ICON_VALUE" ;;
      X-TMOS-Version=*)
        if [[ -n "$VERSION" ]]; then
          printf 'X-TMOS-Version=%s\n' "$VERSION"
        else
          printf '%s\n' "$line"
        fi
        ;;
      *) printf '%s\n' "$line" ;;
    esac
  done < "$DESKTOP_SRC" > "$DESKTOP_TMP"
  chmod 644 -- "$DESKTOP_TMP"
  mv -f -- "$DESKTOP_TMP" "$DESKTOP_FINAL"
  DESKTOP_TMP=""
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "$APPS_DIR" >/dev/null 2>&1 || true
  fi

  # Also put a clickable launcher on the user's Desktop when that folder exists.
  DESKTOP_DIR="${XDG_DESKTOP_DIR:-}"
  if [[ -z "$DESKTOP_DIR" ]] && command -v xdg-user-dir >/dev/null 2>&1; then
    DESKTOP_DIR="$(xdg-user-dir DESKTOP 2>/dev/null || true)"
  fi
  [[ -n "$DESKTOP_DIR" ]] || DESKTOP_DIR="$HOME/Desktop"
  if [[ -d "$DESKTOP_DIR" ]]; then
    install -m 0755 "$DESKTOP_FINAL" "$DESKTOP_DIR/$APP_TITLE.desktop"
    printf 'เพิ่มทางลัดบนเดสก์ท็อปแล้วที่: %s\n' "$DESKTOP_DIR/$APP_TITLE.desktop"
  fi
  printf 'ติดตั้ง desktop entry แล้วที่: %s\n' "$DESKTOP_FINAL"
fi

printf 'ติดตั้ง %s แล้วที่: %s\n' "$APP_NAME" "$DEST"
if [[ -x "$DEST/$LAUNCHER" ]]; then
  printf 'รันได้ด้วย: %s\n' "$DEST/$LAUNCHER"
fi
