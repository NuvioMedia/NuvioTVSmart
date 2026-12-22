#include <memory>
#include "AudioConverter.h"
#include "generated/NuvioEngineSpec.h"

#include <nuvio_engine/nuvio_engine.h>

#include <thread>

namespace NuvioEngineTurboModule {

class NuvioEngine : public NuvioEngineSpec {
 public:
  NuvioEngine() = default;
  ~NuvioEngine() noexcept;

  std::string start(std::string dataDirectory, std::string cacheDirectory, std::string caBundlePath,
                    double profile, bool uploadEnabled, double diskCacheBytes) override;
  void stop() override;
  std::string add(std::string magnet) override;
  std::string files(std::string torrentId) override;
  std::string prepare(std::string torrentId, double fileIndex, std::string filenameHint) override;
  std::string stopStream(std::string streamId) override;
  std::string remove(std::string torrentId) override;
  std::string reclaim(double bytes) override;
  std::string poll() override;
  bool videoViewport(double tag, double zoom) override;
  std::string cropVideo(std::string codec, std::string config, double width, double height, double zoom) override;
  double resumePoint(std::string source, double seconds) override;
  std::string convertAudio(std::string operation, std::string data) override;
  std::string local(std::string operation, std::string data) override;
  std::string stats(std::string streamId) override;

 private:
  std::unique_ptr<AudioConverter> converter_;
  std::unique_ptr<AudioConverter> meter_;
  nuvio_engine* engine_ = nullptr;
  // Closing the engine waits for the network, which must not block the interface.
  std::thread closing_;
};

}  // namespace NuvioEngineTurboModule
