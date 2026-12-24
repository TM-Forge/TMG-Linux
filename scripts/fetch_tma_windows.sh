#!/usr/bin/env bash
# Fetch and stage the TMA-Windows release runtime for TMG export.
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"

die() { printf 'fetch_tma_windows: %s\n' "$*" >&2; exit 1; }

if [[ -n ${TMA_WINDOWS_DIR:-} ]]; then
  candidate="$(cd -- "$TMA_WINDOWS_DIR" && pwd)"
  [[ -f "$candidate/tma.exe" ]] || die "TMA_WINDOWS_DIR has no tma.exe: $candidate"
  printf '%s\n' "$candidate"
  exit 0
fi

DEST="${1:-${TMOS_APP_WORK_ROOT:-$REPO_ROOT/.tmos-cache}/TMA-Windows/stage}"
if [[ -f "$DEST/tma.exe" ]]; then
  printf '%s\n' "$DEST"
  exit 0
fi

TAG="${TMA_WINDOWS_RELEASE_TAG:-latest}"
work="$(mktemp -d "${TMPDIR:-/tmp}/tma-windows-release.XXXXXX")"
cleanup() { rm -rf -- "$work"; }
trap cleanup EXIT

archive="$work/tma-windows.zip"
"$SCRIPT_DIR/fetch_github_release.sh" TMA-Windows 'tma-windows-*.zip' "$archive" "$TAG" >/dev/null

extract="$work/extract"
mkdir -p "$extract"
if command -v unzip >/dev/null 2>&1; then
  unzip -q "$archive" -d "$extract"
elif command -v python3 >/dev/null 2>&1; then
  python3 -m zipfile -e "$archive" "$extract"
else
  die "unzip or python3 is required to extract the TMA-Windows release"
fi

exe="$(find "$extract" -type f -name 'tma.exe' -print -quit)"
[[ -n "$exe" ]] || die "TMA-Windows release archive has no tma.exe"
src="$(dirname -- "$exe")"

rm -rf -- "$DEST"
mkdir -p "$DEST"
cp -a -- "$src/." "$DEST/"
[[ -f "$DEST/tma.exe" ]] || die "staged TMA-Windows runtime is missing tma.exe"
printf '%s\n' "$DEST"
