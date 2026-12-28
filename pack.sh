#!/usr/bin/env bash
# Owner: Time And Time Studio
# Date: 2026-10-13 10:50 +0700
#
# Packs the whole editor (app + server + desktop files) into one
# self-contained folder you can copy to another machine:
#
#   ./pack.sh                       -> dist/tmg-<version>/  (+ .tar.gz)
#
# Bundle layout (flat — the app binary sits next to run-tmg.sh):
#   run-tmg.sh  tma  content_shell.pak  ...   (shared TMA runtime, no packaged page)
#   server/  public/  tool/  TME/  TSL/  docs/  APP_VERSION  api.json  tsl-api.json
#   TMG.desktop  favicon.svg
#
# Everything needed at runtime (Node.js, TMA-Linux, TMA-Windows, TMR native
# templates, TME/TSL, fonts, docs and tools) is embedded in the bundle, so the
# installed app runs fully offline. A Wayland session and the usual Chromium
# runtime libs (GTK3 etc.) are still provided by the OS.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "$ROOT/scripts/build-settings.sh"
REPO_ROOT="$(cd -- "$ROOT/../.." && pwd)"
[[ -d "$REPO_ROOT/App/TMA" ]] || REPO_ROOT="$ROOT"
TMFORGE_SCRIPTS="$ROOT/scripts"
[[ -f "$TMFORGE_SCRIPTS/tma_ui.sh" ]] || TMFORGE_SCRIPTS="$REPO_ROOT/App/TMA/scripts"
source "$TMFORGE_SCRIPTS/tma_ui.sh"
APP_OUTPUT_DIR="$(tmforge_app_output_dir "$ROOT")"
tma_ui_bootstrap 'TMG PACK' "$REPO_ROOT" "$ROOT/pack.log" "$0" "$@"
tma_ui_begin 'TMG PACK'
tma_plan_singleton "action-${BASHPID}-pack" 'TMG PACK'
die() { printf 'error: %s\n' "$*" >&2; exit 1; }
case "${ANDROID_RSA_BITS:-2048}" in 2048|3072|4096) ;; *) die "ANDROID_RSA_BITS must be 2048, 3072 or 4096 (got: ${ANDROID_RSA_BITS:-empty})" ;; esac
source "$TMFORGE_SCRIPTS/tma_shared.sh"
tma_shared_ensure "$REPO_ROOT" >/dev/null || \
  die "shared TMA runtime is unavailable — publish a TMA-Linux release first"
APP_SRC="$(tma_shared_stage_dir "$REPO_ROOT")" || \
  die "shared TMA runtime is not built — publish a TMA-Linux release first"

[[ -x "$APP_SRC/tma" ]] || die "shared TMA binary is missing: $APP_SRC/tma"

VER="$APP_VERSION"
NAME="tmg-$VER"
DIST="$APP_OUTPUT_DIR"
OUT="$DIST/$NAME"

printf 'Packing %s …\n' "$NAME"
rm -rf "$OUT"
mkdir -p "$OUT"

# --- app (Chromium shell, flat) --------------------------------------------
cp -a "$APP_SRC/." "$OUT/"
rm -f -- "$OUT/browser.svg" "$OUT/tmb.svg" "$OUT/tmg.svg" "$OUT/tmg"
rm -f "$OUT/content_shell.log"

# --- Windows TMA shell for Export Windows -----------------------------------
TMA_WINDOWS_STAGE="$("$TMFORGE_SCRIPTS/fetch_tma_windows.sh")"
[[ -f "$TMA_WINDOWS_STAGE/tma.exe" ]] || die "TMA Windows runtime is missing tma.exe"
rm -rf "$OUT/tma-windows"
cp -a "$TMA_WINDOWS_STAGE" "$OUT/tma-windows"
rm -f "$OUT/tma-windows/install.bat"

# --- native runtime templates (TMG-Runtime release, latest at build time) ---
# RUNTIME_VERSION=latest resolves the newest TMG-Runtime release on every build;
# a numeric value pins that release. Templates are cached outside the repo root.
[[ -x "$ROOT/scripts/fetch_tmr.sh" ]] || die "scripts/fetch_tmr.sh is missing"
RUNTIME_VERSION="$("$ROOT/scripts/fetch_tmr.sh")" || die "could not fetch TMR native runtime templates"
RUNTIME_CACHE="$ROOT/.tmforge-cache/tmr/$RUNTIME_VERSION"

# --- baked font atlas -------------------------------------------------------
# tools/bake_font.py requires Python 3, uharfbuzz and freetype-py from
# tools/requirements.txt; stop packing if it fails.
FONT_DIR="$ROOT/TME/tme/templates/web/_font"
if [[ "${TMG_FORCE_FONT_BAKE:-0}" == 1 || ! -f "$FONT_DIR/kanit.png" || ! -f "$FONT_DIR/kanit.js" ]]; then
  command -v python3 >/dev/null || die "python3 is required to bake the PNG font atlas"
  python3 "$ROOT/tools/bake_font.py" || die "font atlas baking failed (see tools/requirements.txt)"
fi
NODE_VERSION="$("$ROOT/scripts/node_version.sh")" || die "could not read NODE_VERSION from build-settings.conf"
NODE_BIN="$("$ROOT/scripts/fetch_node.sh" "$NODE_VERSION")" || die "could not fetch the embedded Node.js runtime"
[[ -x "$NODE_BIN" ]] || die "embedded Node.js runtime is missing: $NODE_BIN"

# --- server + UI + metadata -------------------------------------------------
# server/paths.js resolves everything from the bundle root. Include the
# bundled TME/TSL templates so project creation works without a network.
cp -a "$ROOT/server"        "$OUT/server"
cp -a "$ROOT/public"        "$OUT/public"
cp -a "$ROOT/tool"          "$OUT/tool"
cp -a "$ROOT/docs"          "$OUT/docs"
mkdir -p "$OUT/runtimes"
cp -a "$RUNTIME_CACHE" "$OUT/runtimes/$RUNTIME_VERSION"
printf '%s\n' "$RUNTIME_VERSION" > "$OUT/RUNTIME_VERSION"
cp -a "$ROOT/TME"           "$OUT/TME"
cp -a "$ROOT/TSL"           "$OUT/TSL"
rm -rf "$OUT/TME/.git" "$OUT/TME/website" "$OUT/TSL/.git" "$OUT/TSL/website"
rm -rf "$OUT/TME/TSL" "$OUT/TME/node_modules"
printf '%s\n' "$VER" > "$OUT/APP_VERSION"
sed -E "s/^[[:space:]]*RUNTIME_VERSION[[:space:]]*=.*/RUNTIME_VERSION=$RUNTIME_VERSION/" "$ROOT/build-settings.conf" > "$OUT/build-settings.conf"
for api_file in api.json api.en.json api.th.json tsl-api.json tsl-api.en.json tsl-api.th.json; do
  [[ -f "$ROOT/$api_file" ]] && cp "$ROOT/$api_file" "$OUT/$api_file"
done
cp "$ROOT/run-tmg.sh"       "$OUT/run-tmg.sh"
cp "$ROOT/TMG.desktop"      "$OUT/TMG.desktop"
cp "$NODE_BIN"              "$OUT/node"
printf '%s\n' "$NODE_VERSION" > "$OUT/NODE_VERSION"
cp "$ROOT/public/favicon.svg" "$OUT/favicon.svg"
cp "$TMFORGE_SCRIPTS/app-process.cjs" "$TMFORGE_SCRIPTS/managed_app_lifecycle.sh" "$OUT/"

chmod +x "$OUT/run-tmg.sh" "$OUT/tma" "$OUT/node"

cp "$ROOT/install.sh" "$OUT/install.sh"
chmod +x "$OUT/install.sh"
TMR_FOR_SETUP="$OUT/runtimes/$RUNTIME_VERSION/tmr-linux-setup"
[[ -x "$TMR_FOR_SETUP" ]] || die "missing TMR Linux setup template: $TMR_FOR_SETUP"
node "$ROOT/scripts/build-bundle-setup.cjs" --template "$TMR_FOR_SETUP" --out "$OUT/setup" \
  --name TMG --title TMG --version "$VER" --app-id tmg --launcher run-tmg.sh \
  --desktop-file TMG.desktop --icon-file favicon.svg --icon-rgba "$ROOT/packaging/setup-icon.rgba"
chmod +x "$OUT/setup"
[[ -x "$OUT/setup" ]] || die "bundle setup binary is missing"
"$NODE_BIN" "$TMFORGE_SCRIPTS/prepare_app_bundle.cjs" "$OUT" tmg "$VER"
"$ROOT/scripts/verify_bundle.sh" "$OUT"
command -v desktop-file-validate >/dev/null && desktop-file-validate "$OUT/TMG.desktop"

# --- tarball for moving -----------------------------------------------------
tar -C "$DIST" -czf "$DIST/$NAME.tar.gz" "$NAME"

printf '\n  folder    %s  (%s)\n' "$OUT"   "$(du -sh --apparent-size "$OUT" | cut -f1)"
printf '  tarball   %s  (%s)\n' "$DIST/$NAME.tar.gz" "$(du -sh "$DIST/$NAME.tar.gz" | cut -f1)"
printf '\nOn the other machine:\n'
printf '  1. untar, then run:      ./run-tmg.sh\n'
printf '  2. run ./install.sh to install ~/TM-Forge/TMG and its desktop entry\n'
