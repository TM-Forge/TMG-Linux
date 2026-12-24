#!/usr/bin/env bash
set -euo pipefail
TMOS_SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TMOS_REPO_ROOT="$TMOS_SCRIPT_DIR"
while [[ $TMOS_REPO_ROOT != / && ( ! -f $TMOS_REPO_ROOT/config/release.conf || ! -f $TMOS_REPO_ROOT/build/tmos-cli.sh ) ]]; do TMOS_REPO_ROOT="$(dirname -- "$TMOS_REPO_ROOT")"; done
[[ -f $TMOS_REPO_ROOT/config/release.conf && -f $TMOS_REPO_ROOT/build/tmos-cli.sh ]] || { printf 'error: cannot locate TMOS repository root\n' >&2; exit 1; }
source "$TMOS_REPO_ROOT/App/TMA/scripts/tma_ui.sh"
tma_ui_bootstrap 'TMG WIDEVINE STAGE' "$TMOS_REPO_ROOT" "$TMOS_REPO_ROOT/App/TMG/tmg-widevine.log" "$0" "$@"
tma_ui_begin 'TMG WIDEVINE STAGE'
tma_plan_singleton "action-${BASHPID}-tmg-widevine-stage" 'TMG WIDEVINE STAGE'

die() { printf 'error: %s\n' "$*" >&2; exit 1; }

CHROMIUM_SRC="${CHROMIUM_SRC:-$HOME/chromium/src}"
TMA_OUT="${TMA_OUT:-$CHROMIUM_SRC/out/Default}"
[[ -d "$TMA_OUT" ]] || die "GN output directory is missing: $TMA_OUT"

work="$(mktemp -d -t tmg-widevine.XXXXXX)"
trap 'rm -rf "$work"' EXIT
deb="$work/chrome.deb"
printf 'TMG: downloading Widevine from the Google Chrome package\n'
curl -fsSL -o "$deb" https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb \
  || die "could not download the Widevine CDM package"
(
  cd "$work"
  ar x "$deb" data.tar.xz
  tar -xJf data.tar.xz \
    ./opt/google/chrome/WidevineCdm/manifest.json \
    ./opt/google/chrome/WidevineCdm/_platform_specific/linux_x64/libwidevinecdm.so
) || die "could not extract the Widevine CDM from $deb"
install -Dm644 \
  "$work/opt/google/chrome/WidevineCdm/_platform_specific/linux_x64/libwidevinecdm.so" \
  "$TMA_OUT/libwidevinecdm.so" \
  || die "could not place libwidevinecdm.so in $TMA_OUT"
install -Dm644 \
  "$work/opt/google/chrome/WidevineCdm/manifest.json" \
  "$TMA_OUT/manifest.json" \
  || die "could not place manifest.json in $TMA_OUT"
printf 'TMG: staged Widevine CDM in %s\n' "$TMA_OUT"
