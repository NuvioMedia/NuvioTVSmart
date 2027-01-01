import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.window = { innerWidth: 1920, innerHeight: 1080, webapis: {} };
globalThis.document = {
  visibilityState: "visible",
  documentElement: { clientWidth: 1920, clientHeight: 1080 },
  getElementById: () => null
};

const { Platform } = await import("../../../platform/index.js");
const { Environment } = await import("../../../platform/environment.js");
const { PlayerController } = await import("../../../core/player/playerController.js");
const { createPlayerScreenMethods30 } =
  await import("./playerScreenMethods-30-schedule-buffering-spinner-refresh.js");
const { createPlayerScreenMethods31 } =
  await import("./playerScreenMethods-31-seek-playback-seconds.js");
const { createPlayerScreenMethods36 } =
  await import("./playerScreenMethods-36-reset-playback-engine-validation.js");
const { createPlayerScreenMethods37 } =
  await import("./playerScreenMethods-37-should-defer-engine-fs-startup-stall.js");
const { createPlayerScreenMethods38 } =
  await import("./playerScreenMethods-38-schedule-playback-stall-guard.js");
const { createPlayerScreenMethods35 } =
  await import("./playerScreenMethods-35-play-stream-candidate.js");
const { createPlayerVideoEventHandlers } = await import("./playerVideoEventHandlers.js");

const URL_MKV = "https://cdn.example.invalid/episode.mkv";

// AVPlay on a Tizen 4 TV: seekTo() blocks the page for `blockMs`, so the clock
// moves on without any timer running, and the callback comes later.
function start(t, { blockMs = 0 } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1000 });
  t.mock.method(console, "warn", () => {});
  t.mock.method(Platform, "isTizen", () => true);
  t.mock.method(Environment, "isTizen", () => true);
  t.mock.method(Environment, "isWebOS", () => false);
  const native = { state: "READY", position: 0, listener: null, seekDone: null, seeks: [] };
  const avplay = {
    open() {},
    prepareAsync() {},
    setListener: (listener) => (native.listener = listener),
    setDisplayRect() {},
    getState: () => native.state,
    getCurrentTime: () => native.position,
    getDuration: () => 1_500_000,
    getTotalTrackInfo: () => [],
    getCurrentStreamInfo: () => [],
    seekTo(ms, done) {
      native.seeks.push(ms);
      t.mock.timers.setTime(Date.now() + blockMs);
      native.seekDone = () => {
        native.position = ms;
        done();
      };
    },
    play: () => (native.state = "PLAYING"),
    stop() {},
    close() {}
  };
  globalThis.webapis = { avplay };
  globalThis.window.webapis = { avplay };

  const plays = [];
  const errors = [];
  const screen = Object.assign(
    {},
    createPlayerScreenMethods35(),
    createPlayerScreenMethods30(),
    createPlayerScreenMethods31(),
    createPlayerScreenMethods36(),
    createPlayerScreenMethods37(),
    createPlayerScreenMethods38(),
    {
      activePlaybackUrl: URL_MKV,
      paused: false,
      loadingVisible: true,
      hasPresentedPlaybackFrame: false,
      pendingPlaybackRestore: { timeSeconds: 91, paused: false, attempts: 0, lastAttemptAt: 0 },
      isExternalFrameMode: () => false,
      isStartupErrorVisible: () => false,
      isLivePlayback: () => false,
      updateLoadingVisibility() {},
      updateUiTick() {},
      getPlaybackEventErrorDetail: () => "",
      getPlaybackControlPaused: () => false,
      getPlaybackCurrentSeconds: () => PlayerController.getCurrentTimeSeconds(),
      getPlaybackDurationSeconds: () => PlayerController.getDurationSeconds(),
      getStreamCandidateByUrl: () => null,
      getCurrentStreamCandidate: () => null,
      clearSkipIntroSeekSuppression() {},
      prepareBitmapSubtitleForSeek() {},
      prepareWebOsEmbeddedTextSubtitleForSeek() {},
      clearBufferingSpinnerTimer() {},
      playStreamByUrl: (url, options) =>
        plays.push({ options, restore: screen.pendingPlaybackRestore })
    }
  );
  const { onError } = createPlayerVideoEventHandlers.call(screen, { error: null }, () =>
    PlayerController.isUsingAvPlay()
  );
  PlayerController.video = {
    dispatchEvent({ type, detail }) {
      if (type === "error") {
        errors.push(detail);
        void onError({ detail });
      }
      if (type === "waiting") screen.schedulePlaybackStallGuard();
      if (["canplay", "seeked", "timeupdate"].includes(type))
        screen.attemptPendingPlaybackRestore();
      return true;
    }
  };
  Object.assign(PlayerController, {
    playbackSessionActive: true,
    currentPlaybackUrl: URL_MKV,
    startupAudioGateActive: false,
    avplaySeekSettledAt: 0,
    playRequestToken: PlayerController.playRequestToken + 1
  });
  PlayerController.playWithAvPlay(URL_MKV, {}, null, PlayerController.playRequestToken);
  PlayerController.lastTizenAvPlayRoute = { url: URL_MKV, viaLocalProxy: false };
  PlayerController.clearAvPlayPreparedPoll();
  PlayerController.avplayPreparedHandled = true;
  PlayerController.avplayReady = true;
  t.after(() => {
    screen.clearPlaybackStallGuard();
    screen.stopSeekLoadingWatchdog();
    PlayerController.teardownAvPlay();
    PlayerController.playbackSessionActive = false;
    PlayerController.isPlaying = false;
  });
  screen.attemptPendingPlaybackRestore({ force: true });
  return { native, screen, plays, errors };
}

test("a resume seek that blocks the page past both timers keeps the session (#2877)", (t) => {
  const { native, plays, errors } = start(t, { blockMs: 81_700 });
  // The overdue timers run before Samsung's queued callback.
  t.mock.timers.tick(2000);
  assert.equal(PlayerController.avplaySeekInFlight, true);
  native.listener.onbufferingstart();
  native.seekDone();
  // Buffering ends 7.7 s after the seek: AVPlay is marked ready all along.
  t.mock.timers.tick(7700);
  native.listener.onbufferingcomplete();
  t.mock.timers.tick(1000);
  assert.deepEqual([plays.length, errors.length], [0, 0]);
  assert.equal(PlayerController.getCurrentTimeSeconds(), 91);
});

test("the wait starts again when the callback runs before the overdue stall guard", (t) => {
  const { native, plays } = start(t, { blockMs: 81_700 });
  native.seekDone();
  t.mock.timers.tick(1);
  t.mock.timers.tick(7700);
  assert.equal(plays.length, 0);
});

test("buffering that never ends still falls back to the local proxy", (t) => {
  const { native, plays } = start(t);
  native.listener.onbufferingstart();
  native.seekDone();
  t.mock.timers.tick(41_000);
  assert.equal(plays.length, 1);
  assert.equal(plays[0].options.preservePlaybackState, true);
});

test("a seek that never reports back is retried at the resume position", (t) => {
  const { plays, errors } = start(t, { blockMs: 5000 });
  t.mock.timers.tick(29_000);
  assert.equal(errors.length, 0);
  t.mock.timers.tick(1000);
  assert.equal(errors[0].seekTimeout, true);
  assert.equal(plays.length, 1);
  assert.equal(plays[0].options.preservePendingRestore, true);
  assert.equal(plays[0].restore.timeSeconds, 91);
});

// The mock clock only runs a timer set by another timer on the next tick.
function tickSeconds(t, seconds) {
  for (let i = 0; i < seconds; i += 1) t.mock.timers.tick(1000);
}

test("a slow seek is not repeated while its target is still buffering (#2940)", (t) => {
  // Times from the TV: callback after 9 s, second seek 6 s later.
  const { native, screen } = start(t);
  tickSeconds(t, 9);
  native.listener.onbufferingstart();
  native.seekDone();
  tickSeconds(t, 11);
  assert.deepEqual(native.seeks, [91_000]);
  assert.equal(screen.seekLoading, true);
  // The clock is still stuck 12 s after the callback: one retry, as before.
  tickSeconds(t, 5);
  assert.deepEqual(native.seeks, [91_000, 91_000]);
});

test("a seek that blocks the page past the give-up limit is still watched", (t) => {
  const { native, screen } = start(t, { blockMs: 45_000 });
  tickSeconds(t, 5);
  native.listener.onbufferingstart();
  native.seekDone();
  tickSeconds(t, 11);
  assert.equal(native.seeks.length, 1);
  assert.equal(screen.seekLoading, true);
  tickSeconds(t, 5);
  assert.equal(native.seeks.length, 2);
});
