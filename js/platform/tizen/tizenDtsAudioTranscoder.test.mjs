import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.__NUVIO_PLATFORM__ = "tizen";

const { createTizenDtsAudioMethods } = await import("./tizenDtsAudioTranscoder.js");
const methods = createTizenDtsAudioMethods();
const { prepareTizenDtsAudioSeek, releaseTizenDtsAudioSeek } = methods;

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

test("settling a prepared seek releases the pinned conversion window", async () => {
  const urls = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    return { ok: true, json: async () => ({ ok: true }) };
  };
  try {
    const state = {
      base: "http://127.0.0.1:2715",
      path: "/audio-transcode/x",
      preparedSeek: { base: "http://127.0.0.1:2715", path: "/audio-transcode/x", g: 7 }
    };
    releaseTizenDtsAudioSeek.call({ tizenDtsAudioState: state });
    assert.equal(state.preparedSeek, null);
    assert.deepEqual(urls, ["http://127.0.0.1:2715/audio-transcode/x/release?g=7"]);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

// #2103: a failed track stayed blocked and its reason was never logged.
test("logs why a conversion failed and retries it when the viewer picks the track again", async () => {
  const previousWarn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args);
  try {
    const url = "https://example.test/secret-token/movie.mkv";
    const controller = {
      ...methods,
      video: {},
      currentPlaybackUrl: url,
      tizenDtsAudioFailures: new Set([`${url}|0`]),
      isUsingAvPlay: () => true,
      getCurrentTimeSeconds: () => 0,
      emitVideoEvent() {}
    };
    const select = (resumeAfterSwitch) =>
      controller.setTizenAudioTrackWithDtsConversion({
        track: {},
        embeddedIndex: 0,
        attempt: true,
        resumeAfterSwitch
      });
    select(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(warnings.length, 0);
    select(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(warnings.length, 1);
    assert.ok(warnings[0][1].reason);
    assert.ok(!JSON.stringify(warnings).includes("secret-token"));
  } finally {
    console.warn = previousWarn;
  }
});
