#!/usr/bin/env bash
# Install this exported TMR native Linux game, replacing any previous copy.
# Also installs a desktop entry for the current user (application menu).
set -euo pipefail

APP_NAME=@APP_NAME@
APP_TITLE=@APP_TITLE@
APP_ID=@APP_ID@
EXEC_NAME=@EXEC_NAME@
ICON_SOURCE=@ICON_SOURCE@
STUDIO_NAME=@STUDIO_NAME@

SRC_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ROOT="${TMFORGE_GAMES_ROOT:-$HOME/$STUDIO_NAME}"
DEST="$ROOT/$APP_NAME"
DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
APPS_DIR="$DATA_HOME/applications"
ICON_DIR="$DATA_HOME/icons/hicolor/256x256/apps"

die() { printf 'install: %s\n' "$*" >&2; exit 1; }
TMP=""
cleanup() { [[ -z "$TMP" ]] || rm -rf -- "$TMP"; }
trap cleanup EXIT

[[ -x "$SRC_DIR/$EXEC_NAME" ]] || die "runtime executable not found next to install.sh: $EXEC_NAME"

mkdir -p -- "$ROOT"
TMP="$(mktemp -d "$ROOT/.${APP_NAME}.install.XXXXXX")"
cp -a -- "$SRC_DIR/$EXEC_NAME" "$TMP/$EXEC_NAME"
chmod 0755 -- "$TMP/$EXEC_NAME"
if [[ -n "$ICON_SOURCE" && -f "$SRC_DIR/$ICON_SOURCE" ]]; then
  cp -f -- "$SRC_DIR/$ICON_SOURCE" "$TMP/icon.png"
fi
if [[ -f "$SRC_DIR/$APP_NAME-setup" ]]; then
  cp -f -- "$SRC_DIR/$APP_NAME-setup" "$TMP/$EXEC_NAME-setup"
  chmod 0755 -- "$TMP/$EXEC_NAME-setup"
fi
printf '%s\n%s\n' "$APP_ID" "$APP_TITLE" > "$TMP/.tmforge-installed"
rm -rf -- "$DEST"
mv -- "$TMP" "$DEST"
TMP=""

mkdir -p -- "$APPS_DIR"
ICON_VALUE=""
if [[ -f "$DEST/icon.png" ]]; then
  mkdir -p -- "$ICON_DIR"
  cp -f -- "$DEST/icon.png" "$ICON_DIR/$APP_ID.png"
  ICON_VALUE="$APP_ID"
fi

DESKTOP="$APPS_DIR/$APP_ID.desktop"
DESKTOP_TMP="$DESKTOP.tmp.$$"
{
  printf '[Desktop Entry]\n'
  printf 'Type=Application\n'
  printf 'Name=%s\n' "$APP_TITLE"
  printf 'Comment=%s\n' "$APP_TITLE"
  printf 'Exec="%s"\n' "$DEST/$EXEC_NAME"
  if [[ -n "$ICON_VALUE" ]]; then printf 'Icon=%s\n' "$ICON_VALUE"; fi
  printf 'Terminal=false\n'
  printf 'Categories=Game;\n'
  printf 'StartupNotify=true\n'
  printf 'StartupWMClass=%s\n' "$APP_ID"
} > "$DESKTOP_TMP"
chmod 0644 -- "$DESKTOP_TMP"
mv -f -- "$DESKTOP_TMP" "$DESKTOP"
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APPS_DIR" >/dev/null 2>&1 || true
fi

printf 'Installed %s at: %s\n' "$APP_NAME" "$DEST"
printf 'Desktop entry: %s\n' "$DESKTOP"
