// Owner: Time And Time Studio
#include "tma/renderer/tma_content_renderer_client.h"

#include <utility>

#include "components/cdm/renderer/key_system_support_update.h"
#include "tma/browser/tma_network_allowlist.h"

namespace tma {
TmaContentRendererClient::TmaContentRendererClient()
    : content::ShellContentRendererClient(false) {}
TmaContentRendererClient::~TmaContentRendererClient() = default;
std::unique_ptr<blink::URLLoaderThrottleProvider>
TmaContentRendererClient::CreateURLLoaderThrottleProvider(
    blink::URLLoaderThrottleProviderType provider_type) {
  return CreateNetworkAllowlistThrottleProvider(
      content::ShellContentRendererClient::CreateURLLoaderThrottleProvider(
          provider_type));
}

std::unique_ptr<blink::WebSocketHandshakeThrottleProvider>
TmaContentRendererClient::CreateWebSocketHandshakeThrottleProvider() {
  return CreateNetworkAllowlistWebSocketThrottleProvider();
}


#if BUILDFLAG(ENABLE_MOJO_CDM)
std::unique_ptr<media::KeySystemSupportRegistration>
TmaContentRendererClient::GetSupportedKeySystems(
    content::RenderFrame* render_frame,
    media::GetSupportedKeySystemsCB cb) {
  // Stock shell only exposes ExternalClearKey for tests. Subscribe to the
  // browser CDM registry using Chromium's desktop implementation, so Blink
  // sees the capabilities of the bundled Widevine CDM and subsequent updates.
  return cdm::GetSupportedKeySystemsUpdates(render_frame,
                                           /*can_persist_data=*/false,
                                           std::move(cb));
}
#endif
}  // namespace tma
