import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
globalThis.window = { innerWidth: 1920, innerHeight: 1080, webapis: {} };
globalThis.document = {
  documentElement: { clientWidth: 1920, clientHeight: 1080 },
  getElementById: () => null
};

const { Platform } = await import("../../platform/index.js");
const { PlayerController } = await import("./playerController.js");

const TRACKS = [
  { type: "AUDIO", index: 1, extra_info: '{"language":"eng"}' },
  { type: "TEXT", index: 2, extra_info: '{"track_lang":"eng"}' }
];

test("AVPlay starts only after the prepared handlers are done, even when one releases the gate", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const order = [];
  let state = "NONE";
  let prepared = null;
  const avplay = {
    open: () => (state = "IDLE"),
    setListener() {},
    prepareAsync: (success) => (prepared = success),
    play() {
      order.push("play");
      state = "PLAYING";
    },
    stop() {},
    close() {},
    getState: () => state,
    getCurrentTime: () => 0,
    getDuration: () => 60000,
    getTotalTrackInfo: () => TRACKS.map((track) => ({ ...track })),
    getCurrentStreamInfo: () => [{ type: "AUDIO", index: 1 }]
  };
  t.mock.method(Platform, "isTizen", () => true);
  const controller = Object.assign(Object.create(PlayerController), {
    video: {},
    playRequestToken: 1,
    startupAudioGateActive: true,
    canUseAvPlay: () => true,
    getAvPlay: () => avplay,
    isPlaybackRequestActive: () => true,
    getPlatformAvplayEngineName: () => "tizen-avplay",
    syncPlaybackKeepAwake() {},
    applyStartupAudioGateToVideo() {},
    emitVideoEvent(name) {
      order.push(name);
      if (name === "loadedmetadata") this.setStartupAudioGate(false);
    }
  });

  controller.playWithAvPlay(
    "https://example.com/video.mkv",
    {},
    1,
    "https://example.com/video.mkv"
  );
  assert.equal(typeof prepared, "function");
  state = "READY";
  prepared();

  assert.equal(order.filter((entry) => entry === "play").length, 1);
  assert.ok(order.indexOf("play") > order.indexOf("canplay"));
  assert.equal(controller.avplayPreparedHandlersRunning, false);
  controller.stopAvPlayTickTimer();
});

test("track retries notify the screen only when the tracks or the selection changed", () => {
  const events = [];
  const controller = Object.assign(Object.create(PlayerController), {
    avplayAudioTracks: [{ avplayTrackIndex: 1 }],
    avplaySubtitleTracks: [],
    selectedAvPlayAudioTrackIndex: 1,
    selectedAvPlaySubtitleTrackIndex: -1,
    avplayNotifiedTrackState: null,
    emitVideoEvent: (name) => events.push(name)
  });

  controller.emitAvPlayTracksChanged();
  controller.emitAvPlayTracksChanged({ onlyIfChanged: true });
  assert.equal(events.length, 1);

  controller.selectedAvPlayAudioTrackIndex = 3;
  controller.emitAvPlayTracksChanged({ onlyIfChanged: true });
  assert.equal(events.length, 2);

  controller.emitAvPlayTracksChanged();
  assert.equal(events.length, 3);
});
