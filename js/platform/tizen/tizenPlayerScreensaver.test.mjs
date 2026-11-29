import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

const SCREEN_SAVER_OFF = 0;
const SCREEN_SAVER_ON = 1;
const PLAYER_REASON = "player-session";

function createEventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, listener) {
      if (!listeners.has(type)) {
        listeners.set(type, []);
      }
      listeners.get(type).push(listener);
    },
    removeEventListener(type, listener) {
      const list = listeners.get(type);
      if (!list) return;
      const next = list.filter((entry) => entry !== listener);
      if (next.length) {
        listeners.set(type, next);
      } else {
        listeners.delete(type);
      }
    },
    dispatchEvent(event) {
      const type = typeof event === "string" ? event : event?.type;
      const payload = typeof event === "string" ? { type } : event;
      for (const listener of [...(listeners.get(type) || [])]) {
        listener(payload);
      }
      return !payload?.defaultPrevented;
    }
  };
}

function createMockVideo() {
  return {
    ...createEventTarget(),
    src: "",
    currentSrc: "",
    paused: true,
    ended: false,
    readyState: 4,
    currentTime: 0,
    duration: 1200,
    muted: false,
    defaultMuted: false,
    volume: 1,
    playbackRate: 1,
    setAttribute() {},
    removeAttribute(name) {
      if (name === "src") {
        this.src = "";
        this.currentSrc = "";
      }
    },
    querySelectorAll() {
      return [];
    },
    appendChild() {},
    load() {},
    pause() {
      this.paused = true;
    },
    play() {
      this.paused = false;
      return Promise.resolve();
    }
  };
}

function createEnvironment() {
  const storage = new Map();
  const document = {
    ...createEventTarget(),
    hidden: false,
    visibilityState: "visible",
    activeElement: null,
    documentElement: { clientWidth: 1920, clientHeight: 1080 },
    body: { appendChild() {}, removeChild() {} },
    getElementById(id) {
      return id === "videoPlayer" ? video : null;
    },
    createElement() {
      return { style: {}, setAttribute() {}, appendChild() {}, remove() {} };
    },
    createDocumentFragment() {
      return createEventTarget();
    }
  };
  const window = {
    ...createEventTarget(),
    innerWidth: 1920,
    innerHeight: 1080,
    history: { state: null, replaceState() {}, pushState() {}, go() {} }
  };
  const video = createMockVideo();
  const screenSaverCalls = [];
  const webosWindowCalls = [];

  globalThis.localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key)
  };
  globalThis.document = document;
  globalThis.window = window;
  globalThis.CustomEvent = class CustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail ?? null;
      this.cancelable = Boolean(init.cancelable);
      this.defaultPrevented = false;
    }
    preventDefault() {
      if (this.cancelable) this.defaultPrevented = true;
    }
  };
  globalThis.Event = class Event {
    constructor(type) {
      this.type = type;
    }
  };
  globalThis.webapis = {
    appcommon: {
      AppCommonScreenSaverState: { SCREEN_SAVER_OFF, SCREEN_SAVER_ON },
      setScreenSaver(state) {
        screenSaverCalls.push(state);
      }
    }
  };
  globalThis.webOSSystem = {
    setWindowProperty(name, value) {
      if (name === "blockScreenSaver") webosWindowCalls.push(value);
    }
  };

  return { document, window, video, screenSaverCalls, webosWindowCalls };
}

let env = createEnvironment();
globalThis.__NUVIO_PLATFORM__ = "tizen";

const [
  { Platform },
  { Router },
  { AmbientMode },
  { PlayerController },
  { TizenScreenSaver },
  { tizenAdapter },
  { webosAdapter }
] = await Promise.all([
  import("../index.js"),
  import("../../ui/navigation/routerState.js"),
  import("../../ui/ambient/ambientMode.js"),
  import("../../core/player/playerController.js"),
  import("./tizenScreenSaver.js"),
  import("../adapters/tizenAdapter.js"),
  import("../adapters/webosAdapter.js")
]);
const internals = await import("../../core/player/playerController.js");

internals.watchProgressRepository.saveProgress = async () => {};
internals.watchedItemsRepository.mark = async () => {};

let avplayInstance = null;

function createMockAvPlay(overrides = {}) {
  let state = "IDLE";
  const listeners = {};
  return {
    listeners,
    openCalls: [],
    open(url) {
      this.openCalls.push(url);
      state = "IDLE";
    },
    setListener(next) {
      Object.assign(listeners, next || {});
    },
    setDisplayRect() {},
    setDisplayMethod() {},
    setStreamingProperty() {},
    setSilentSubtitle() {},
    getState() {
      return state;
    },
    prepareAsync(onPrepared, onError) {
      this._onPrepared = onPrepared;
      this._onPrepareError = onError;
    },
    play() {
      state = "PLAYING";
    },
    pause() {
      state = "PAUSED";
    },
    stop() {
      state = "IDLE";
    },
    close() {
      state = "NONE";
    },
    getCurrentTime() {
      return 12000;
    },
    getDuration() {
      return 1200000;
    },
    getTotalTrackInfo() {
      return [];
    },
    getCurrentStreamInfo() {
      return [];
    },
    ...overrides
  };
}

function resetControllerState(video) {
  PlayerController.video = video;
  PlayerController.isPlaying = false;
  PlayerController.playbackSessionActive = false;
  PlayerController.playbackEngine = "none";
  PlayerController.currentPlaybackIsLive = false;
  PlayerController.avplayActive = false;
  PlayerController.avplayReady = false;
  PlayerController.avplayEnded = false;
  PlayerController.avplayBufferingStartedAt = 0;
  PlayerController.avplaySeekInFlight = false;
  PlayerController.startupAudioGateActive = false;
  PlayerController.tizenDtsAudioState = null;
  PlayerController.currentItemId = null;
  PlayerController.playRequestToken = Number(PlayerController.playRequestToken || 0) + 1;
  PlayerController.stopProgressSaving();
  PlayerController.cancelProgressSyncAfterSeek();
  PlayerController.stopAvPlayTickTimer();
  PlayerController.clearAvPlayPreparedPoll();
  PlayerController.clearAvPlaySeekTimeout();
}

function setupController() {
  resetControllerState(env.video);
  PlayerController.lifecycleBound = false;
  PlayerController.init();
  PlayerController.getAvPlay = () => avplayInstance;
  PlayerController.canUseAvPlay = () => Boolean(avplayInstance);
}

beforeEach(() => {
  env = createEnvironment();
  avplayInstance = null;
  globalThis.__NUVIO_PLATFORM__ = "tizen";
  Platform.current = tizenAdapter;
  Router.current = "home";
  Router.getCurrent = () => Router.current;
  Router.getCurrentScreen = () => null;
  AmbientMode.exiting = false;
  AmbientMode.showing = false;
  AmbientMode.started = false;
});

afterEach(async () => {
  if (PlayerController.playbackSessionActive) {
    await PlayerController.stop({ flushProgress: false });
  }
  if (AmbientMode.interval) {
    clearInterval(AmbientMode.interval);
    AmbientMode.interval = null;
  }
  clearTimeout(AmbientMode.preload);
  clearTimeout(AmbientMode.slideTimer);
  clearTimeout(AmbientMode.paintTimer);
  TizenScreenSaver.unblock("ambient-mode");
  TizenScreenSaver.unblock(PLAYER_REASON);
  PlayerController.stopProgressSaving();
  PlayerController.stopAvPlayTickTimer();
  PlayerController.clearAvPlayPreparedPoll();
  PlayerController.clearAvPlaySeekTimeout();
  Platform.current = tizenAdapter;
});

let isolatedModuleCount = 0;
async function loadIsolatedScreenSaver() {
  isolatedModuleCount += 1;
  const { TizenScreenSaver: isolated } = await import(
    `./tizenScreenSaver.js?isolated=${isolatedModuleCount}`
  );
  return isolated;
}

test("screensaver reasons stay independent and the exit guard suppresses re-enabling", async () => {
  const screenSaver = await loadIsolatedScreenSaver();

  screenSaver.block("ambient-mode");
  screenSaver.block(PLAYER_REASON);
  screenSaver.block(PLAYER_REASON);
  assert.deepEqual(env.screenSaverCalls, [SCREEN_SAVER_OFF], "reasons share one native disable");

  screenSaver.unblock("ambient-mode");
  assert.deepEqual(
    env.screenSaverCalls,
    [SCREEN_SAVER_OFF],
    "ambient must not re-enable the screensaver while playback still needs the display"
  );

  screenSaver.unblock(PLAYER_REASON);
  assert.deepEqual(env.screenSaverCalls, [SCREEN_SAVER_OFF, SCREEN_SAVER_ON]);

  env.screenSaverCalls.length = 0;
  screenSaver.block(PLAYER_REASON);
  env.document.dispatchEvent(new globalThis.CustomEvent("nuvio:beforeExitApp"));
  screenSaver.unblock(PLAYER_REASON);
  screenSaver.block("ambient-mode");
  assert.deepEqual(
    env.screenSaverCalls,
    [SCREEN_SAVER_OFF],
    "after nuvio:beforeExitApp no SCREEN_SAVER_ON may cover the app teardown"
  );
});

test("AmbientMode keeps its 10s deferral on Home and never clears playback on the player route", () => {
  const originalPerformance = globalThis.performance;
  let nowMs = 0;
  globalThis.performance = { now: () => nowMs };
  try {
    AmbientMode.idleRoute = "home";
    AmbientMode.trailerPlaying = false;
    AmbientMode.lastInteraction = 0;
    Router.current = "home";

    nowMs = 9999;
    AmbientMode.tick();
    assert.deepEqual(env.screenSaverCalls, [], "AppCommon stays untouched before 10s idle");

    nowMs = 10000;
    AmbientMode.tick();
    assert.deepEqual(env.screenSaverCalls, [SCREEN_SAVER_OFF]);

    TizenScreenSaver.block(PLAYER_REASON);
    Router.current = "player";
    AmbientMode.tick();
    AmbientMode.tick();
    assert.deepEqual(
      env.screenSaverCalls,
      [SCREEN_SAVER_OFF],
      "the player route tick must not release the playback reason"
    );

    TizenScreenSaver.unblock(PLAYER_REASON);
    assert.deepEqual(env.screenSaverCalls, [SCREEN_SAVER_OFF, SCREEN_SAVER_ON]);
  } finally {
    globalThis.performance = originalPerformance;
  }
});

test("AVPlay playback, pause, resume, completion and stop drive the Tizen screensaver", async () => {
  avplayInstance = createMockAvPlay();
  setupController();

  await PlayerController.play("http://127.0.0.1:18080/movie.mkv", {
    itemId: "tt-avplay",
    forceEngine: "tizen-avplay"
  });
  assert.deepEqual(env.screenSaverCalls, [SCREEN_SAVER_OFF], "playback disables the screensaver");

  avplayInstance._onPrepared();
  avplayInstance.listeners.onbufferingstart();
  avplayInstance.listeners.onbufferingcomplete();
  assert.deepEqual(env.screenSaverCalls, [SCREEN_SAVER_OFF], "buffering keeps the display awake");

  PlayerController.pause();
  assert.deepEqual(env.screenSaverCalls, [SCREEN_SAVER_OFF, SCREEN_SAVER_ON]);

  PlayerController.resume();
  assert.deepEqual(env.screenSaverCalls, [SCREEN_SAVER_OFF, SCREEN_SAVER_ON, SCREEN_SAVER_OFF]);

  avplayInstance.listeners.onstreamcompleted();
  assert.deepEqual(env.screenSaverCalls, [
    SCREEN_SAVER_OFF,
    SCREEN_SAVER_ON,
    SCREEN_SAVER_OFF,
    SCREEN_SAVER_ON
  ]);

  await PlayerController.stop({ flushProgress: false });
  assert.deepEqual(env.screenSaverCalls, [
    SCREEN_SAVER_OFF,
    SCREEN_SAVER_ON,
    SCREEN_SAVER_OFF,
    SCREEN_SAVER_ON
  ]);
});

test("AVPlay errors restore the TV screensaver", async () => {
  avplayInstance = createMockAvPlay();
  setupController();
  await PlayerController.play("http://127.0.0.1:18080/movie.mkv", {
    itemId: "tt-avplay-error",
    forceEngine: "tizen-avplay"
  });
  avplayInstance._onPrepared();
  assert.deepEqual(env.screenSaverCalls, [SCREEN_SAVER_OFF]);

  avplayInstance.listeners.onerror("PLAYER_ERROR_CONNECTION_FAILED");
  assert.deepEqual(env.screenSaverCalls, [SCREEN_SAVER_OFF, SCREEN_SAVER_ON]);
  await PlayerController.stop({ flushProgress: false });
});

test("native playback failure, pause, resume, end, visibility and stop restore the screensaver", async () => {
  setupController();
  await PlayerController.play("http://127.0.0.1:18080/movie.mp4", {
    itemId: "tt-native",
    forceEngine: "native-file"
  });
  assert.deepEqual(env.screenSaverCalls, [SCREEN_SAVER_OFF]);

  env.video.dispatchEvent("waiting");
  assert.deepEqual(
    env.screenSaverCalls,
    [SCREEN_SAVER_OFF],
    "native buffering keeps the display awake"
  );

  PlayerController.pause();
  assert.deepEqual(env.screenSaverCalls, [SCREEN_SAVER_OFF, SCREEN_SAVER_ON]);

  PlayerController.resume();
  assert.deepEqual(env.screenSaverCalls, [SCREEN_SAVER_OFF, SCREEN_SAVER_ON, SCREEN_SAVER_OFF]);

  env.document.hidden = true;
  env.document.visibilityState = "hidden";
  env.document.dispatchEvent("visibilitychange");
  assert.deepEqual(
    env.screenSaverCalls,
    [SCREEN_SAVER_OFF, SCREEN_SAVER_ON, SCREEN_SAVER_OFF, SCREEN_SAVER_ON],
    "a hidden app must hand the display back to the TV"
  );

  env.document.hidden = false;
  env.document.visibilityState = "visible";
  env.document.dispatchEvent("visibilitychange");
  assert.deepEqual(
    env.screenSaverCalls,
    [SCREEN_SAVER_OFF, SCREEN_SAVER_ON, SCREEN_SAVER_OFF, SCREEN_SAVER_ON, SCREEN_SAVER_OFF],
    "a still-playing app keeps the screensaver off when it returns"
  );

  env.video.ended = true;
  env.video.dispatchEvent("ended");
  assert.deepEqual(env.screenSaverCalls.slice(-2), [SCREEN_SAVER_OFF, SCREEN_SAVER_ON]);

  await PlayerController.stop({ flushProgress: false });
});

test("a rejected native start restores the screensaver instead of leaving it off", async () => {
  setupController();
  env.video.play = () => Promise.reject(new Error("NotSupportedError: decoder rejected"));
  await PlayerController.play("http://127.0.0.1:18080/bad.mp4", {
    itemId: "tt-rejected",
    forceEngine: "native-file"
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(
    env.screenSaverCalls,
    [SCREEN_SAVER_OFF, SCREEN_SAVER_ON],
    "a failed start must not keep the screen awake"
  );
  await PlayerController.stop({ flushProgress: false });
});

test("non-Tizen platforms never touch the Samsung screensaver API", () => {
  Platform.current = webosAdapter;
  const state = {
    playbackSessionActive: true,
    isPlaying: true,
    isPlaybackEnded: () => false
  };
  assert.equal(PlayerController.shouldKeepTizenPlaybackAwake.call(state), false);
  PlayerController.syncTizenPlaybackKeepAwake.call(state);
  assert.deepEqual(env.screenSaverCalls, []);
  Platform.current = tizenAdapter;
});
