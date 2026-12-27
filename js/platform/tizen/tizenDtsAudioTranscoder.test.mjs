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

test("only the converted file counts as converted playback, not the original after a failure", () => {
  const mediaUrl = "http://127.0.0.1:2715/audio-transcode/x/media.mkv";
  const { isPlayingTizenConvertedAudio } = methods;
  const playing = (avplayUrl, tizenDtsAudioState) =>
    isPlayingTizenConvertedAudio.call({ avplayUrl, tizenDtsAudioState });
  assert.equal(playing(mediaUrl, { mediaUrl }), true);
  assert.equal(playing("https://cdn.example/movie.mkv", { mediaUrl }), false);
  assert.equal(playing("", {}), false);
  assert.equal(playing(mediaUrl, null), false);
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

// #2103: a slow TV needs more than 30 s to convert a seek window.
test("a prepared seek fails only when the conversion stops advancing", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  const previous = { fetch: globalThis.fetch, Worker: globalThis.Worker, warn: console.warn };
  const { TizenEngineFsService } = await import("./tizenEngineFsService.js");
  const { TizenCapabilities } = await import("./tizenCapabilities.js");
  t.mock.method(TizenEngineFsService, "ensureStarted", async () => ({ status: "success" }));
  t.mock.method(TizenEngineFsService, "getLocalBaseUrls", () => ["http://127.0.0.1:2710"]);
  t.mock.method(TizenCapabilities, "get", () => ({ engineFsServicePackaged: true }));
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const warnings = [];
  console.warn = (...args) => warnings.push(args);
  globalThis.Worker = class {
    postMessage() {}
    terminate() {}
  };
  let processed = 0;
  globalThis.fetch = (url) => {
    const json = (value) => Promise.resolve({ ok: true, json: async () => value });
    if (url.includes("-create")) return json({ id: "x", path: "/audio-transcode/x" });
    if (url.includes("/control")) return json({ g: 1, error: null, processed });
    if (url.includes("/prepare")) return new Promise(() => {});
    return json({});
  };
  const controller = {
    ...methods,
    video: new EventTarget(),
    isPlaying: false,
    currentPlaybackUrl: "https://example.test/movie.mkv",
    tizenDtsAudioFailures: new Set(),
    isUsingAvPlay: () => true,
    getAvPlay: () => null,
    getCurrentTimeSeconds: () => 613,
    syncAvPlayTrackInfo() {},
    playWithAvPlay: () => true,
    emitVideoEvent() {}
  };
  const tick = async (count) => {
    for (let i = 0; i < count; i++) {
      clock += 500;
      t.mock.timers.tick(500);
      for (let j = 0; j < 4; j++) await settle();
    }
  };
  try {
    controller.setTizenAudioTrackWithDtsConversion({
      track: {},
      embeddedIndex: 0,
      attempt: true,
      resumeAfterSwitch: true
    });
    for (let i = 0; i < 10; i++) await settle();
    controller.video.dispatchEvent(new Event("loadedmetadata"));
    for (let i = 0; i < 20; i++) {
      processed++;
      await tick(4);
    }
    assert.equal(warnings.length, 0, "40 s of steady conversion is not a stall");
    await tick(64);
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0][1].reason, "Audio conversion stalled");
  } finally {
    controller.stopTizenDtsAudioTranscode();
    globalThis.fetch = previous.fetch;
    globalThis.Worker = previous.Worker;
    console.warn = previous.warn;
  }
});
