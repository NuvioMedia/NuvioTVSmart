import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";

async function loadControllerMethods03(clock) {
  const source = await readFile(
    new URL("./playerControllerMethods-03-start-av-play-tick-timer.js", import.meta.url),
    "utf8"
  );
  const intervals = [];
  const context = vm.createContext({
    internals: { logTizenAvPlayDebug: () => {} },
    Date: { now: () => clock.now },
    JSON,
    Number,
    String,
    setInterval: (callback, delay) => {
      const interval = { callback, delay, cleared: false };
      intervals.push(interval);
      return interval;
    },
    clearInterval: (interval) => {
      if (interval) {
        interval.cleared = true;
      }
    },
    setTimeout: () => 0,
    clearTimeout: () => {}
  });
  vm.runInContext(
    source.replace(/^import .*$/gm, "").replace(/^export /gm, "") +
      "\nthis.exports = { createPlayerControllerMethods03 };",
    context
  );
  return { ...context.exports, intervals };
}

async function loadVideoEventHandlers(overrides = {}) {
  const source = await readFile(
    new URL("../../ui/screens/player/playerVideoEventHandlers.js", import.meta.url),
    "utf8"
  );
  const context = vm.createContext({
    internals: {
      PlayerController: overrides.PlayerController || {
        playbackEngine: "tizen-avplay",
        getLastPlaybackErrorCode: () => 0
      },
      Environment: { isWebOS: () => false, isTizen: () => true },
      logEngineFsDebug: () => {},
      isTerminalHlsHttpStatus: () => false,
      isExpiredStreamUrl: () => false,
      isTizenAvPlayPlayback: () => true,
      ...overrides.internals
    },
    Date,
    Number,
    String,
    Boolean,
    console: { warn: () => {}, log: () => {}, info: () => {} }
  });
  vm.runInContext(
    source.replace(/^import .*$/gm, "").replace(/^export /gm, "") +
      "\nthis.exports = { createPlayerVideoEventHandlers };",
    context
  );
  return context.exports.createPlayerVideoEventHandlers;
}

function createController(methods, overrides = {}) {
  let stopped = 0;
  let closed = 0;
  let keepAwakeSynced = 0;
  const controller = {
    ...methods,
    avplayTickTimer: null,
    avplayAudioTracks: [],
    avplaySubtitleTracks: [],
    selectedAvPlayAudioTrackIndex: -1,
    selectedAvPlaySubtitleTrackIndex: -1,
    pendingAvPlayAudioTrackIndex: -1,
    pendingAvPlaySubtitleTrackIndex: -1,
    desiredAvPlayAudioTrackUntil: 0,
    desiredAvPlaySubtitleTrackUntil: 0,
    avplaySeekInFlight: false,
    avplayReady: true,
    avplayPlaybackStarted: true,
    avplayPreparedHandled: true,
    avplayEnded: false,
    startupAudioGateActive: false,
    isPlaying: true,
    playbackEngine: "tizen-avplay",
    events: [],
    get stoppedCount() {
      return stopped;
    },
    get closedCount() {
      return closed;
    },
    get keepAwakeSyncCount() {
      return keepAwakeSynced;
    },
    isUsingAvPlay: () => true,
    getAvPlay: () => ({
      getCurrentTime: () => 12_000,
      getDuration: () => 600_000
    }),
    getAvPlayState: () => "PLAYING",
    stopAvPlayTickTimer() {
      stopped += 1;
      if (this.avplayTickTimer) {
        this.avplayTickTimer.cleared = true;
        this.avplayTickTimer = null;
      }
    },
    closeNativeAvPlaySession() {
      closed += 1;
    },
    syncPlaybackKeepAwake() {
      keepAwakeSynced += 1;
    },
    syncAvPlayTrackInfo() {},
    emitVideoEvent(name, detail) {
      this.events.push({ name, detail });
    },
    ...overrides
  };
  return controller;
}

test("startAvPlayTickTimer emits backend_disconnected after 3 consecutive NONE/IDLE ticks while playing", async () => {
  const clock = { now: 10_000 };
  const { createPlayerControllerMethods03, intervals } = await loadControllerMethods03(clock);
  let state = "PLAYING";
  const controller = createController(createPlayerControllerMethods03(), {
    getAvPlayState: () => state
  });

  controller.startAvPlayTickTimer();
  assert.equal(intervals.length, 1);

  // Two transient NONE ticks followed by a healthy PLAYING tick must reset the counter.
  state = "NONE";
  clock.now += 1000;
  intervals[0].callback();
  clock.now += 1000;
  intervals[0].callback();
  assert.equal(
    controller.events.filter((e) => e.name === "error").length,
    0,
    "2 transient NONE ticks must not trigger disconnect"
  );

  state = "PLAYING";
  clock.now += 1000;
  intervals[0].callback();

  // Three consecutive NONE/IDLE ticks must stop timer, close stale handle, and emit error.
  state = "NONE";
  clock.now += 1000;
  intervals[0].callback();
  state = "IDLE";
  clock.now += 1000;
  intervals[0].callback();
  assert.equal(controller.events.filter((e) => e.name === "error").length, 0);

  state = "NONE";
  clock.now += 1000;
  intervals[0].callback();

  const errors = controller.events.filter((e) => e.name === "error");
  assert.equal(errors.length, 1, "3rd consecutive dead-backend tick must emit error");
  assert.equal(errors[0].detail.avplayError, "player_error_backend_disconnected");
  assert.equal(errors[0].detail.mediaErrorCode, 2);
  assert.equal(controller.isPlaying, false);
  assert.equal(controller.avplayReady, false);
  assert.equal(controller.closedCount, 1);
  assert.equal(controller.stoppedCount, 2, "initial stop on start + stop on disconnect");
});

test("startAvPlayTickTimer emits backend_disconnected after 3 consecutive getCurrentTime failures", async () => {
  const clock = { now: 20_000 };
  const { createPlayerControllerMethods03, intervals } = await loadControllerMethods03(clock);
  const controller = createController(createPlayerControllerMethods03(), {
    getAvPlay: () => ({
      getCurrentTime() {
        throw new Error("IPC disconnected");
      },
      getDuration: () => 600_000
    }),
    getAvPlayState: () => "PLAYING"
  });

  controller.startAvPlayTickTimer();
  for (let i = 0; i < 3; i += 1) {
    clock.now += 1000;
    intervals[0].callback();
  }

  const errors = controller.events.filter((e) => e.name === "error");
  assert.equal(errors.length, 1);
  assert.equal(errors[0].detail.avplayError, "player_error_backend_disconnected");
});

test("startAvPlayTickTimer does not trigger backend_disconnected while paused or seeking", async () => {
  const clock = { now: 30_000 };
  const { createPlayerControllerMethods03, intervals } = await loadControllerMethods03(clock);
  const controller = createController(createPlayerControllerMethods03(), {
    isPlaying: false,
    getAvPlayState: () => "NONE"
  });

  controller.startAvPlayTickTimer();
  for (let i = 0; i < 5; i += 1) {
    clock.now += 1000;
    intervals[0].callback();
  }
  assert.equal(controller.events.filter((e) => e.name === "error").length, 0);
});

test("playerVideoEventHandlers retries mid-playback backend_disconnected and player_error_generic on tizen-avplay", async () => {
  const createHandlers = await loadVideoEventHandlers();
  const makeScreen = ({ hasPresentedPlaybackFrame = true, retryReturns = true } = {}) => {
    let retryCalls = 0;
    let fatalMarked = 0;
    return {
      get retryCalls() {
        return retryCalls;
      },
      get fatalMarked() {
        return fatalMarked;
      },
      playerRouteActive: true,
      playerMountToken: 1,
      activePlaybackUrl: "https://example.invalid/video.mkv",
      hasPresentedPlaybackFrame,
      currentEngineFsStream: null,
      paused: false,
      loadingVisible: false,
      bufferingActive: false,
      sourcesError: null,
      getStreamCandidateByUrl: () => null,
      getCurrentStreamCandidate: () => null,
      isExternalFrameMode: () => false,
      isStartupErrorVisible: () => false,
      getPlaybackEventErrorDetail: () => "",
      scheduleTizenAvPlayConnectionErrorRetry() {
        retryCalls += 1;
        return retryReturns;
      },
      tryServerPlaybackFallback: () => false,
      markPlaybackSourceFailed() {
        fatalMarked += 1;
      },
      clearPlaybackStallGuard() {},
      releaseStartupAudioGate() {},
      dismissPauseOverlay() {},
      updateLoadingVisibility() {},
      setControlsVisible() {},
      getStartupErrorMessage: () => "Playback error",
      showStartupError(message) {
        this.startupErrorMessage = message;
      }
    };
  };

  // Mid-playback backend_disconnected -> retries cleanly.
  const screen1 = makeScreen();
  await createHandlers
    .call(screen1, {}, () => true)
    .onError({
      detail: {
        playbackEngine: "tizen-avplay",
        mediaErrorCode: 2,
        avplayError: "player_error_backend_disconnected"
      }
    });
  assert.equal(screen1.retryCalls, 1);
  assert.equal(screen1.fatalMarked, 0);

  // Mid-playback player_error_generic -> retries cleanly.
  const screen2 = makeScreen();
  await createHandlers
    .call(screen2, {}, () => true)
    .onError({
      detail: {
        playbackEngine: "tizen-avplay",
        mediaErrorCode: 3,
        avplayError: "player_error_generic"
      }
    });
  assert.equal(screen2.retryCalls, 1);
  assert.equal(screen2.fatalMarked, 0);

  // A live channel that fails with a format error goes to the next engine, or
  // reopens when there is none; other content keeps the error (#2340).
  for (const [live, nextEngine, retries, engines] of [
    [true, "native-hls", 0, ["native-hls"]],
    [true, null, 1, []],
    [false, "native-hls", 0, []]
  ]) {
    const screen = makeScreen();
    const switched = [];
    screen.playStreamByUrl = (_url, options) => switched.push(options.forceEngine);
    const createLiveHandlers = await loadVideoEventHandlers({
      PlayerController: {
        playbackEngine: "tizen-avplay",
        getLastPlaybackErrorCode: () => 0,
        isLivePlaybackItemType: () => live,
        getAlternativePlaybackEngine: () => nextEngine
      }
    });
    await createLiveHandlers
      .call(screen, {}, () => true)
      .onError({
        detail: {
          playbackEngine: "tizen-avplay",
          mediaErrorCode: 4,
          avplayError: "PLAYER_ERROR_NOT_SUPPORTED_FORMAT"
        }
      });
    assert.equal(screen.retryCalls, retries);
    assert.deepEqual(switched, engines);
    assert.equal(screen.fatalMarked, live ? 0 : 1);
  }

  // The same goes for a live channel that hls.js can no longer decode (#2702).
  for (const [live, tizen, mediaErrorCode, nextEngine, engines] of [
    [true, true, 3, "tizen-avplay", ["tizen-avplay"]],
    [true, true, 3, null, []],
    [true, true, 2, "tizen-avplay", []],
    [false, true, 3, "tizen-avplay", []],
    [true, false, 3, "native-hls", []]
  ]) {
    const screen = makeScreen();
    const switched = [];
    screen.playStreamByUrl = (_url, options) => switched.push(options.forceEngine);
    const createHlsHandlers = await loadVideoEventHandlers({
      PlayerController: {
        playbackEngine: "hls.js",
        getLastPlaybackErrorCode: () => 0,
        isLivePlaybackItemType: () => live,
        getAlternativePlaybackEngine: () => nextEngine
      },
      internals: { Environment: { isWebOS: () => !tizen, isTizen: () => tizen } }
    });
    await createHlsHandlers
      .call(screen, {}, () => false)
      .onError({
        detail: {
          playbackEngine: "hls.js",
          mediaErrorCode,
          hlsErrorDetails: "mediaSourceRequiresReset"
        }
      });
    assert.deepEqual(switched, engines);
    assert.equal(screen.retryCalls, 0);
    assert.equal(screen.fatalMarked, engines.length ? 0 : 1);
  }

  // Exhausted retry budget -> falls through to fatal error UI.
  const screen3 = makeScreen({ retryReturns: false });
  await createHandlers
    .call(screen3, {}, () => true)
    .onError({
      detail: {
        playbackEngine: "tizen-avplay",
        mediaErrorCode: 2,
        avplayError: "player_error_backend_disconnected"
      }
    });
  assert.equal(screen3.retryCalls, 1);
  assert.equal(screen3.fatalMarked, 1);
  assert.equal(screen3.paused, true);
  // PLAY cannot resume a closed session, so the error must be on the screen (#2589).
  assert.equal(screen3.startupErrorMessage, "Playback error");

  // Before first frame -> does not use mid-playback connection retry.
  const screen4 = makeScreen({ hasPresentedPlaybackFrame: false });
  screen4.schedulePlaybackStallGuard = () => {};
  screen4.isCurrentSourceLikelyMkv = () => false;
  screen4.getStartupErrorMessage = () => "Startup error";
  screen4.showStartupError = () => {};
  await createHandlers
    .call(screen4, {}, () => true)
    .onError({
      detail: {
        playbackEngine: "tizen-avplay",
        mediaErrorCode: 2,
        avplayError: "player_error_backend_disconnected"
      }
    });
  assert.equal(screen4.retryCalls, 0);
});
