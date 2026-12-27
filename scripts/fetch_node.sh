#!/usr/bin/env bash
# Owner: Time And Time Studio
# Fetch the pinned official Node.js Linux x64 runtime for embedding in TMG.
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="${1:-$("$ROOT/scripts/node_version.sh")}"
[[ -n "$VERSION" ]] || { echo "error: NODE_VERSION is empty in build-settings.conf" >&2; exit 1; }

if [[ -n "${TMG_NODE_BIN:-}" ]]; then
  [[ -x "$TMG_NODE_BIN" ]] || { echo "error: TMG_NODE_BIN is not executable: $TMG_NODE_BIN" >&2; exit 1; }
  printf '%s\n' "$TMG_NODE_BIN"
  exit 0
fi

CACHE="${TMG_NODE_CACHE:-$ROOT/.tmforge-cache/node}"
BASE="${NODE_DIST_BASE:-https://nodejs.org/dist}"
ARCH="linux-x64"
TARBALL="node-v${VERSION}-${ARCH}.tar.xz"
TARGET="$CACHE/node-v${VERSION}-${ARCH}"
MARKER="$CACHE/$VERSION.ok"

if [[ -x "$TARGET" && -f "$MARKER" ]]; then
  printf '%s\n' "$TARGET"
  exit 0
fi

mkdir -p "$CACHE"
tmp="$(mktemp "$CACHE/.node.XXXXXX")"
sums="$(mktemp "$CACHE/.sums.XXXXXX")"
extract=""
cleanup() { rm -rf -- "$tmp" "$sums" ${extract:+"$extract"}; }
trap cleanup EXIT

curl -fsSL --retry 3 --retry-delay 2 -o "$tmp" "$BASE/v$VERSION/$TARBALL"
curl -fsSL --retry 3 --retry-delay 2 -o "$sums" "$BASE/v$VERSION/SHASUMS256.txt"
want="$(awk -v f="$TARBALL" '$2 == f { print $1; exit }' "$sums")"
got="$(sha256sum "$tmp" | awk '{ print $1 }')"
if [[ -z "$want" || "$want" != "$got" ]]; then
  echo "error: checksum mismatch for $TARBALL" >&2
  exit 1
fi

extract="$(mktemp -d "$CACHE/.extract.XXXXXX")"
tar -xJf "$tmp" -C "$extract" "node-v${VERSION}-${ARCH}/bin/node"
install -m 0755 "$extract/node-v${VERSION}-${ARCH}/bin/node" "$TARGET.new"
mv -f "$TARGET.new" "$TARGET"
touch "$MARKER"
printf '%s\n' "$TARGET"
