#!/usr/bin/env bash
# Verify that a packed TMG bundle contains every offline runtime dependency.
set -euo pipefail
BUNDLE="${1:-}"
[[ -n "$BUNDLE" && -d "$BUNDLE" ]] || { echo "usage: $0 <bundle-dir>" >&2; exit 1; }
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
RUNTIME_VERSION="$(tr -d '[:space:]' < "$BUNDLE/RUNTIME_VERSION" 2>/dev/null || true)"
if [[ -z "$RUNTIME_VERSION" ]]; then
  # shellcheck disable=SC1091
  source "$ROOT/scripts/build-settings.sh" 2>/dev/null || true
  RUNTIME_VERSION="${RUNTIME_VERSION:-$(tr -d '[:space:]' < "$ROOT/RUNTIME_VERSION" 2>/dev/null || true)}"
fi

die() { printf 'verify_bundle: %s\n' "$*" >&2; exit 1; }

for rel in \
  run-tmg.sh tma node NODE_VERSION RUNTIME_VERSION APP_VERSION setup build-settings.conf \
  server/server.js server/native/export.js server/native/apksign.js \
  public/lang/tmg.en public/lang/tmg.th \
  public/usage-docs.th.html public/docs/tsl.th.json public/docs/tme.th.json \
  api.json api.th.json tsl-api.json tsl-api.th.json \
  tool/sound/index.html tool/sound/audio-core.js \
  docs/SOUND_TOOL.md docs/SOUND_TOOL.th.md docs/NATIVE_EXPORT.md \
  TME/tme/templates/web/_font/kanit.png TME/tme/templates/web/_font/kanit.js \
  TME/tme/templates/web/temf.wasm TME/tme/src/temf/runtime.js \
  TME/tme/src/build/wasm-bundle.js TSL/src/tslb.js \
  tma-windows/tma.exe \
  tma-windows/vulkan-1.dll \
  tma-windows/vk_swiftshader.dll \
  tma-windows/vk_swiftshader_icd.json \
  "runtimes/$RUNTIME_VERSION/tmr-linux" \
  "runtimes/$RUNTIME_VERSION/tmr-linux-setup" \
  "runtimes/$RUNTIME_VERSION/tmr-windows.exe" \
  "runtimes/$RUNTIME_VERSION/tmr-windows-setup.exe" \
  "runtimes/$RUNTIME_VERSION/tmr-android-template.apk" \
  "runtimes/$RUNTIME_VERSION/tmr-manifest.json"
do
  [[ -e "$BUNDLE/$rel" ]] || die "missing embedded file: $rel"
done

for removed in TME/tme/src/temf/runtime-webgl.js TME/tme/src/temf/runtime-webgpu.js TME/tme/src/build/compact-runtime.js; do
  [[ ! -e "$BUNDLE/$removed" ]] || die "legacy TME runtime still bundled: $removed"
done

[[ -x "$BUNDLE/tma" ]] || die "tma is not executable"
[[ -x "$BUNDLE/node" ]] || die "bundled node is not executable"
ANDROID_RSA_BITS="$(sed -nE 's/^[[:space:]]*ANDROID_RSA_BITS[[:space:]]*=[[:space:]]*([^#[:space:]]+).*/\1/p' "$BUNDLE/build-settings.conf" | head -n1)"
case "${ANDROID_RSA_BITS:-2048}" in 2048|3072|4096) ;; *) die "ANDROID_RSA_BITS in bundle build-settings.conf must be 2048, 3072 or 4096" ;; esac
"$BUNDLE/node" --version >/dev/null 2>&1 || die "bundled node does not run"
NODE_VERSION="$(tr -d '[:space:]' < "$BUNDLE/NODE_VERSION")"
GOT_NODE_VERSION="$("$BUNDLE/node" --version | tr -d '[:space:]')"
[[ "$GOT_NODE_VERSION" == "v$NODE_VERSION" ]] || die "embedded node version $GOT_NODE_VERSION does not match NODE_VERSION v$NODE_VERSION"
printf 'verify_bundle: OK (%s)\n' "$BUNDLE"
