import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = await readFile(
  new URL("./playerScreenMethods-78-watch-tizen-avplay-frozen-frame.js", import.meta.url),
  "utf8"
);

const stripModule = (text) =>
  text
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^import\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");

function createClock(start = 1_000_000) {
  let now = start;
  return {
    date: {
      now: () => now
    },
    advance(ms) {
      now += ms;
    },
    at() {
      return now;
    }
  };
}

function loadFactory(internals, globals = {}) {
  const sandbox = {
    internals,
    console,
    Number,
    String,
    Boolean,
    Object,
    Array,
    Math,
    Set,
    Map,
    Promise,
    ...globals
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(
    `${stripModule(source)}\nglobalThis.__factory = createPlayerScreenMethods78;`,
    sandbox
  );
  return sandbox.__factory;
}

function createHarness({
  overrides = {},
  controller = {},
  environment = {},
  clock = createClock(),
  syncModule = null
} = {}) {
  const warnings = [];
  const calls = {
    seeks: [],
    markedFailed: [],
    pauses: 0,
    openSourcesPanel: 0,
    renderSourcesPanel: 0,
    uiTicks: 0,
    clearedStallGuard: 0
  };
  const playerController = {
    playbackEngine: "tizen-avplay",
    isPlaying: true,
    avplayState: "PLAYING",
    getAvPlayState() {
      return this.avplayState;
    },
    pause() {
      calls.pauses += 1;
      this.isPlaying = false;
      this.avplayState = "PAUSED";
    },
    ...controller
  };
  const internals = {
    PlayerController: playerController,
    Environment: {
      isTizen: () => true,
      ...environment
    }
  };
  const methods = loadFactory(internals, {
    Date: clock.date,
    console: { ...console, warn: (...args) => warnings.push(args) }
  })();
  const screen = {
    ...methods,
    activePlaybackUrl: "http://127.0.0.1:2710/proxy/movie.mkv",
    hasPresentedPlaybackFrame: true,
    paused: false,
    seekLoading: false,
    bufferingActive: false,
    loadingVisible: false,
    isStartupErrorVisible: () => false,
    isExternalFrameMode: () => false,
    isLivePlayback: () => false,
    getPlaybackDurationSeconds: () => 7855.807,
    seekPlaybackSeconds(targetSeconds) {
      calls.seeks.push(targetSeconds);
      return true;
    },
    markPlaybackSourceFailed(url) {
      calls.markedFailed.push(url);
    },
    clearPlaybackStallGuard() {
      calls.clearedStallGuard += 1;
    },
    releaseStartupAudioGate() {},
    dismissPauseOverlay() {},
    updateLoadingVisibility() {},
    updateMediaSessionPlaybackState() {},
    setControlsVisible() {},
    getStreamCandidateByUrl: () => ({ id: "s1" }),
    getCurrentStreamCandidate: () => ({ id: "s1" }),
    mediaErrorMessage: () => "Playback error",
    formatPlaybackErrorForSources: (message, options) => `${message} [${options.reason}]`,
    openSourcesPanel() {
      calls.openSourcesPanel += 1;
      this.sourcesPanelVisible = true;
      // The real open path reloads sources when the request key is not complete,
      // and reloadSources clears the previous error before re-rendering.
      this.sourcesError = "";
      this.renderSourcesPanel();
    },
    renderSourcesPanel() {
      calls.renderSourcesPanel += 1;
    },
    updateUiTick() {
      calls.uiTicks += 1;
    },
    ...overrides
  };
  if (syncModule) {
    // Some tests exercise the updateUiTick call site directly.
    void syncModule;
  }
  return { screen, calls, warnings, controller: playerController, clock };
}

function runFrozenSamples(screen, clock, positionSeconds, { seconds = 6, stepMs = 1000 } = {}) {
  let recovered = screen.checkTizenAvPlayFrozenFrame(positionSeconds);
  for (let elapsed = stepMs; elapsed <= seconds * 1000; elapsed += stepMs) {
    clock.advance(stepMs);
    recovered = screen.checkTizenAvPlayFrozenFrame(positionSeconds) || recovered;
  }
  return recovered;
}

test("1. recovers a frozen Tizen AVPlay frame by skipping 10 seconds ahead after the stall window", () => {
  const clock = createClock();
  const { screen, calls, warnings } = createHarness({ clock });
  const frozenAt = 3179.877;

  assert.equal(screen.checkTizenAvPlayFrozenFrame(frozenAt), false);
  for (let i = 0; i < 5; i += 1) {
    clock.advance(1000);
    assert.equal(
      screen.checkTizenAvPlayFrozenFrame(frozenAt),
      false,
      `must not skip after ${i + 1}s`
    );
  }
  assert.deepEqual(calls.seeks, []);

  clock.advance(1000);
  assert.equal(screen.checkTizenAvPlayFrozenFrame(frozenAt), true);
  assert.equal(calls.seeks.length, 1);
  assert.equal(calls.pauses, 0, "a successful skip-ahead should not pause playback");
  assert.ok(
    Math.abs(calls.seeks[0] - (frozenAt + 10)) < 0.001,
    "skip target should be 10 seconds ahead"
  );
  assert.equal(screen.tizenAvPlayFrozenFrameRecoveryAt.length, 1);
  assert.equal(
    screen.tizenAvPlayFrozenFrameAnchorSeconds,
    frozenAt,
    "anchor resets after recovery"
  );
  assert.ok(
    warnings.some((args) =>
      String(args[0]).includes("picture frozen while playing; skipping ahead")
    ),
    "recovery should be logged for diagnostics"
  );
});

test("2. normal playback and sub-second jitter never trigger recovery", () => {
  const clock = createClock();
  const { screen, calls } = createHarness({ clock });
  for (let i = 0; i < 30; i += 1) {
    clock.advance(1000);
    assert.equal(screen.checkTizenAvPlayFrozenFrame(100 + i), false);
  }
  // Position changes below the progress epsilon accumulate until they pass it.
  for (let i = 0; i < 12; i += 1) {
    clock.advance(1000);
    assert.equal(screen.checkTizenAvPlayFrozenFrame(130 + i * 0.05), false);
  }
  assert.deepEqual(calls.seeks, []);
});

test("3. does not watch paused, buffering, loading, seeking, external or live playback", () => {
  const states = [
    { paused: true },
    { bufferingActive: true },
    { loadingVisible: true },
    { seekLoading: true },
    { hasPresentedPlaybackFrame: false },
    { isStartupErrorVisible: () => true },
    { isExternalFrameMode: () => true },
    { isLivePlayback: () => true }
  ];
  for (const overrides of states) {
    const clock = createClock();
    const { screen, calls } = createHarness({ clock, overrides });
    assert.equal(runFrozenSamples(screen, clock, 500, { seconds: 10 }), false);
    assert.deepEqual(calls.seeks, []);
  }

  const clock = createClock();
  const { screen, calls } = createHarness({ clock, controller: { avplayState: "PAUSED" } });
  assert.equal(runFrozenSamples(screen, clock, 500, { seconds: 10 }), false);
  assert.deepEqual(calls.seeks, []);

  const pausedClock = createClock();
  const pausedHarness = createHarness({ clock: pausedClock, controller: { isPlaying: false } });
  assert.equal(runFrozenSamples(pausedHarness.screen, pausedClock, 500, { seconds: 10 }), false);
  assert.deepEqual(pausedHarness.calls.seeks, []);
});

test("4. restarts the stall window after a pause or buffering gap", () => {
  const clock = createClock();
  const { screen, calls } = createHarness({ clock });
  screen.checkTizenAvPlayFrozenFrame(500);
  clock.advance(5000);
  screen.paused = true;
  assert.equal(screen.checkTizenAvPlayFrozenFrame(500), false);
  assert.equal(screen.tizenAvPlayFrozenFrameAnchorSeconds, null);

  clock.advance(30000);
  screen.paused = false;
  assert.equal(screen.checkTizenAvPlayFrozenFrame(500), false);
  clock.advance(5000);
  assert.equal(
    screen.checkTizenAvPlayFrozenFrame(500),
    false,
    "must wait a full stall window after resuming"
  );
  assert.deepEqual(calls.seeks, []);

  clock.advance(1000);
  assert.equal(screen.checkTizenAvPlayFrozenFrame(500), true);
  assert.deepEqual(calls.seeks, [510]);
});

test("5. a backward jump re-anchors the watch instead of counting as frozen", () => {
  const clock = createClock();
  const { screen, calls } = createHarness({ clock });
  screen.checkTizenAvPlayFrozenFrame(800);
  clock.advance(5000);
  assert.equal(screen.checkTizenAvPlayFrozenFrame(795), false);
  assert.equal(screen.tizenAvPlayFrozenFrameAnchorSeconds, 795);
  clock.advance(1000);
  assert.equal(screen.checkTizenAvPlayFrozenFrame(795), false);
  assert.deepEqual(calls.seeks, []);
});

test("6. throttles position sampling to the configured interval", () => {
  const clock = createClock();
  const { screen, calls } = createHarness({ clock });
  assert.equal(screen.checkTizenAvPlayFrozenFrame(300), false);
  clock.advance(200);
  assert.equal(screen.checkTizenAvPlayFrozenFrame(300), false);
  assert.equal(
    screen.tizenAvPlayFrozenFrameCheckedAt,
    clock.at() - 200,
    "samples faster than 500ms are ignored"
  );
  clock.advance(400);
  assert.equal(screen.checkTizenAvPlayFrozenFrame(300), false);
  assert.equal(screen.tizenAvPlayFrozenFrameCheckedAt, clock.at());
  for (let i = 0; i < 6; i += 1) {
    clock.advance(1000);
    screen.checkTizenAvPlayFrozenFrame(300);
  }
  assert.equal(calls.seeks.length, 1);
  assert.deepEqual(calls.seeks, [310]);
});

test("7. limits repeated skip-ahead recoveries in a rolling window and then leaves playback for manual source selection", () => {
  const clock = createClock();
  const { screen, calls } = createHarness({ clock });
  const start = clock.at();

  assert.equal(screen.recoverTizenAvPlayFrozenFrame({ positionSeconds: 100, now: start }), true);
  assert.equal(
    screen.recoverTizenAvPlayFrozenFrame({ positionSeconds: 120, now: start + 7000 }),
    true
  );
  assert.equal(
    screen.recoverTizenAvPlayFrozenFrame({ positionSeconds: 140, now: start + 14000 }),
    true
  );
  assert.deepEqual(calls.seeks, [110, 130, 150]);
  assert.equal(screen.paused, false);

  const remaining = screen.recoverTizenAvPlayFrozenFrame({
    positionSeconds: 160,
    now: start + 21000
  });
  assert.equal(remaining, false);
  assert.equal(calls.seeks.length, 3, "fourth freeze inside the window must not auto-skip again");
  assert.equal(screen.paused, true);
  assert.equal(screen.loadingVisible, false);
  assert.equal(screen.bufferingActive, false);
  assert.match(screen.sourcesError, /frozen-frame/);
  assert.deepEqual(calls.markedFailed, [screen.activePlaybackUrl]);
  assert.equal(calls.pauses, 1, "native AVPlay must be paused before opening the sources panel");
  assert.equal(
    calls.openSourcesPanel,
    1,
    "the sources panel must actually open for manual selection"
  );
  assert.equal(calls.renderSourcesPanel, 2);
  assert.equal(calls.clearedStallGuard, 1);
  assert.equal(calls.uiTicks, 1);

  // Once the old attempts fall outside the rolling window, skip-ahead is available again.
  clock.advance(65000);
  assert.equal(
    screen.recoverTizenAvPlayFrozenFrame({ positionSeconds: 200, now: clock.at() }),
    true
  );
  assert.deepEqual(calls.seeks, [110, 130, 150, 210]);
});

test("8. a new stream URL starts with a fresh recovery budget and resets old attempts", () => {
  const clock = createClock();
  const { screen, calls } = createHarness({ clock });
  const start = clock.at();
  screen.recoverTizenAvPlayFrozenFrame({ positionSeconds: 50, now: start });
  screen.recoverTizenAvPlayFrozenFrame({ positionSeconds: 70, now: start + 5000 });
  screen.activePlaybackUrl = "http://127.0.0.1:2710/proxy/next-episode.mkv";
  assert.equal(
    screen.recoverTizenAvPlayFrozenFrame({ positionSeconds: 10, now: start + 9000 }),
    true
  );
  assert.equal(
    screen.tizenAvPlayFrozenFrameRecoveryUrl,
    "http://127.0.0.1:2710/proxy/next-episode.mkv"
  );
  assert.equal(screen.tizenAvPlayFrozenFrameRecoveryAt.length, 1);
  assert.deepEqual(calls.seeks, [60, 80, 20]);
});

test("9. does not skip past the end and falls back to manual source selection instead", () => {
  const clock = createClock();
  const { screen, calls } = createHarness({
    clock,
    overrides: { getPlaybackDurationSeconds: () => 100 }
  });
  const recovered = screen.recoverTizenAvPlayFrozenFrame({ positionSeconds: 92, now: clock.at() });
  assert.equal(recovered, false);
  assert.deepEqual(calls.seeks, []);
  assert.equal(screen.paused, true);
  assert.match(screen.sourcesError, /frozen-frame/);
  assert.equal(calls.pauses, 1);
  assert.equal(calls.openSourcesPanel, 1);
  assert.equal(calls.renderSourcesPanel, 2);
});

test("10. non-Tizen or non-AVPlay engines never trigger recovery and clear the watch state", () => {
  for (const harnessOptions of [
    { environment: { isTizen: () => false } },
    { controller: { playbackEngine: "hls.js" } },
    { controller: { playbackEngine: "native-file" } }
  ]) {
    const clock = createClock();
    const { screen, calls } = createHarness({ clock, ...harnessOptions });
    screen.checkTizenAvPlayFrozenFrame(400);
    assert.equal(screen.tizenAvPlayFrozenFrameAnchorSeconds, null);
    for (let i = 0; i < 10; i += 1) {
      clock.advance(1000);
      assert.equal(screen.checkTizenAvPlayFrozenFrame(400), false);
    }
    assert.deepEqual(calls.seeks, []);
  }
});

test("11. reports recovery back to the tick loop when the seek request cannot be issued", () => {
  const clock = createClock();
  const { screen, calls, warnings } = createHarness({
    clock,
    overrides: {
      seekPlaybackSeconds: () => false
    }
  });
  assert.equal(runFrozenSamples(screen, clock, 700, { seconds: 6 }), false);
  assert.equal(screen.paused, true);
  assert.match(screen.sourcesError, /frozen-frame/);
  assert.equal(calls.pauses, 1);
  assert.equal(calls.openSourcesPanel, 1);
  assert.equal(calls.renderSourcesPanel, 2);
  assert.ok(
    warnings.some((args) => String(args[0]).includes("automatic recovery stopped")),
    "unavailable seek should be logged"
  );
});

test("12. updateUiTick checks the frozen frame watchdog with the live playback position", async () => {
  const tickSource = await readFile(
    new URL("./playerScreenMethods-32-update-ui-tick.js", import.meta.url),
    "utf8"
  );
  assert.match(
    tickSource,
    /const current = this\.getPlaybackCurrentSeconds\(\);\s*\n\s*this\.checkTizenAvPlayFrozenFrame\?\.\(current\);/,
    "the 1-second UI tick must keep sampling the native clock so a frozen frame is noticed without AVPlay callbacks"
  );
});

test("13. tears down a native AVPlay session that refuses to pause and does not re-arm while Sources is open", () => {
  const clock = createClock();
  const { screen, calls, controller } = createHarness({ clock });
  let teardowns = 0;
  controller.pause = () => {};
  controller.teardownAvPlay = () => {
    teardowns += 1;
  };

  const start = clock.at();
  screen.recoverTizenAvPlayFrozenFrame({ positionSeconds: 100, now: start });
  screen.recoverTizenAvPlayFrozenFrame({ positionSeconds: 120, now: start + 7000 });
  screen.recoverTizenAvPlayFrozenFrame({ positionSeconds: 140, now: start + 14000 });
  assert.equal(
    screen.recoverTizenAvPlayFrozenFrame({ positionSeconds: 160, now: start + 21000 }),
    false
  );
  assert.equal(teardowns, 1, "a pause failure must fall back to closing the native session");
  assert.equal(controller.isPlaying, false);
  assert.equal(screen.sourcesPanelVisible, true);
  assert.match(screen.sourcesError, /frozen-frame/);

  // Even if another state sync flips paused back, the open Sources panel keeps
  // the watchdog from re-arming and repeatedly reopening it.
  screen.paused = false;
  controller.isPlaying = true;
  clock.advance(10000);
  assert.equal(screen.checkTizenAvPlayFrozenFrame(160), false);
  assert.equal(calls.openSourcesPanel, 1);
  assert.equal(calls.seeks.length, 3);
});
