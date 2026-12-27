#!/usr/bin/env bash
# Fetch the latest TMA-Windows GitHub release runtime for TMG export.
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"

# shellcheck disable=SC1091
source "$SCRIPT_DIR/build-settings.sh"
die() { printf 'fetch_tma_windows: %s\n' "$*" >&2; exit 1; }

DEST="${1:-${TMFORGE_APP_WORK_ROOT:-$REPO_ROOT/.tma-windows-release}/TMA-Windows/stage}"

work="$(mktemp -d "${TMPDIR:-/tmp}/tma-windows-release.XXXXXX")"
cleanup() { rm -rf -- "$work"; }
trap cleanup EXIT

archive="$work/tma-windows.zip"
tma_version="${TMA_VERSION:-latest}"
if [[ "$tma_version" != "latest" && "$tma_version" != v* ]]; then tma_version="v$tma_version"; fi
"$SCRIPT_DIR/fetch_github_release.sh" TMA-Windows 'tma-windows-*.zip' "$archive" "$tma_version" >/dev/null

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
