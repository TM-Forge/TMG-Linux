#!/usr/bin/env bash
# Owner: Time And Time Studio
# Date: 2026-10-13 10:45 +0700
#
# Runs the TMG Studio server and the TMG desktop app together.
# Bundle layout only: this script sits next to the `tmg` binary (dist/).
#
#   ./run-tmg.sh                 start server + app (server first, waits for health)
#
# The window is opened by the shared TMA runtime with the required
# --app-id, --size and --open-url options.
#
# Closing the app window stops the server, including a server this launcher
# found already running.
#
# Environment (passed through to the server):
#   TMG_PORT, TMG_HOME

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP="$ROOT/tma"

die() { printf 'error: %s\n' "$*" >&2; exit 1; }
log() { printf '==> %s\n' "$*"; }

NODE="$ROOT/node"
if [[ ! -x "$NODE" ]]; then
  NODE="$(command -v node 2>/dev/null || true)"
fi
[[ -n "$NODE" && -x "$NODE" ]] || die "bundled Node runtime not found (expected $ROOT/node)"
[[ -x "$APP" ]] || die "shared TMA runtime not found (expected $ROOT/tma); run pack.sh first"
[[ -n "${WAYLAND_DISPLAY:-}" ]] || die "WAYLAND_DISPLAY is not set; the TMG app needs a Wayland session"
[[ -f "$ROOT/server/server.js" ]] || die "server not found — run this from dist/"
APP_ID=tmg
LIFECYCLE="$ROOT/managed_app_lifecycle.sh"
[[ -f "$LIFECYCLE" ]] || LIFECYCLE="$ROOT/scripts/managed_app_lifecycle.sh"
[[ -f "$LIFECYCLE" ]] || LIFECYCLE="$ROOT/../TMA/scripts/managed_app_lifecycle.sh"
[[ -f "$LIFECYCLE" ]] || die "managed app lifecycle helper is missing"
source "$LIFECYCLE"
SYSTEMD_HELPER="$ROOT/app_server_systemd.sh"
[[ -f "$SYSTEMD_HELPER" ]] || SYSTEMD_HELPER="$ROOT/scripts/app_server_systemd.sh"
[[ -f "$SYSTEMD_HELPER" ]] || SYSTEMD_HELPER="$ROOT/../TMA/scripts/app_server_systemd.sh"
[[ -f "$SYSTEMD_HELPER" ]] || die "app server systemd helper is missing"
source "$SYSTEMD_HELPER"
tmforge_managed_begin "$APP_ID"

PORT="${TMG_PORT:-8652}"
BASE="http://127.0.0.1:$PORT"
health() { "$NODE" -e 'fetch(process.argv[1],{signal:AbortSignal.timeout(1000)}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))' "$BASE/api/health"; }
systemd_status=0
tmforge_ensure_systemd_server tmg "$BASE/api/health" || systemd_status=$?
((systemd_status == 1)) && die "TMG server unit exists but did not become ready"
# --- server -------------------------------------------------------------------
NODE_PID=""
if health; then
  printf 'TMG server already running on %s — reusing it.\n' "$BASE"
else
  printf 'Starting the TMG server on %s ...\n' "$BASE"
  "$NODE" "$ROOT/server/server.js" 9>&- &
  NODE_PID=$!
  for _ in $(seq 1 150); do
    if health; then break; fi
    if ! kill -0 "$NODE_PID" 2>/dev/null; then
      die "the TMG server exited early (see its output above)"
    fi
    sleep 0.1
  done
  health || die "the TMG server did not answer on $BASE"
fi

# --- app + cleanup ------------------------------------------------------------
exec "$APP" --app-id TMG --size 1280x720 --open-url "$BASE/" 9>&-
# The shared lifecycle exit hook stops the matching server and app processes.
