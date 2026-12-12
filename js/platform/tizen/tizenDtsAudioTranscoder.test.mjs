import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.__NUVIO_PLATFORM__ = "tizen";

const { createTizenDtsAudioMethods } = await import("./tizenDtsAudioTranscoder.js");
const { prepareTizenDtsAudioSeek } = createTizenDtsAudioMethods();

// #2103: after a track switch at a position, the pre-start resync seek lands
// next to the target AVPlay is still buffering. Swallowing it left the queued
// start waiting forever, so the converted track never played.
test("a seek next to the buffering target waits only when no start is queued", () => {
  const controller = {
    avplayUrl: "http://127.0.0.1:2715/audio-transcode/x/media.mkv",
    avplayStartAfterSeek: null,
    tizenDtsAudioState: {
      mediaUrl: "http://127.0.0.1:2715/audio-transcode/x/media.mkv",
      awaitClockFromMs: 416475
    }
  };
  assert.equal(prepareTizenDtsAudioSeek.call(controller, 416475), true);
  controller.avplayStartAfterSeek = { syncTracks: true };
  assert.equal(prepareTizenDtsAudioSeek.call(controller, 416474), false);
});
