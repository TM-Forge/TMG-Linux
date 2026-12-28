#!/usr/bin/env bash
# TMG — build the shared TMA shell once, then pack TMG.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$ROOT/../.." && pwd)"
[[ -d "$REPO_ROOT/App/TMA" ]] || REPO_ROOT="$ROOT"
TMFORGE_SCRIPTS="$ROOT/scripts"
[[ -f "$TMFORGE_SCRIPTS/tma_ui.sh" ]] || TMFORGE_SCRIPTS="$REPO_ROOT/App/TMA/scripts"
source "$TMFORGE_SCRIPTS/tma_ui.sh"
source "$TMFORGE_SCRIPTS/tma_shared.sh"
# shellcheck disable=SC1091
source "$ROOT/scripts/build-settings.sh"
APP_OUTPUT_DIR="$(tmforge_app_output_dir "$ROOT")"
export TMFORGE_CLI_SUDO_POLICY=none
tma_ui_bootstrap 'TMG BUILD' "$REPO_ROOT" "$ROOT/build.log" "$0" "$@"
tma_ui_begin 'TMG BUILD'
tma_plan_singleton "action-${BASHPID}-build" 'TMG BUILD'
die() { printf 'error: %s\n' "$*" >&2; exit 1; }
log() { tma_log "$@"; }
case "${1:-}" in
  '') [[ $# -eq 0 ]] || die "usage: ./build.sh" ;;
  *) die "usage: ./build.sh" ;;
esac
log "Packing TMG (shared TMA runtime)"
"$ROOT/pack.sh"
VER="$APP_VERSION"
printf '\n==> build finished\n'
printf '  portable bundle       %s/tmg-%s/\n' "$APP_OUTPUT_DIR" "$VER"
printf '  tarball               %s/tmg-%s.tar.gz\n' "$APP_OUTPUT_DIR" "$VER"
printf '  run it now            %s/tmg-%s/run-tmg.sh\n' "$APP_OUTPUT_DIR" "$VER"
