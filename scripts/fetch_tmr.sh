#!/usr/bin/env bash
# Owner: Time And Time Studio
# Fetch pinned TMG-Runtime release templates for native export.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck disable=SC1091
source "$ROOT/scripts/build-settings.sh"
if [[ -z "${RUNTIME_VERSION:-}" && -f "$ROOT/RUNTIME_VERSION" ]]; then
  RUNTIME_VERSION="$(tr -d '[:space:]' < "$ROOT/RUNTIME_VERSION")"
fi
VERSION="${1:-${RUNTIME_VERSION:-}}"
[[ -n "$VERSION" ]] || { echo "error: RUNTIME_VERSION is empty in build-settings.conf" >&2; exit 1; }
DEST="$ROOT/runtimes/$VERSION"
BASE="${TMR_RELEASE_BASE:-https://github.com/TM-Forge/TMG-Runtime/releases/download/v$VERSION}"
mkdir -p "$DEST"

ASSETS=(tmr-linux tmr-linux-setup tmr-windows.exe tmr-windows-setup.exe tmr-android-template.apk tmr-manifest.json)
# Manifest and all templates must exist for a complete native export; allow
# callers to opt out of the manifest check if needed.
for asset in "${ASSETS[@]}"; do
  target="$DEST/$asset"
  if [[ "$asset" == *.json ]]; then
    if [[ -s "$target" ]]; then continue; fi
    tmp="$target.tmp.$$"
    if ! curl -fsSL --retry 2 --max-time 60 -o "$tmp" "$BASE/$asset"; then
      rm -f "$tmp"
      echo "error: failed to download $BASE/$asset" >&2
      exit 1
    fi
    mv -f "$tmp" "$target"
    continue
  fi
  if [[ -s "$target" && -s "$target.sha256" ]]; then
    want="$(awk '{print $1}' "$target.sha256")"
    got="$(sha256sum "$target" | awk '{print $1}')"
    if [[ "$want" == "$got" ]]; then continue; fi
  fi
  tmp="$target.tmp.$$"
  if ! curl -fsSL --retry 2 --max-time 180 -o "$tmp" "$BASE/$asset"; then
    rm -f "$tmp"
    echo "error: failed to download $BASE/$asset" >&2
    exit 1
  fi
  if ! curl -fsSL --retry 2 --max-time 60 -o "$tmp.sha" "$BASE/$asset.sha256"; then
    rm -f "$tmp" "$tmp.sha"
    echo "error: failed to download $BASE/$asset.sha256" >&2
    exit 1
  fi
  want="$(awk '{print $1}' "$tmp.sha")"
  got="$(sha256sum "$tmp" | awk '{print $1}')"
  rm -f "$tmp.sha"
  if [[ -z "$want" || "$want" != "$got" ]]; then
    rm -f "$tmp"
    echo "error: checksum mismatch for $asset" >&2
    exit 1
  fi
  mv -f "$tmp" "$target"
  printf '%s  %s\n' "$got" "$asset" > "$target.sha256"
done
echo "TMR $VERSION templates ready in $DEST"
