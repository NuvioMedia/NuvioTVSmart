import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const strip = (source) =>
  source.replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "").replace(/^export /gm, "");
const load = async (file) => strip(await readFile(new URL(file, import.meta.url), "utf8"));
// Anything a test does not name is a function that does nothing.
const internalsWith = (known) =>
  new Proxy(known, { get: (target, key) => (key in target ? target[key] : () => {}) });

const candidate = await load("./playerScreenMethods-35-play-stream-candidate.js");
const stallGuard = await load("./playerScreenMethods-38-schedule-playback-stall-guard.js");
const controls = await load("./playerScreenMethods-32-update-ui-tick.js");

function createScreen(paused, vega = false) {
  const timers = [];
  let fallbacks = 0;
  const internals = internalsWith({
    Environment: { isVega: () => vega },
    PlayerSettingsStore: {
      get: () => ({
        streamAutoPlayFallbackMaxSources: 3,
        streamAutoPlayFallbackStartupTimeoutSeconds: 15
      })
    }
  });
  const api = new Function(
    "internals",
    "isSourceFallbackActive",
    "setTimeout",
    "clearTimeout",
    "console",
    `${candidate}\nreturn createPlayerScreenMethods35();`
  )(
    internals,
    () => true,
    (run) => timers.push(run),
    () => {},
    { warn() {}, info() {} }
  );
  const screen = Object.assign(Object.create(api), {
    paused,
    autoSelectedSourceKey: "a",
    activePlaybackUrl: "http://example.test/a.mp4",
    playerMountToken: 1,
    sourceFallbackAttempts: 0,
    hasPresentedPlaybackFrame: false,
    isActiveMountToken: () => true,
    getPlaybackControlPaused() {
      return this.paused;
    },
    schedulePlaybackStallGuard() {},
    tryFallbackToNextSourceAfterError() {
      fallbacks += 1;
      return true;
    }
  });
  return { screen, timers, fallbacks: () => fallbacks };
}

test("a source is not given up while the viewer has paused it", () => {
  const { screen, timers, fallbacks } = createScreen(true);
  screen.scheduleSourceStartupTimeout();
  timers.shift()();
  assert.equal(fallbacks(), 0);
});

test("PLAY gives the source its full time again and then falls back", () => {
  const { screen, timers, fallbacks } = createScreen(true);
  screen.paused = false;
  screen.restartStartupWaitOnPlay();
  assert.equal(timers.length, 1);
  timers.shift()();
  assert.equal(fallbacks(), 1);
});

test("a Vega source that has opened gets the startup time once more, others do not", () => {
  const { screen, timers, fallbacks } = createScreen(false, true);
  screen.restartSourceStartupOnceOpened();
  assert.equal(timers.length, 0, "nothing to extend without a running timeout");
  screen.scheduleSourceStartupTimeout();
  screen.restartSourceStartupOnceOpened();
  screen.restartSourceStartupOnceOpened();
  assert.equal(timers.length, 2);
  timers.pop()();
  assert.equal(fallbacks(), 1);
  // The next source starts with the same right.
  screen.scheduleSourceStartupTimeout();
  screen.restartSourceStartupOnceOpened();
  assert.equal(timers.length, 3);

  const other = createScreen(false);
  other.screen.scheduleSourceStartupTimeout();
  other.screen.restartSourceStartupOnceOpened();
  assert.equal(other.timers.length, 1);
});

test("PLAY after the first picture starts no startup timer", () => {
  const { screen, timers } = createScreen(false);
  screen.hasPresentedPlaybackFrame = true;
  screen.restartStartupWaitOnPlay();
  assert.equal(timers.length, 0);
});

test("a pause the native player refused does not stop the startup timer", () => {
  const { screen, timers, fallbacks } = createScreen(true);
  // AVPlay rejects pause() while it prepares, so the controls still offer Pause.
  screen.getPlaybackControlPaused = () => false;
  screen.scheduleSourceStartupTimeout();
  timers.shift()();
  assert.equal(fallbacks(), 1);
});

test("the stall guard keeps a source the viewer paused and still ends a stuck one", async () => {
  for (const paused of [true, false]) {
    let run = null;
    let errors = 0;
    const api = new Function(
      "internals",
      "setTimeout",
      "console",
      `${stallGuard}\nreturn createPlayerScreenMethods38();`
    )(
      internalsWith({
        PlayerController: { playbackEngine: "native-file", video: { readyState: 0 } },
        Environment: { isWebOS: () => false, isTizen: () => false }
      }),
      (callback) => {
        run = callback;
        return 1;
      },
      { warn() {}, info() {} }
    );
    const screen = new Proxy(
      Object.assign(api, {
        activePlaybackUrl: "http://example.test/a.mp4",
        loadingVisible: true,
        bufferingActive: false,
        hasPresentedPlaybackFrame: false,
        currentEngineFsStream: null,
        webOsNativeStartupLoadingExtended: false,
        // The raw flag stays set when the native player refuses the pause.
        paused: true,
        getPlaybackControlPaused: () => paused,
        getPlaybackStallTimeoutMs: () => 18000,
        showStartupError() {
          errors += 1;
        }
      }),
      { get: (target, key) => (key in target ? target[key] : () => false) }
    );
    screen.schedulePlaybackStallGuard();
    await run();
    assert.equal(errors, paused ? 0 : 1);
  }
});

test("PLAY on a session that died while paused starts the startup timers again", () => {
  const api = new Function("internals", `${controls}\nreturn createPlayerScreenMethods32();`)(
    internalsWith({ PlayerController: { resume: () => false } })
  );
  let restarts = 0;
  const screen = Object.assign(api, {
    paused: true,
    hasPresentedPlaybackFrame: false,
    getPlaybackControlPaused: () => screen.paused,
    dismissPauseOverlay() {},
    updateMediaSessionPlaybackState() {},
    setControlsVisible() {},
    renderControlButtons() {},
    restartStartupWaitOnPlay() {
      restarts += 1;
    }
  });
  screen.togglePauseLocally();
  assert.equal(screen.paused, false);
  assert.equal(restarts, 1);
});
