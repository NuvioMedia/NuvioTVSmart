#include <apmf/process.h>
#include <apmf/iface/com/amazon/kepler/uitoolkit/react/IReactModule.h>
#include <apmf/iface/com/amazon/kepler/uitoolkit/react/IUIManager.h>
#include <apmf/iface/com/amazon/kepler/uitoolkit/view/IKeplerWindowProvider.h>
#include <apmf/iface/com/amazon/kepler/uitoolkit/view/IView.h>
#include <apmf/iface/com/amazon/kepler/graphics/IWindow.h>

#include <dlfcn.h>

#include <cmath>
#include "VideoCrop.h"
#include "NuvioEngine.h"

#include <cstdint>
#include <cstdio>
#include <string>
#include <utility>
#include <ctime>

namespace NuvioEngineTurboModule {
namespace {

std::string quote(const char* text) {
  std::string out = "\"";
  for (const char* at = text; *at; ++at) {
    const auto byte = static_cast<unsigned char>(*at);
    if (byte == '"' || byte == '\\') {
      out += '\\';
      out += *at;
    } else if (byte < 0x20) {
      char escaped[8];
      std::snprintf(escaped, sizeof(escaped), "\\u%04x", byte);
      out += escaped;
    } else {
      out += *at;
    }
  }
  return out + '"';
}

std::string failure(nuvio_engine_status status) {
  return "{\"error\":" + quote(nuvio_engine_status_message(status)) + "}";
}

std::string queued(nuvio_engine_status status, uint64_t requestId) {
  if (status != NUVIO_ENGINE_STATUS_OK) return failure(status);
  return "{\"requestId\":" + std::to_string(requestId) + "}";
}

const std::string kStopped = "{\"error\":\"Engine is not running\"}";

}  // namespace

NuvioEngine::~NuvioEngine() noexcept {
  stop();
  if (closing_.joinable()) closing_.join();
}

std::string NuvioEngine::start(std::string dataDirectory, std::string cacheDirectory,
                               std::string caBundlePath, double profile, bool uploadEnabled,
                               double diskCacheBytes) {
  stop();
  if (closing_.joinable()) closing_.join();
  nuvio_engine_config config;
  nuvio_engine_config_init(&config);
  config.data_directory = dataDirectory.c_str();
  config.cache_directory = cacheDirectory.c_str();
  config.tls_ca_bundle_path = caBundlePath.c_str();
  config.torrent_profile = static_cast<nuvio_engine_torrent_profile>(profile);
  config.upload_mode = uploadEnabled ? NUVIO_ENGINE_UPLOAD_UNLIMITED : NUVIO_ENGINE_UPLOAD_DISABLED;
  config.disk_cache_capacity_bytes = static_cast<uint64_t>(diskCacheBytes);
  config.stream_inactivity_timeout_milliseconds = 0;
  const auto status = nuvio_engine_create(&config, &engine_);
  if (status != NUVIO_ENGINE_STATUS_OK) {
    engine_ = nullptr;
    return failure(status);
  }
  return "{\"version\":" + quote(nuvio_engine_version_string()) +
         ",\"backend\":" + quote(nuvio_engine_protocol_backend_version()) + "}";
}

void NuvioEngine::stop() {
  if (!engine_) return;
  if (closing_.joinable()) closing_.join();
  closing_ = std::thread(nuvio_engine_destroy, engine_);
  engine_ = nullptr;
}

std::string NuvioEngine::add(std::string magnet) {
  if (!engine_) return kStopped;
  nuvio_engine_torrent_request request;
  nuvio_engine_torrent_request_init(&request);
  request.magnet_uri = magnet.c_str();
  uint64_t id = 0;
  return queued(nuvio_engine_add_torrent(engine_, &request, &id), id);
}

std::string NuvioEngine::files(std::string torrentId) {
  if (!engine_) return kStopped;
  size_t count = 0;
  const auto status = nuvio_engine_get_file_count(engine_, torrentId.c_str(), &count);
  if (status != NUVIO_ENGINE_STATUS_OK) return failure(status);
  std::string out = "{\"files\":[";
  nuvio_engine_file file;
  for (size_t index = 0; index < count; ++index) {
    nuvio_engine_file_init(&file);
    if (nuvio_engine_get_file(engine_, torrentId.c_str(), index, &file) !=
        NUVIO_ENGINE_STATUS_OK) {
      continue;
    }
    if (out.back() != '[') out += ',';
    out += "{\"index\":" + std::to_string(file.index) + ",\"size\":" + std::to_string(file.size) +
           ",\"path\":" + quote(file.path) + "}";
  }
  return out + "]}";
}

std::string NuvioEngine::prepare(std::string torrentId, double fileIndex,
                                 std::string filenameHint) {
  if (!engine_) return kStopped;
  nuvio_engine_stream_request request;
  nuvio_engine_stream_request_init(&request);
  request.torrent_id = torrentId.c_str();
  if (fileIndex >= 0) request.file_index = static_cast<uint32_t>(fileIndex);
  if (!filenameHint.empty()) request.filename_hint = filenameHint.c_str();
  uint64_t id = 0;
  return queued(nuvio_engine_prepare_stream(engine_, &request, &id), id);
}

std::string NuvioEngine::stopStream(std::string streamId) {
  if (!engine_) return kStopped;
  uint64_t id = 0;
  return queued(nuvio_engine_stop_stream(engine_, streamId.c_str(), &id), id);
}

std::string NuvioEngine::remove(std::string torrentId) {
  if (!engine_) return kStopped;
  uint64_t id = 0;
  return queued(nuvio_engine_remove_torrent(engine_, torrentId.c_str(), &id), id);
}

std::string NuvioEngine::reclaim(double bytes) {
  if (!engine_) return kStopped;
  uint64_t id = 0;
  return queued(nuvio_engine_reclaim_disk_cache(engine_, static_cast<uint64_t>(bytes), &id), id);
}

std::string NuvioEngine::poll() {
  if (!engine_) return "";
  nuvio_engine_event event;
  nuvio_engine_event_init(&event);
  if (nuvio_engine_poll_event(engine_, &event) != NUVIO_ENGINE_STATUS_OK) return "";
  return "{\"type\":" + std::to_string(event.type) +
         ",\"requestId\":" + std::to_string(event.request_id) +
         ",\"torrentId\":" + quote(event.torrent_id) + ",\"message\":" + quote(event.message) +
         ",\"fileIndex\":" + std::to_string(event.file_index) +
         ",\"fileSize\":" + std::to_string(event.file_size) +
         ",\"streamId\":" + quote(event.stream_id) + ",\"url\":" + quote(event.stream_url) + "}";
}

std::string NuvioEngine::stats(std::string streamId) {
  if (!engine_) return kStopped;
  nuvio_engine_stats stats;
  nuvio_engine_stats_init(&stats);
  const auto status = nuvio_engine_get_stats(engine_, &stats);
  if (status != NUVIO_ENGINE_STATUS_OK) return failure(status);
  nuvio_engine_stream_stats stream;
  nuvio_engine_stream_stats_init(&stream);
  if (!streamId.empty()) nuvio_engine_get_stream_stats(engine_, streamId.c_str(), &stream);
  return "{\"peers\":" + std::to_string(stats.connected_peers) +
         ",\"seeds\":" + std::to_string(stats.connected_seeds) +
         ",\"downloadRate\":" + std::to_string(stats.download_rate_bytes_per_second) +
         ",\"uploadRate\":" + std::to_string(stats.upload_rate_bytes_per_second) +
         ",\"downloaded\":" + std::to_string(stats.total_payload_download_bytes) +
         ",\"knownPeers\":" + std::to_string(stats.known_peers) +
         ",\"cacheUsed\":" + std::to_string(stats.disk_cache_used_bytes) +
         ",\"fileSize\":" + std::to_string(stream.file_size) +
         ",\"verified\":" + std::to_string(stream.verified_file_bytes) +
         ",\"ready\":" + std::to_string(stream.contiguous_ready_bytes) + "}";
}

}  // namespace NuvioEngineTurboModule

namespace NuvioEngineTurboModule {
// The WebView may be terminated before localStorage reaches disk. Write once
// on background and consume once on return, even if a different title opens.
double NuvioEngine::resumePoint(std::string source, double seconds) {
  constexpr auto path = "/data/nuvio-resume";
  const auto now = static_cast<long long>(std::time(nullptr));
  if (seconds > 0 && !source.empty()) {
    if (auto* file = std::fopen(path, "w")) {
      std::fprintf(file, "%lld %.3f %.8s\n", now, seconds, source.c_str());
      std::fclose(file);
    }
    return 0;
  }
  char id[9] = {};
  long long saved = 0;
  double position = 0;
  auto* file = std::fopen(path, "r");
  if (!file) return 0;
  const auto fields = std::fscanf(file, "%lld %lf %8s", &saved, &position, id);
  std::fclose(file);
  std::remove(path);
  return fields == 3 && source == id && saved <= now && now - saved < 90 && position > 0
             ? position : 0;
}

std::string NuvioEngine::convertAudio(std::string operation, std::string data) {
  if (operation == "memory") {
    // Test build: resident size of the app and memory left on the device, in kB.
    std::string out;
    for (const auto& [path, field] : {std::pair{"/proc/self/status", "VmRSS:"},
                                      std::pair{"/proc/self/status", "VmHWM:"},
                                      std::pair{"/proc/meminfo", "MemAvailable:"},
                                      std::pair{"/proc/meminfo", "MemTotal:"}}) {
      long long value = -1;
      char line[256];
      if (auto* file = std::fopen(path, "r")) {
        while (std::fgets(line, sizeof(line), file)) {
          if (std::string(line).rfind(field, 0) == 0) {
            std::sscanf(line + std::string(field).size(), "%lld", &value);
            break;
          }
        }
        std::fclose(file);
      }
      out += std::string(field) + std::to_string(value / 1024) + "MB ";
    }
    return out;
  }
  const bool meter = operation.compare(0, 6, "meter:") == 0;
  if (meter) operation.erase(0, 6);
  auto& session = meter ? meter_ : converter_;
  if (operation == "push") return session ? session->push(data) : "!";
  session.reset();
  if (operation == "close") return "";
  const bool surround = operation.compare(0, 4, "5.1:") == 0;
  if (surround) operation.erase(0, 4);
  auto next = std::make_unique<AudioConverter>();
  if (!next->open(operation, data, surround ? 6 : 2, meter)) return "!";
  session = std::move(next);
  return "";
}
}

std::string NuvioEngineTurboModule::NuvioEngine::cropVideo(
    std::string codec, std::string config, double width, double height, double zoom) {
  if (!(width >= 64 && width <= 8192 && height >= 64 && height <= 8192 &&
        (zoom == 115 || zoom == 133))) return "";
  return croppedConfig(codec, config, width, height, zoom);
}

// Resolve only the mounted video view. The controls and subtitles live in a
// separate modal window. Never retain a view or window across surface changes.
bool NuvioEngineTurboModule::NuvioEngine::videoViewport(double tag, double zoom) {
  using namespace apmf;
  using namespace apmf::iface::com::amazon::kepler;
  if (!(tag > 0 && tag <= UINT32_MAX && tag == std::floor(tag)) ||
      !(zoom == 100 || zoom == 115 || zoom == 133)) return false;
  try {
    auto process = GetProcessObject();
    if (!process) return false;
    auto component = process->tryGetComponent("/com.amazon.kepler.uitoolkit.react");
    if (!component) return false;
    auto module = component.TryQueryInterface<uitoolkit::react::IReactModule>();
    if (!module) return false;
    auto manager = module->getUIManager();
    if (!manager) return false;
    auto view = manager->tryGetViewFromTag(static_cast<uint32_t>(tag));
    if (!view) return false;
    auto provider = view.TryQueryInterface<uitoolkit::view::IKeplerWindowProvider>();
    if (!provider) return false;
    auto window = provider->getWindow();
    if (!window) return false;
    const int width = window->getWidth();
    const int height = window->getHeight();
    if (width < 2 || height < 2) return false;
    const auto inset = [zoom](int size) {
      return static_cast<int>(std::lround(size * (zoom - 100) / (2 * zoom)));
    };
    const int x = inset(width), y = inset(height);
    return window->setViewportSource(x, y, width - 2 * x, height - 2 * y);
  } catch (...) {
    return false;
  }
}

// The local services are a library of their own: their Go runtime needs static
// thread storage, which is too small for that of everything linked here. They
// load on first use and stay loaded, as a Go runtime cannot be unloaded.
std::string NuvioEngineTurboModule::NuvioEngine::local(std::string operation, std::string data) {
  static char* (*call)(const char*, const char*) = nullptr;
  static void (*release)(char*) = nullptr;
  if (!release) {
#ifdef __aarch64__
    constexpr auto path = "/pkg/lib/aarch64/libnuvio_local.so";
#else
    constexpr auto path = "/pkg/lib/armv7/libnuvio_local.so";
#endif
    auto* library = dlopen(path, RTLD_NOW | RTLD_LOCAL);
    if (!library) {
      const auto* reason = dlerror();
      return "{\"error\":" + quote(reason ? reason : "Local services missing") + "}";
    }
    call = reinterpret_cast<decltype(call)>(dlsym(library, "nuvio_local_call"));
    release = reinterpret_cast<decltype(release)>(dlsym(library, "nuvio_local_free"));
    if (!call || !release) return "{\"error\":\"Local services invalid\"}";
  }
  char* text = call(operation.c_str(), data.c_str());
  std::string answer = text;
  release(text);
  return answer;
}
