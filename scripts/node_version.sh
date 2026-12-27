#!/usr/bin/env bash
# Print the configured Node.js version for the TMG build.
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
NODE_VERSION=""
if [[ -f "$ROOT/build-settings.conf" ]]; then
  # shellcheck disable=SC1091
  source "$ROOT/build-settings.conf"
fi
if [[ -n "${TMG_NODE_VERSION:-}" ]]; then
  NODE_VERSION="$TMG_NODE_VERSION"
fi
NODE_VERSION="${NODE_VERSION#v}"
[[ -n "$NODE_VERSION" ]] || { echo "error: NODE_VERSION is not set in build-settings.conf" >&2; exit 1; }
printf '%s\n' "$NODE_VERSION"
