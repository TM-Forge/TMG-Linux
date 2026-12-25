// Owner: Time And Time Studio
// Date: 2026-10-13 15:05 +0700

#ifndef TMA_BROWSER_TMA_CONTENT_CLIENT_H_
#define TMA_BROWSER_TMA_CONTENT_CLIENT_H_

#include <vector>

#include "content/shell/common/shell_content_client.h"

namespace tma {

// The shell's ContentClient, plus the one thing stock content shell never
// does: registering a Content Decryption Module. content/shell's
// ShellContentClient leaves ContentClient::AddContentDecryptionModules()
// untouched (content/shell/common/shell_content_client.h), so the CDM
// registry stays empty and requestMediaKeySystemAccess('com.widevine.alpha')
// answers NotSupported however the media layer was built — which is why a
// Widevine-enabled binary still could not play protected media until this
// class existed. Chrome itself registers from its component installer
// (chrome/browser/component_updater/widevine_cdm_component_installer.cc);
// a display shell has no component installer, so the one CDM it can have
// is the file shipped next to the binary.
class TmaContentClient : public content::ShellContentClient {
 public:
  TmaContentClient();
  TmaContentClient(const TmaContentClient&) = delete;
  TmaContentClient& operator=(const TmaContentClient&) = delete;
  ~TmaContentClient() override;

  // content::ContentClient:
  void AddContentDecryptionModules(
      std::vector<content::CdmInfo>* cdms,
      std::vector<media::CdmHostFilePath>* cdm_host_file_paths) override;
};

}  // namespace tma

#endif  // TMA_BROWSER_TMA_CONTENT_CLIENT_H_
