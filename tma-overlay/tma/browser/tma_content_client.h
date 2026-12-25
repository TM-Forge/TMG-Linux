// Owner: Time And Time Studio
// Date: 2026-10-13 15:05 +0700

#ifndef TMA_BROWSER_TMA_CONTENT_CLIENT_H_
#define TMA_BROWSER_TMA_CONTENT_CLIENT_H_

#include "content/shell/common/shell_content_client.h"

namespace tma {

class TmaContentClient : public content::ShellContentClient {
 public:
  TmaContentClient();
  TmaContentClient(const TmaContentClient&) = delete;
  TmaContentClient& operator=(const TmaContentClient&) = delete;
  ~TmaContentClient() override;
};

}  // namespace tma

#endif  // TMA_BROWSER_TMA_CONTENT_CLIENT_H_
