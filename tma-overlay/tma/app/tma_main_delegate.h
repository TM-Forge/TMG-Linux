// Owner: Time And Time Studio
// Date: 2026-10-09 08:50 +0700

#ifndef TMA_APP_TMA_MAIN_DELEGATE_H_
#define TMA_APP_TMA_MAIN_DELEGATE_H_

#include <memory>
#include <optional>

#include "content/public/app/content_main_delegate.h"
#include "content/public/common/content_client.h"
#include "content/shell/app/shell_main_delegate.h"

namespace tma {

// Process-level entry point for every TMA process (browser, renderer, gpu, ...).
//
// Everything TMA does not need to change is inherited from Chromium's
// ShellMainDelegate, so TMA stays a thin shell on top of official Chromium
// source: no fork, no CEF, no Electron.
class TmaMainDelegate : public content::ShellMainDelegate {
 public:
  TmaMainDelegate();
  TmaMainDelegate(const TmaMainDelegate&) = delete;
  TmaMainDelegate& operator=(const TmaMainDelegate&) = delete;
  ~TmaMainDelegate() override;

  // content::ContentMainDelegate:
  std::optional<int> BasicStartupComplete() override;
  content::ContentClient* CreateContentClient() override;
  content::ContentBrowserClient* CreateContentBrowserClient() override;
  content::ContentRendererClient* CreateContentRendererClient() override;

 private:
  // Kept here rather than in ShellMainDelegate's own content_client_ member:
  // that one is private upstream, and the shell's client is replaced by
  // TmaContentClient (which registers the Widevine CDM when one is shipped
  // next to the binary — see tma/browser/tma_content_client.h).
  std::unique_ptr<content::ContentClient> tma_content_client_;
  std::unique_ptr<content::ContentRendererClient> tma_renderer_client_;
};

}  // namespace tma

#endif  // TMA_APP_TMA_MAIN_DELEGATE_H_
