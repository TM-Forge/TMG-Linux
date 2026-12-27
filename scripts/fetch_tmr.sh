#!/usr/bin/env bash
# Owner: Time And Time Studio
# Fetch TMG-Runtime native runtime templates for native export at build time.
# RUNTIME_VERSION=latest resolves the latest GitHub release; a numeric value pins it.
# Returns the resolved version on stdout; templates live in .tmforge-cache/tmr/<version>.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck disable=SC1091
source "$ROOT/scripts/build-settings.sh"
VERSION="${1:-${RUNTIME_VERSION:-latest}}"
if [[ "$VERSION" == "latest" ]]; then
  API_BASE="${TMR_API_BASE:-https://api.github.com/repos/TM-Forge/TMG-Runtime}"
  headers=(-H 'Accept: application/vnd.github+json' -H 'User-Agent: TMG-release-fetch')
  if [[ -n "${GITHUB_TOKEN:-}" ]]; then headers+=(-H "Authorization: Bearer $GITHUB_TOKEN"); fi
  release_json="$(curl -fsSL --retry 3 --retry-delay 2 "${headers[@]}" "$API_BASE/releases/latest")" ||
    { echo "error: cannot resolve latest TMG-Runtime release" >&2; exit 1; }
  VERSION="$(printf '%s' "$release_json" | sed -nE 's/.*"tag_name"[[:space:]]*:[[:space:]]*"v?([^"]+)".*/\1/p' | head -n1)"
  [[ -n "$VERSION" ]] || { echo "error: could not read tag_name from latest TMG-Runtime release" >&2; exit 1; }
fi
VERSION="${VERSION#v}"
[[ -n "$VERSION" ]] || { echo "error: RUNTIME_VERSION is empty in build-settings.conf" >&2; exit 1; }
DEST="$ROOT/.tmforge-cache/tmr/$VERSION"
BASE="${TMR_RELEASE_BASE:-https://github.com/TM-Forge/TMG-Runtime/releases/download/v$VERSION}"
mkdir -p "$DEST"

ASSETS=(tmr-linux tmr-linux-setup tmr-windows.exe tmr-windows-setup.exe tmr-android-template.apk tmr-manifest.json)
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
chmod 755 "$DEST/tmr-linux" "$DEST/tmr-linux-setup"
echo "TMR $VERSION (latest requested: $([[ "${1:-${RUNTIME_VERSION:-latest}}" == "latest" ]] && echo yes || echo no)) templates ready in $DEST" >&2
printf '%s\n' "$VERSION"
