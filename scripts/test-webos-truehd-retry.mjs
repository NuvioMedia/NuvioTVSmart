import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { Platform } = await import("../js/platform/index.js");
const { WebOsLunaService } = await import("../js/platform/webos/webosLunaService.js");
const { detectWebOsAudioCapabilities } =
  await import("../js/platform/webos/webosAudioCapabilities.js");
const { createWebOsDtsAudioMethods } =
  await import("../js/platform/webos/webosDtsAudioTranscoder.js");

globalThis.Worker = class {};
Platform.isWebOS = () => true;
WebOsLunaService.isAvailable = () => true;

async function retry({
  codec = "A_TRUEHD",
  kind = "native",
  known = false,
  manual = true,
  failed = 12,
  rejected = false
} = {}) {
  WebOsLunaService.request = async (_, { method }) => {
    if (known && method === "getConfigs") return { configs: { "tv.model.edidType": "AC3" } };
    throw new Error("Access denied");
  };
  const url = "https://example.test/video.mkv";
  const track = { sourceTrackId: 12, codec };
  const selections = [];
  const controller = {
    ...createWebOsDtsAudioMethods(),
    webosAudioCapabilities: await detectWebOsAudioCapabilities({ forceRefresh: true }),
    webOsDtsAudioFailures: new Set([`${url}|${failed}`]),
    webOsRejectedAudioCodecs: rejected ? new Set(["truehd"]) : null,
    currentPlaybackUrl: url,
    isUsingNativePlayback: () => true,
    video: Object.assign(new EventTarget(), { paused: true, pause() {} }),
    emitVideoEvent() {},
    requestConfirmedWebOsAudioTrackSelection({ targetTrackIndex }) {
      selections.push(targetTrackIndex);
    }
  };
  controller.setWebOsAudioTrackWithDtsConversion(track, 11, 11, kind, true, manual);
  const converting = controller.webOsDtsAudioState.preparing;
  controller.stopWebOsDtsAudioTranscode();
  return { selections, converting, failed: controller.webOsDtsAudioFailures.has(`${url}|12`) };
}

test("a manual TrueHD retry after both probes fail selects the original track without retriggering fallback", async () => {
  assert.deepEqual(await retry(), { selections: [11], converting: false, failed: false });
  assert.equal((await retry({ manual: false })).failed, true);
});

test("keep conversion for first attempts, other codecs, known capabilities and rejected files", async () => {
  for (const options of [
    { failed: 9 },
    { kind: "embedded" },
    { codec: "DTS" },
    { codec: "FLAC" },
    { known: true },
    { rejected: true }
  ]) {
    assert.equal((await retry(options)).converting, true, JSON.stringify(options));
  }
});

test("a complete native list keeps TrueHD and AC-3 at their original indices", async () => {
  const { PlayerController } = await import("../js/core/player/playerController.js");
  const { createPlayerScreenMethods40 } =
    await import("../js/ui/screens/player/playerScreenMethods-40-wait-for-initial-embedded-track-bootstrap.js");
  const tracks = [
    { codec: "A_TRUEHD", nativeTrackIndex: -1 },
    { codec: "AC3", nativeTrackIndex: 0 }
  ];
  const lookup = (length) =>
    ({
      ...createPlayerScreenMethods40(),
      getVideoAudioTrackList: () => ({ length }),
      embeddedAudioTracks: tracks
    }).ensureEmbeddedTrackLookupCache().embeddedAudioByNativeIndex;
  assert.deepEqual([...lookup(2).values()], tracks);
  assert.deepEqual([...lookup(1).values()], [tracks[1]]);
  // A running conversion exposes its own list, not the one of the source.
  PlayerController.webOsDtsAudioState = { id: "session" };
  assert.deepEqual([...lookup(2).values()], [tracks[1]]);
  PlayerController.webOsDtsAudioState = null;
});
