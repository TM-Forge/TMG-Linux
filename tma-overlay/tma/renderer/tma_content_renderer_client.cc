// Owner: Time And Time Studio
#include "tma/renderer/tma_content_renderer_client.h"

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
}  // namespace tma
