#!/usr/bin/env bash
set -euo pipefail

TMOS_UI_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../../.." && pwd)"
if [[ -f "$TMOS_UI_ROOT/App/TMA/scripts/tma_ui.sh" ]]; then
    source "$TMOS_UI_ROOT/App/TMA/scripts/tma_ui.sh"
    tma_ui_optional 'TMG CDM PREPARATION' "$0" "$@"
fi

die() { printf 'error: %s\n' "$*" >&2; exit 1; }

CHROMIUM_SRC="${CHROMIUM_SRC:-$HOME/chromium/src}"
CDM_RENDERER_BUILD="$CHROMIUM_SRC/components/cdm/renderer/BUILD.gn"
[[ -f "$CDM_RENDERER_BUILD" ]] || die "Chromium CDM renderer build file is missing: $CDM_RENDERER_BUILD"

if ! grep -Fqx '    "//tma/*",' "$CDM_RENDERER_BUILD"; then
  grep -Fqx '  visibility = [' "$CDM_RENDERER_BUILD" || die "could not find the renderer visibility list in $CDM_RENDERER_BUILD"
  sed -i '/^  visibility = \[$/a\    "//tma/*",' "$CDM_RENDERER_BUILD"
fi
grep -Fqx '    "//tma/*",' "$CDM_RENDERER_BUILD" || die "failed to add TMA to renderer visibility in $CDM_RENDERER_BUILD"
