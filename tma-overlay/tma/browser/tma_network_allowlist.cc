// Owner: Time And Time Studio
#include "tma/browser/tma_network_allowlist.h"

#include <memory>
#include <optional>
#include <string_view>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/location.h"
#include "base/task/single_thread_task_runner.h"
#include "net/base/net_errors.h"
#include "net/url_request/redirect_info.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/mojom/url_response_head.mojom.h"
#include "third_party/blink/public/common/loader/url_loader_throttle.h"
#include "third_party/blink/public/platform/url_loader_throttle_provider.h"
#include "third_party/blink/public/platform/web_url.h"
#include "third_party/blink/public/platform/websocket_handshake_throttle.h"
#include "third_party/blink/public/platform/websocket_handshake_throttle_provider.h"
#include "url/url_constants.h"

namespace tma {
namespace {

bool HostMatchesDomain(std::string_view host, std::string_view domain) {
  return host == domain || (host.size() > domain.size() &&
                            host[host.size() - domain.size() - 1] == '.' &&
                            host.substr(host.size() - domain.size()) == domain);
}

bool IsLocalScheme(const GURL& url) {
  return url.SchemeIs(url::kFileScheme) || url.SchemeIs(url::kDataScheme) ||
         url.SchemeIs(url::kBlobScheme) ||
         url.SchemeIs(url::kFileSystemScheme) ||
         url.SchemeIs(url::kAboutScheme) || url.SchemeIs("chrome") ||
         url.SchemeIs("chrome-untrusted") || url.SchemeIs("devtools");
}

class NetworkAllowlistThrottle final : public blink::URLLoaderThrottle {
 public:
  NetworkAllowlistThrottle() = default;
  ~NetworkAllowlistThrottle() override = default;

  void WillStartRequest(network::ResourceRequest* request,
                        bool* defer) override {
    if (!IsAllowedNetworkURL(request->url)) {
      delegate_->CancelWithError(net::ERR_BLOCKED_BY_CLIENT,
                                 "Blocked by TMA network allowlist");
    }
  }

  void WillRedirectRequest(
      net::RedirectInfo* redirect_info,
      const network::mojom::URLResponseHead& response_head,
      bool* defer,
      network::HttpRequestHeadersUpdateParams* headers_update_params) override {
    if (!IsAllowedNetworkURL(redirect_info->new_url)) {
      delegate_->CancelWithError(net::ERR_BLOCKED_BY_CLIENT,
                                 "Redirect blocked by TMA network allowlist");
    }
  }
};

class NetworkAllowlistThrottleProvider final
    : public blink::URLLoaderThrottleProvider {
 public:
  explicit NetworkAllowlistThrottleProvider(
      std::unique_ptr<blink::URLLoaderThrottleProvider> inner)
      : inner_(std::move(inner)) {}

  std::unique_ptr<blink::URLLoaderThrottleProvider> Clone() override {
    return std::make_unique<NetworkAllowlistThrottleProvider>(
        inner_ ? inner_->Clone() : nullptr);
  }

  std::vector<std::unique_ptr<blink::URLLoaderThrottle>> CreateThrottles(
      base::optional_ref<const blink::LocalFrameToken> local_frame_token,
      const network::ResourceRequest& request) override {
    std::vector<std::unique_ptr<blink::URLLoaderThrottle>> throttles;
    if (inner_) {
      throttles = inner_->CreateThrottles(local_frame_token, request);
    }
    throttles.push_back(std::make_unique<NetworkAllowlistThrottle>());
    return throttles;
  }

  void SetOnline(bool is_online) override {
    if (inner_)
      inner_->SetOnline(is_online);
  }

 private:
  std::unique_ptr<blink::URLLoaderThrottleProvider> inner_;
};

class NetworkAllowlistWebSocketThrottle final
    : public blink::WebSocketHandshakeThrottle {
 public:
  explicit NetworkAllowlistWebSocketThrottle(
      scoped_refptr<base::SingleThreadTaskRunner> task_runner)
      : task_runner_(std::move(task_runner)) {}

  void ThrottleHandshake(const blink::WebURL& url,
                         const blink::WebSecurityOrigin& creator_origin,
                         const blink::WebSecurityOrigin& isolated_world_origin,
                         OnCompletion completion) override {
    std::optional<blink::WebString> error;
    if (!IsAllowedNetworkURL(blink::ToGURL(url))) {
      error = blink::WebString::FromUtf8("Blocked by TMA network allowlist");
    }
    task_runner_->PostTask(
        FROM_HERE, base::BindOnce(std::move(completion), std::move(error)));
  }

 private:
  const scoped_refptr<base::SingleThreadTaskRunner> task_runner_;
};

class NetworkAllowlistWebSocketThrottleProvider final
    : public blink::WebSocketHandshakeThrottleProvider {
 public:
  NetworkAllowlistWebSocketThrottleProvider() = default;

  std::unique_ptr<blink::WebSocketHandshakeThrottleProvider> Clone(
      scoped_refptr<base::SingleThreadTaskRunner> task_runner) override {
    return std::make_unique<NetworkAllowlistWebSocketThrottleProvider>();
  }

  std::unique_ptr<blink::WebSocketHandshakeThrottle> CreateThrottle(
      base::optional_ref<const blink::LocalFrameToken> local_frame_token,
      scoped_refptr<base::SingleThreadTaskRunner> task_runner) override {
    return std::make_unique<NetworkAllowlistWebSocketThrottle>(
        std::move(task_runner));
  }
};

}  // namespace

bool IsAllowedNetworkURL(const GURL& url) {
  if (!url.is_valid())
    return false;
  if (IsLocalScheme(url))
    return true;

  const bool network_scheme =
      url.SchemeIs(url::kHttpScheme) || url.SchemeIs(url::kHttpsScheme) ||
      url.SchemeIs(url::kWsScheme) || url.SchemeIs(url::kWssScheme);
  if (!network_scheme)
    return false;

  const std::string_view host = url.host();
  if (host == "localhost" || host == "127.0.0.1" || host == "::1") {
    return true;
  }

  constexpr std::string_view kAllowedDomains[] = {
                                                  "spotify.com", "scdn.co",
                                                  "spotifycdn.com",
                                                  "timeandtime.online"};
  for (std::string_view domain : kAllowedDomains) {
    if (HostMatchesDomain(host, domain))
      return true;
  }
  return false;
}

std::unique_ptr<blink::URLLoaderThrottle> CreateNetworkAllowlistThrottle() {
  return std::make_unique<NetworkAllowlistThrottle>();
}

std::unique_ptr<blink::URLLoaderThrottleProvider>
CreateNetworkAllowlistThrottleProvider(
    std::unique_ptr<blink::URLLoaderThrottleProvider> inner) {
  return std::make_unique<NetworkAllowlistThrottleProvider>(std::move(inner));
}

std::unique_ptr<blink::WebSocketHandshakeThrottleProvider>
CreateNetworkAllowlistWebSocketThrottleProvider() {
  return std::make_unique<NetworkAllowlistWebSocketThrottleProvider>();
}

}  // namespace tma
