// Owner: Time And Time Studio
#ifndef TMA_RENDERER_TMA_CONTENT_RENDERER_CLIENT_H_
#define TMA_RENDERER_TMA_CONTENT_RENDERER_CLIENT_H_

#include "content/shell/renderer/shell_content_renderer_client.h"

namespace tma {
class TmaContentRendererClient : public content::ShellContentRendererClient {
 public:
  TmaContentRendererClient();
  ~TmaContentRendererClient() override;
  std::unique_ptr<blink::URLLoaderThrottleProvider>
  CreateURLLoaderThrottleProvider(
      blink::URLLoaderThrottleProviderType provider_type) override;
  std::unique_ptr<blink::WebSocketHandshakeThrottleProvider>
  CreateWebSocketHandshakeThrottleProvider() override;

#if BUILDFLAG(ENABLE_MOJO_CDM)
  std::unique_ptr<media::KeySystemSupportRegistration> GetSupportedKeySystems(
      content::RenderFrame* render_frame,
      media::GetSupportedKeySystemsCB cb) override;
#endif
};
}  // namespace tma
#endif
