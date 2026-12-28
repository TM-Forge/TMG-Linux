#!/usr/bin/env bash
# Owner: Time And Time Studio
# Date: 2026-10-13 10:55 +0700
#
# Syncs the app, bundled TME/TSL templates, and metadata into an existing
# dist bundle without touching the packed Chromium app — use after ./pack.sh
# has run once and only the editor code changed:
#
#   ./update.sh          -> dist/tmg-<version>/ refreshed (+ .tar.gz)
#
# The `tmg` binary, content_shell.pak and the rest of the Chromium pack stay
# exactly as they are.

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
tma_ui_bootstrap 'TMG UPDATE' "$REPO_ROOT" "$ROOT/update.log" "$0" "$@"
tma_ui_begin 'TMG UPDATE'
tma_plan_singleton "action-${BASHPID}-update" 'TMG UPDATE'

die() { printf 'error: %s\n' "$*" >&2; exit 1; }
case "${ANDROID_RSA_BITS:-2048}" in 2048|3072|4096) ;; *) die "ANDROID_RSA_BITS must be 2048, 3072 or 4096 (got: ${ANDROID_RSA_BITS:-empty})" ;; esac

command -v node >/dev/null || die "node is required to read the version"
VER="$APP_VERSION"
DIST="$APP_OUTPUT_DIR"
OUT="$DIST/tmg-$VER"

[[ -d "$OUT" ]] || die "dist/tmg-$VER does not exist — run ./pack.sh first"
RUNTIME_VERSION="$(tr -d '[:space:]' < "$OUT/RUNTIME_VERSION")"
[[ -n "$RUNTIME_VERSION" ]] || die "RUNTIME_VERSION is missing in existing bundle"

printf 'Updating the node app in %s …\n' "$OUT"

rm -rf "$OUT/server" "$OUT/public" "$OUT/tool" "$OUT/TME" "$OUT/TSL"
cp -a "$ROOT/server"         "$OUT/server"
cp -a "$ROOT/public"         "$OUT/public"
cp -a "$ROOT/tool"           "$OUT/tool"
cp -a "$ROOT/TME"            "$OUT/TME"
cp -a "$ROOT/TSL"            "$OUT/TSL"
rm -rf "$OUT/TME/.git" "$OUT/TME/website" "$OUT/TSL/.git" "$OUT/TSL/website"
rm -rf "$OUT/TME/TSL" "$OUT/TME/node_modules"
printf '%s\n' "$VER" > "$OUT/APP_VERSION"
printf '%s\n' "$RUNTIME_VERSION" > "$OUT/RUNTIME_VERSION"
sed -E "s/^[[:space:]]*RUNTIME_VERSION[[:space:]]*=.*/RUNTIME_VERSION=$RUNTIME_VERSION/" "$ROOT/build-settings.conf" > "$OUT/build-settings.conf"
for api_file in api.json api.en.json api.th.json tsl-api.json tsl-api.en.json tsl-api.th.json; do
  [[ -f "$ROOT/$api_file" ]] && cp "$ROOT/$api_file" "$OUT/$api_file"
done
cp "$ROOT/run-tmg.sh"        "$OUT/run-tmg.sh"
cp "$ROOT/TMG.desktop"       "$OUT/TMG.desktop"
cp "$ROOT/public/favicon.svg" "$OUT/favicon.svg"

TMR_FOR_SETUP="$OUT/runtimes/$RUNTIME_VERSION/tmr-linux-setup"
[[ -x "$TMR_FOR_SETUP" ]] || die "missing TMR Linux setup template: $TMR_FOR_SETUP"
node "$ROOT/scripts/build-bundle-setup.cjs" --template "$TMR_FOR_SETUP" --out "$OUT/setup" \
  --name TMG --title TMG --version "$VER" --app-id tmg --launcher run-tmg.sh \
  --desktop-file TMG.desktop --icon-file favicon.svg --icon-rgba "$ROOT/packaging/setup-icon.rgba"
chmod +x "$OUT/setup"

chmod +x "$OUT/run-tmg.sh"

node "$TMFORGE_SCRIPTS/prepare_app_bundle.cjs" "$OUT" tmg "$VER"
command -v desktop-file-validate >/dev/null && desktop-file-validate "$OUT/TMG.desktop"

tar -C "$DIST" -czf "$DIST/tmg-$VER.tar.gz" "tmg-$VER"

printf '\n  folder    %s  (%s)\n' "$OUT"   "$(du -sh --apparent-size "$OUT" | cut -f1)"
printf '  tarball   %s  (%s)\n' "$DIST/tmg-$VER.tar.gz" "$(du -sh "$DIST/tmg-$VER.tar.gz" | cut -f1)"
printf '  node app synced, tmg binary untouched\n'
