// Owner: Time And Time Studio
#ifndef TMA_BROWSER_TMA_NETWORK_ALLOWLIST_H_
#define TMA_BROWSER_TMA_NETWORK_ALLOWLIST_H_

#include <memory>

#include "url/gurl.h"

namespace blink {
class URLLoaderThrottle;
class URLLoaderThrottleProvider;
class WebSocketHandshakeThrottleProvider;
}  // namespace blink

namespace tma {

// Allows local app assets and explicitly approved network hosts only.
bool IsAllowedNetworkURL(const GURL& url);

std::unique_ptr<blink::URLLoaderThrottle> CreateNetworkAllowlistThrottle();
std::unique_ptr<blink::URLLoaderThrottleProvider>
CreateNetworkAllowlistThrottleProvider(
    std::unique_ptr<blink::URLLoaderThrottleProvider> inner);
std::unique_ptr<blink::WebSocketHandshakeThrottleProvider>
CreateNetworkAllowlistWebSocketThrottleProvider();

}  // namespace tma

#endif  // TMA_BROWSER_TMA_NETWORK_ALLOWLIST_H_
