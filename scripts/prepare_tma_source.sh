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

for file in CHROMIUM_VERSION Makefile build.sh; do
  [[ -f "$SOURCE/$file" ]] || die "TMA source file is missing: $SOURCE/$file"
  cp -a "$SOURCE/$file" "$STAGE/"
done
cp -a "$SOURCE/scripts" "$STAGE/scripts"
cp -a "$SOURCE/tma" "$STAGE/tma"
cp -a "$ROOT/tma-overlay/." "$STAGE/"

# Preserve the external build output and Chromium cache while refreshing the
# TMA source and scripts from the sibling checkout.
rm -rf "$DEST/scripts" "$DEST/tma"
mkdir -p "$DEST"
cp -a "$STAGE/." "$DEST/"

printf 'Prepared TMA source from %s with the TMG integration overlay.\n' "$SOURCE"
