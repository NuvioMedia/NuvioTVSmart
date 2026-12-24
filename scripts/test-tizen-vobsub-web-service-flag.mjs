import assert from "node:assert/strict";
import test from "node:test";

// Samsung TVs can report web.service=false although the packaged service starts.
// Embedded VobSub must be tried there, and marked only when the service cannot start.
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.document = {
  createElement: () => ({ getContext: () => ({ createImageData: () => ({ data: [] }) }) }),
  getElementById: () => null
};
globalThis.__NUVIO_PLATFORM__ = "tizen";
let platformVersion = "7.0";
let webService = false;
globalThis.tizen = {
  systeminfo: {
    getCapability: (name) => (name.includes("platform.version") ? platformVersion : webService)
  }
};

const { getEmbeddedSubtitleSupportState } =
  await import("../js/ui/screens/player/playerScreenHelpers-04-format-subtitle-codec-label.js");
const { TizenCapabilities, resetTizenCapabilitiesCache } =
  await import("../js/platform/tizen/tizenCapabilities.js");
const { TizenEngineFsService } = await import("../js/platform/tizen/tizenEngineFsService.js");
const { localMediaBitmapSubtitleRepository } =
  await import("../js/data/repository/localMediaBitmapSubtitleRepository.js");
const { createPlayerScreenMethods43 } =
  await import("../js/ui/screens/player/playerScreenMethods-43-get-ass-subtitle-container.js");
const { createPlayerScreenMethods45 } =
  await import("../js/ui/screens/player/playerScreenMethods-45-load-bitmap-subtitle-window.js");

const supported = (track) => getEmbeddedSubtitleSupportState(track).supported;
const vobsub = () => ({ codec: "S_VOBSUB", bitmapSubtitleFormat: "vobsub", sourceTrackId: 4 });

async function loadWithFailingService() {
  TizenEngineFsService.ensureStarted = async () => ({
    status: "error",
    detail: "wrt-service: start call timed out"
  });
  const track = vobsub();
  const context = Object.assign(createPlayerScreenMethods43(), createPlayerScreenMethods45(), {
    bitmapSubtitleTrack: track,
    getTrackProbeUrl: () => "https://example.test/video.mkv",
    invalidateTrackDialogCaches() {}
  });
  const previousWarn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(await context.loadBitmapSubtitleWindow(10), false);
  } finally {
    console.warn = previousWarn;
  }
  return track;
}

test("web.service=false keeps VobSub selectable and reads it from the service", async () => {
  resetTizenCapabilitiesCache();
  assert.equal(TizenCapabilities.get().webServiceSupported, false);
  assert.equal(supported(vobsub()), true);
  TizenEngineFsService.ensureStarted = async () => ({ status: "success" });
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ format: "vobsub", cueCount: 1, subBase64: "AQID" })
  });
  const windowData = await localMediaBitmapSubtitleRepository.getWindow({
    url: "https://example.test/video.mkv",
    trackNumber: 4,
    startSeconds: 10,
    endSeconds: 40
  });
  assert.equal(windowData.data.length, 3);
});

test("a failed service start marks VobSub only when the TV reports no service support", async () => {
  webService = false;
  resetTizenCapabilitiesCache();
  assert.equal(supported(await loadWithFailingService()), false);
  webService = true;
  resetTizenCapabilitiesCache();
  assert.equal(supported(await loadWithFailingService()), true);
});

test("a package without the service and Tizen 3 keep VobSub disabled", () => {
  webService = false;
  globalThis.__NUVIO_TIZEN_ENGINEFS_SERVICE_ENABLED__ = false;
  resetTizenCapabilitiesCache();
  assert.equal(supported(vobsub()), false);
  delete globalThis.__NUVIO_TIZEN_ENGINEFS_SERVICE_ENABLED__;
  platformVersion = "3.0";
  resetTizenCapabilitiesCache();
  assert.equal(supported(vobsub()), false);
});
