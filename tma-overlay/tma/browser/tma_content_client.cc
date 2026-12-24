// Owner: Time And Time Studio
// Date: 2026-10-13 15:05 +0700

#include "tma/browser/tma_content_client.h"

#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include "base/base_paths.h"
#include "base/containers/flat_set.h"
#include "base/files/file_util.h"
#include "base/json/json_reader.h"
#include "base/path_service.h"
#include "base/strings/string_split.h"
#include "base/values.h"
#include "base/version.h"
#include "content/public/common/cdm_info.h"
#include "media/base/cdm_capability.h"
#include "media/base/content_decryption_module.h"
#include "media/base/encryption_scheme.h"
#include "media/base/video_codecs.h"
#include "media/cdm/cdm_type.h"
#include "media/cdm/supported_audio_codecs.h"
#include "media/media_buildflags.h"

namespace tma {

namespace {

// The key system string. Chromium keeps the constant in
// third_party/widevine/cdm/widevine_cdm_common.h, which only builds when the
// Widevine third_party is checked out — the literal costs nothing and cannot
// drift (the name is fixed by the Widevine specification).
constexpr char kWidevineKeySystem[] = "com.widevine.alpha";

// Display name and CdmType token, also from widevine_cdm_common.h — same
// values Google Chrome registers. The type token isolates Widevine's storage
// and processes from any other CDM an embedder might add later.
constexpr char kWidevineDisplayName[] = "Widevine Content Decryption Module";
constexpr media::CdmType kWidevineType{0x05d908e5dcca9960ull,
                                       0xcd92d30eac98157aull};

// Where a CDM (manifest + library) may sit relative to the executable. Two
// layouts, both Google's own: the layout Google Chrome installs under its
// own directory (WidevineCdm/manifest.json +
// WidevineCdm/_platform_specific/linux_x64/libwidevinecdm.so), and a flat
// copy of those two files beside the binary. Absent in an ordinary TMA
// build — registration is then skipped and the shell behaves exactly as
// stock content shell does.
bool FindWidevineCdm(base::FilePath* library_path,
                     base::FilePath* manifest_path) {
  base::FilePath exe_dir;
  if (!base::PathService::Get(base::DIR_EXE, &exe_dir)) {
    return false;
  }
  const base::FilePath bundled_dir = exe_dir.AppendASCII("WidevineCdm");
  const base::FilePath bundled_library =
      bundled_dir.AppendASCII("_platform_specific")
          .AppendASCII("linux_x64")
          .AppendASCII("libwidevinecdm.so");
  const base::FilePath bundled_manifest =
      bundled_dir.AppendASCII("manifest.json");
  if (base::PathExists(bundled_library) &&
      base::PathExists(bundled_manifest)) {
    *library_path = bundled_library;
    *manifest_path = bundled_manifest;
    return true;
  }
  const base::FilePath flat_library =
      exe_dir.AppendASCII("libwidevinecdm.so");
  const base::FilePath flat_manifest = exe_dir.AppendASCII("manifest.json");
  if (base::PathExists(flat_library) && base::PathExists(flat_manifest)) {
    *library_path = flat_library;
    *manifest_path = flat_manifest;
    return true;
  }
  return false;
}

// Builds the CdmCapability from the CDM's own manifest.json, the way
// chrome/common/media/cdm_registration.cc does on desktop Linux. On Linux
// there is no other source: CdmRegistryImpl::LazyInitializeCapability
// (content/browser/media/cdm_registry_impl.cc) answers every software-secure
// query with kUnknown — a CDM registered with nullopt capability is
// therefore "unsupported" forever, and pages see "No supported keysystem was
// found". Everything below mirrors ParseCdmManifest() field for field,
// except the interface-version compatibility check: this shell is pinned to
// one Chromium version and ships the CDM that version's own Chrome ships.
bool ParseCdmManifest(const base::FilePath& manifest_path,
                      media::CdmCapability* capability) {
  std::string json;
  if (!base::ReadFileToString(manifest_path, &json)) {
    return false;
  }
  std::optional<base::Value> root =
      base::JSONReader::Read(json, base::JSON_PARSE_RFC);
  if (!root || !root->is_dict()) {
    return false;
  }
  const base::DictValue& manifest = root->GetDict();

  // version — required, the only field CdmCapability cannot invent.
  const std::string* version_string = manifest.FindString("version");
  if (!version_string) {
    return false;
  }
  base::Version version(*version_string);
  if (!version.IsValid()) {
    return false;
  }

  // x-cdm-codecs — video codecs the CDM decrypts. The manifest carries
  // simple names; profiles are absent, so {} (all profiles) is what the
  // capability reports, exactly like Chrome's parser.
  media::CdmCapability::VideoCodecMap video_codecs;
  if (const std::string* codecs = manifest.FindString("x-cdm-codecs")) {
    const media::VideoCodecInfo kAllProfiles;
    for (const std::string_view codec :
         base::SplitStringPiece(*codecs, ",", base::TRIM_WHITESPACE,
                                base::SPLIT_WANT_NONEMPTY)) {
      if (codec == "vp8") {
        video_codecs.emplace(media::VideoCodec::kVP8, kAllProfiles);
      } else if (codec == "vp09") {
        video_codecs.emplace(media::VideoCodec::kVP9, kAllProfiles);
      } else if (codec == "av01") {
        video_codecs.emplace(media::VideoCodec::kAV1, kAllProfiles);
#if BUILDFLAG(USE_PROPRIETARY_CODECS)
      } else if (codec == "avc1") {
        video_codecs.emplace(media::VideoCodec::kH264, kAllProfiles);
#endif
      }
    }
  }

  // x-cdm-supported-encryption-schemes — a list; absent means cenc only.
  base::flat_set<media::EncryptionScheme> encryption_schemes;
  if (const base::Value* schemes =
          manifest.Find("x-cdm-supported-encryption-schemes")) {
    if (!schemes->is_list()) {
      return false;
    }
    for (const base::Value& item : schemes->GetList()) {
      if (!item.is_string()) {
        return false;
      }
      const std::string& scheme = item.GetString();
      if (scheme == "cenc") {
        encryption_schemes.insert(media::EncryptionScheme::kCenc);
      } else if (scheme == "cbcs") {
        encryption_schemes.insert(media::EncryptionScheme::kCbcs);
      }
    }
    if (encryption_schemes.empty()) {
      return false;
    }
  } else {
    encryption_schemes.insert(media::EncryptionScheme::kCenc);
  }

  // x-cdm-persistent-license-support — "true"/"false"; temporary sessions
  // are always in.
  base::flat_set<media::CdmSessionType> session_types;
  session_types.insert(media::CdmSessionType::kTemporary);
  if (const base::Value* persistent =
          manifest.Find("x-cdm-persistent-license-support")) {
    if (!persistent->is_bool()) {
      return false;
    }
    if (persistent->GetBool()) {
      session_types.insert(media::CdmSessionType::kPersistentLicense);
    }
  }

  // Audio: desktop CDMs only decrypt audio — the browser decodes it — so
  // the manifest lists no audio codecs and the set is the fixed one
  // media/cdm/supported_audio_codecs.cc returns (AAC included once this
  // build carries proprietary_codecs, which is what puts mp4a.40.2 in the
  // MSE type table as well).
  *capability = media::CdmCapability(media::GetCdmSupportedAudioCodecs(),
                                     std::move(video_codecs),
                                     std::move(encryption_schemes),
                                     std::move(session_types), version);
  return true;
}

}  // namespace

TmaContentClient::TmaContentClient() = default;

TmaContentClient::~TmaContentClient() = default;

void TmaContentClient::AddContentDecryptionModules(
    std::vector<content::CdmInfo>* cdms,
    std::vector<media::CdmHostFilePath>* cdm_host_file_paths) {
  content::ShellContentClient::AddContentDecryptionModules(cdms,
                                                           cdm_host_file_paths);

  base::FilePath library_path;
  base::FilePath manifest_path;
  if (!FindWidevineCdm(&library_path, &manifest_path)) {
    return;  // no CDM shipped — same as stock shell
  }

  media::CdmCapability capability;
  if (!ParseCdmManifest(manifest_path, &capability)) {
    return;  // unreadable manifest — do not advertise a CDM we cannot query
  }

  // Software-secure only. Hardware-secure would additionally need host-file
  // verification and a platform stack the packaged shell does not claim.
  cdms->emplace_back(kWidevineKeySystem,
                     content::CdmInfo::Robustness::kSoftwareSecure,
                     std::move(capability),
                     /*supports_sub_key_systems=*/false, kWidevineDisplayName,
                     kWidevineType, library_path);
}

}  // namespace tma
