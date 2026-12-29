#!/usr/bin/env bash
# Run the complete TMG test checklist. Exits non-zero if any suite fails.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

BROWSER="${TMG_CHROMIUM:-/usr/bin/brave-origin-stable}"
export TMG_CHROMIUM="${TMG_CHROMIUM:-$BROWSER}"
export TME_CHROMIUM="${TME_CHROMIUM:-$BROWSER}"
if [[ -z "${TMR_RUNTIME_DIR:-}" ]]; then
  # shellcheck disable=SC1091
  source "$ROOT/scripts/build-settings.sh" 2>/dev/null || true
  _TMR_VER="${RUNTIME_VERSION:-}"
  if [[ -z "$_TMR_VER" && -f "$ROOT/RUNTIME_VERSION" ]]; then _TMR_VER="$(tr -d '[:space:]' < "$ROOT/RUNTIME_VERSION" 2>/dev/null || true)"; fi
  if [[ "$_TMR_VER" == "latest" ]]; then
    if [[ -f "$HOME/TM-Forge/TMG/RUNTIME_VERSION" ]]; then _TMR_VER="$(tr -d '[:space:]' < "$HOME/TM-Forge/TMG/RUNTIME_VERSION" 2>/dev/null || true)"; fi
    if [[ -z "$_TMR_VER" || "$_TMR_VER" == "latest" ]]; then _TMR_VER="$(ls -1 "$ROOT/.tmforge-cache/tmr" 2>/dev/null | sort -V | tail -1 || true)"; fi
  fi
  if [[ -n "$_TMR_VER" && -d "/home/timeandtimestudio/TM-Forge/TMG/runtimes/$_TMR_VER" ]]; then
    export TMR_RUNTIME_DIR="/home/timeandtimestudio/TM-Forge/TMG/runtimes/$_TMR_VER"
  elif [[ -n "$_TMR_VER" && -d "$ROOT/.tmforge-cache/tmr/$_TMR_VER" ]]; then
    export TMR_RUNTIME_DIR="$ROOT/.tmforge-cache/tmr/$_TMR_VER"
  fi
fi
# Optional dev-only tmr-vm runner (built from ../TMG-Runtime via `./build.sh vm`).
if [[ -z "${TMR_VM_BIN:-}" && -x "$ROOT/../TMG-Runtime/build/tmr-vm" ]]; then
  export TMR_VM_BIN="$ROOT/../TMG-Runtime/build/tmr-vm"
fi

TMP="$(mktemp -d "${TMPDIR:-/tmp}/tmg-test-all-XXXXXX")"
trap 'rm -rf "$TMP"' EXIT
PASS=0; FAIL=0; SKIP=0
declare -a FAILED=()

run() {
  local name="$1"; shift
  local log="$TMP/$((PASS+FAIL+SKIP))-$RANDOM.log"
  if "$@" >"$log" 2>&1; then
    if grep -q '^SKIP:' "$log"; then
      local reason
      reason="$(grep -m1 '^SKIP:' "$log")"
      SKIP=$((SKIP+1)); printf '[SKIP] %s — %s\n' "$name" "$reason"
    else
      PASS=$((PASS+1)); printf '[PASS] %s\n' "$name"
    fi
  else
    FAIL=$((FAIL+1)); FAILED+=("$name"); printf '[FAIL] %s\n' "$name"
    tail -30 "$log" | sed 's/^/       /'
  fi
}

run "TMG / Docs markdown + View menu" node --test tests/docs-markdown.test.cjs
run "TMG / JSON app state files" node --test tests/json-state-files.cjs
run "TMG / Project settings files" node --test tests/project-settings-files.cjs
run "TMG / GitHub push + revert service" node --test tests/github-push.test.cjs
run "TMG / Android signing key API" node --test tests/android-key.test.cjs
run "TMG / HTML game export" node --test tests/game-export.cjs
run "TMG / Docs browser UI" node --test tests/docs-browser.cjs
run "TMG / Explorer browser UI" node --test tests/explorer-browser.cjs
run "TMG / GitHub browser dialog (centered Back, revert)" node --test tests/github-browser.cjs
run "TMG / JSON state browser sync" node --test tests/json-state-browser.cjs
run "TMG / Language files + TMG Settings + auto-detect" node --test tests/language-browser.cjs
run "TMG / Project open/new/loading bar" node --test tests/project-loading-browser.cjs
run "TMG / Start screen covers editor from first paint" node --test tests/start-screen-browser.cjs
run "TMG / Project settings browser UI + APK signing key" node --test tests/project-settings-browser.cjs
run "TMG / Docs sidebar tabs" node --test tests/docs-sidebar-browser.cjs
run "TMG / Editor metrics, scroll sync and editing" node --test tests/editor-browser.cjs
run "TMG / Preview tab, many tabs, caret alignment" node --test tests/preview-tab-browser.cjs
run "TMG / Autocomplete + signature help" node --test tests/autocomplete-data.test.cjs tests/autocomplete-browser.cjs
run "TMG / Profiler app-only metrics" node --test tests/profiler-browser.cjs
run "Pixel Editor / Import PNG expands paper for large images" node --test tests/pixel-import-browser.cjs
run "Pixel Editor / Close Project + session snapshot" node --test tests/pixel-project-browser.cjs
run "TMG / Pixel, Tile Map, Tile Set tools" node --test tests/tile-tools-browser.cjs
run "TMG / Tool project state" node --test tests/tool-project-state-browser.cjs
run "Sound Tool / Synth, clips, render, notes" node tests/sound-core.test.mjs
run "Sound Tool / Voice denoiser" node --test tests/sound-voice-denoiser.test.mjs
run "Sound Tool / Audio DSP" node --test tests/sound-audio.test.cjs
run "Sound Tool / Browser UI (TME host canvas)" node --test tests/sound-browser.cjs
run "TSL / Strict compiler" node TSL/tests/strict/strict.test.js
mapfile -t TSL_FILES < <(find TSL/tests -name '*.test.js' ! -path '*/strict/*' | sort)
run "TSL / Lexer, parser, AST, validator, generator, CLI, integration" node --test "${TSL_FILES[@]}"
mapfile -t TME_FILES < <(find TME/tests -maxdepth 1 \( -name '*.test.js' -o -name '*.test.cjs' \) | sort)
run "TME / Runtime unit tests (build, wasm bundle, input, audio, render, loop)" node --test "${TME_FILES[@]}"
run "TME / WebAssembly browser smoke" node --test TME/tests/browser-smoke.cjs
run "Native export / TMR packaging" node tests/native-export.cjs
run "Native export / Android APK" node tests/native-android.cjs
run "TSL / Native VM conformance" node tests/tsl-conformance.cjs

# Installed desktop app smoke (only when the TMG server is running on 8652).
if curl -fsS --max-time 3 http://127.0.0.1:8652/api/health >/dev/null 2>&1; then
  smoke="$TMP/installed-smoke.log"
  if (
    [[ -x "$HOME/TM-Forge/TMG/node" ]] &&
    curl -fsS --max-time 3 http://127.0.0.1:8652/api/languages | grep -q '"code":"en"' &&
    curl -fsS --max-time 3 http://127.0.0.1:8652/api/languages | grep -q '"code":"th"' &&
    curl -fsS --max-time 3 http://127.0.0.1:8652/api/language/th | grep -q 'ไฟล์' &&
    curl -fsS --max-time 3 http://127.0.0.1:8652/docs/sound.json | grep -q 'Note Clip' &&
    curl -fsS --max-time 3 http://127.0.0.1:8652/api/tme-api/items | grep -q '"name":"hitbox"' &&
    curl -fsS --max-time 3 http://127.0.0.1:8652/api/tme-api/items | grep -q '"name":"checkhit"' &&
    { [[ ! -d "$HOME/TM-Forge/TMG/locales" ]] || { echo 'unexpected locales/ directory in installed TMG bundle'; false; }; }
  ) >"$smoke" 2>&1; then
    PASS=$((PASS+1)); echo '[PASS] Installed TMG desktop app smoke (bundled node, health, languages, docs, API, no locales dir)'
  else
    FAIL=$((FAIL+1)); FAILED+=("Installed TMG desktop app smoke"); echo '[FAIL] Installed TMG desktop app smoke'
    tail -20 "$smoke" | sed 's/^/       /'
  fi
else
  SKIP=$((SKIP+1)); echo '[SKIP] Installed TMG desktop app smoke — server not running on port 8652'
fi

echo
echo "CHECKLIST: $PASS passed, $FAIL failed, $SKIP skipped"
if (( FAIL > 0 )); then
  printf 'FAILED: %s\n' "${FAILED[@]}"
  exit 1
fi
