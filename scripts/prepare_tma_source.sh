#!/usr/bin/env bash
set -euo pipefail

TMOS_UI_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../.." && pwd)"
if [[ -f "$TMOS_UI_ROOT/App/TMA/scripts/tma_ui.sh" ]]; then
    source "$TMOS_UI_ROOT/App/TMA/scripts/tma_ui.sh"
    tma_ui_optional 'TMG SOURCE PREPARATION' "$0" "$@"
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SOURCE="${TMA_SOURCE:-$ROOT/../TMA}"
DEST="$(tmos_app_work_dir "$ROOT")"
STAGE="$(mktemp -d -t tmg-tma-source.XXXXXX)"
trap 'rm -rf "$STAGE"' EXIT

die() { printf 'error: %s\n' "$*" >&2; exit 1; }

[[ -x "$SOURCE/build.sh" ]] || die "TMA source not found at $SOURCE"
[[ -d "$SOURCE/scripts" && -d "$SOURCE/tma" ]] || die "TMA source is incomplete at $SOURCE"
[[ -d "$ROOT/tma-overlay/tma" ]] || die "TMG integration overlay is missing at $ROOT/tma-overlay/tma"
[[ -f "$ROOT/tma-overlay/scripts/tmg_cdm_renderer_visibility.sh" ]] || die "TMG renderer hook is missing"
[[ -f "$ROOT/tma-overlay/scripts/tmg_stage_widevine_cdm.sh" ]] || die "TMG Widevine hook is missing"

for file in CHROMIUM_VERSION Makefile build.sh tma.conf; do
  [[ -f "$SOURCE/$file" ]] || die "TMA source file is missing: $SOURCE/$file"
  cp -a "$SOURCE/$file" "$STAGE/"
done
cp -a "$SOURCE/scripts" "$STAGE/scripts"
cp -a "$SOURCE/tma" "$STAGE/tma"
cp -a "$ROOT/tma-overlay/." "$STAGE/"

# Keep the sibling source GN arguments on separate lines.
sed -i '/^tma_startup_url = /s/)\\"tma_min_width = /)\\"\ntma_min_width = /' "$STAGE/scripts/setup_chromium.sh"

# Run TMG's renderer visibility hook during TMA setup, before gn gen.
[[ "$(grep -Fxc 'log "gn gen $TMA_OUT"' "$STAGE/scripts/setup_chromium.sh")" -eq 1 ]] \
  || die "could not find TMA's GN generation point"
sed -i '/^log "gn gen \$TMA_OUT"$/i\  "$SCRIPT_DIR/tmg_cdm_renderer_visibility.sh"' "$STAGE/scripts/setup_chromium.sh"
grep -Fqx '  "$SCRIPT_DIR/tmg_cdm_renderer_visibility.sh"' "$STAGE/scripts/setup_chromium.sh" \
  || die "failed to install TMG's renderer visibility hook"

# Stage Widevine inside TMA's one-command flow, after compile and before package.
[[ "$(grep -Fxc '    step "4/4 package"' "$STAGE/build.sh")" -eq 1 ]] \
  || die "could not find TMA's package step"
sed -i '/^    step "4\/4 package"$/i\    "$SCRIPT_DIR/scripts/tmg_stage_widevine_cdm.sh"' "$STAGE/build.sh"
grep -Fqx '    "$SCRIPT_DIR/scripts/tmg_stage_widevine_cdm.sh"' "$STAGE/build.sh" \
  || die "failed to install TMG's Widevine hook"

# Preserve the external build output and Chromium cache while refreshing the
# TMA source and scripts from the sibling checkout.
rm -rf "$DEST/scripts" "$DEST/tma"
mkdir -p "$DEST"
cp -a "$STAGE/." "$DEST/"

printf 'Prepared TMA source from %s with the TMG integration overlay.\n' "$SOURCE"
