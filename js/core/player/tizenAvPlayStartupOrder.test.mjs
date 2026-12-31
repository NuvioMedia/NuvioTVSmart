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

test("the preferred audio track survives a buffering longer than its retry window (#2861)", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 100000 });
  let state = "NONE";
  let prepared = null;
  let listener = null;
  let current = 1;
  let accepts = false;
  let attempts = 0;
  const avplay = {
    open: () => (state = "IDLE"),
    setListener: (value) => (listener = value),
    prepareAsync: (success) => (prepared = success),
    play: () => (state = "PLAYING"),
    pause: () => (state = "PAUSED"),
    stop() {},
    close() {},
    getState: () => state,
    getCurrentTime: () => 0,
    getDuration: () => 60000,
    getTotalTrackInfo: () =>
      [1, 5].map((index) => ({ type: "AUDIO", index, extra_info: '{"language":"fre"}' })),
    getCurrentStreamInfo: () => [{ type: "AUDIO", index: current }],
    setSelectTrack(_type, index) {
      attempts += 1;
      if (!accepts) throw new Error("TypeMismatchError");
      current = index;
    }
  };
  t.mock.method(Platform, "isTizen", () => true);
  const controller = Object.assign(Object.create(PlayerController), {
    video: {},
    playRequestToken: 1,
    startupAudioGateActive: false,
    canUseAvPlay: () => true,
    getAvPlay: () => avplay,
    isPlaybackRequestActive: () => true,
    getPlatformAvplayEngineName: () => "tizen-avplay",
    syncPlaybackKeepAwake() {},
    applyStartupAudioGateToVideo() {},
    emitVideoEvent(name) {
      if (name === "loadedmetadata") this.setAvPlayAudioTrack(5);
    }
  });
  const url = "https://example.com/video.mkv";
  const buffer = (ms) => {
    for (let elapsed = 0; elapsed < ms; elapsed += 500) {
      t.mock.timers.tick(500);
      listener.oncurrentplaytime(0);
    }
  };

  controller.playWithAvPlay(url, {}, 1, url);
  state = "READY";
  prepared();
  assert.equal(state, "PLAYING");
  listener.onbufferingstart();
  buffer(9000);
  assert.equal(current, 1);
  assert.equal(controller.pendingAvPlayAudioTrackIndex, 5);

  // Still rejected when buffering ends: the retry window starts here.
  listener.onbufferingcomplete();
  assert.equal(controller.pendingAvPlayAudioTrackIndex, 5);
  accepts = true;
  listener.oncurrentplaytime(100);
  assert.equal(current, 5);
  assert.equal(controller.pendingAvPlayAudioTrackIndex, -1);
  assert.equal(controller.getSelectedAvPlayAudioTrackIndex(), 5);

  // A choice made while buffering waits too, and a track that AVPlay never
  // accepts is dropped once the window after buffering is over.
  accepts = false;
  listener.onbufferingstart();
  assert.equal(controller.setAvPlayAudioTrack(1), true);
  buffer(9000);
  assert.equal(controller.pendingAvPlayAudioTrackIndex, 1);
  listener.onbufferingcomplete();
  buffer(6000);
  assert.equal(controller.pendingAvPlayAudioTrackIndex, -1);
  const settled = attempts;
  buffer(3000);
  assert.equal(attempts, settled);
  assert.equal(controller.getSelectedAvPlayAudioTrackIndex(), 5);
  controller.stopAvPlayTickTimer();
});
