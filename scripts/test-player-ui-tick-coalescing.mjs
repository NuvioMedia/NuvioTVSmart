import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";
import {
  buildPlayerSlowTickStateKey,
  shouldRunPlayerSlowTick
} from "../js/ui/screens/player/playerUiTickCadence.js";

// The player UI tick is driven by native timeupdate (~4 Hz), the AVPlay time
// callback plus its 1 s poll, progress events and the 1 s heartbeat. These
// tests pin the coalescing contract of requestUiTick(): one tick per interval,
// trailing edge never dropped, direct updateUiTick() calls unaffected.

async function loadTickMethods(clock) {
  const source = await readFile(
    new URL("../js/ui/screens/player/playerScreenMethods-32-update-ui-tick.js", import.meta.url),
    "utf8"
  );
  const timers = [];
  const context = vm.createContext({
    internals: {
      deltaMsForKeyRepeat: () => 0,
      clamp: (value, min, max) => Math.min(max, Math.max(min, value)),
      formatTime: () => "",
      PlayerController: {},
      PlayerSettingsStore: { get: () => ({}), getSnapshot: () => ({}) },
      t: (key, params, fallback) => fallback
    },
    syncHtmlSubtitleClearance: () => {},
    syncPlayerPlaybackBadges: () => {},
    buildPlayerSlowTickStateKey,
    shouldRunPlayerSlowTick,
    performance: { now: () => clock.now },
    setTimeout: (callback, delay) => {
      const timer = { callback, at: clock.now + Number(delay || 0), cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimeout: (timer) => {
      if (timer) timer.cleared = true;
    }
  });
  vm.runInContext(
    source.replace(/^import .*$/gm, "").replace(/^export /gm, "") +
      "\nthis.methods = createPlayerScreenMethods32();",
    context
  );
  const advance = (ms) => {
    clock.now += ms;
    timers
      .filter((timer) => !timer.cleared && !timer.fired && timer.at <= clock.now)
      .sort((left, right) => left.at - right.at)
      .forEach((timer) => {
        timer.fired = true;
        timer.callback();
      });
  };
  const pending = () => timers.filter((timer) => !timer.cleared && !timer.fired).length;
  return { methods: context.methods, advance, pending };
}

function createScreen(methods) {
  const screen = {
    ...methods,
    ticks: 0,
    uiTickPendingTimer: null,
    lastUiTickAt: 0,
    // External frame mode returns right after the tick is stamped, which keeps
    // the fixture free of the player DOM while exercising the real method.
    isExternalFrameMode: () => true
  };
  const realUpdate = screen.updateUiTick;
  screen.updateUiTick = function updateUiTick() {
    this.ticks += 1;
    return realUpdate.call(this);
  };
  return screen;
}

test("an idle screen ticks synchronously on the first request", async () => {
  const clock = { now: 10_000 };
  const { methods, pending } = await loadTickMethods(clock);
  const screen = createScreen(methods);
  screen.requestUiTick();
  assert.equal(screen.ticks, 1);
  assert.equal(pending(), 0, "no trailing timer when the tick ran immediately");
  assert.equal(screen.lastUiTickAt, 10_000);
});

test("a burst of progress events collapses into one trailing tick", async () => {
  const clock = { now: 5_000 };
  const { methods, advance, pending } = await loadTickMethods(clock);
  const screen = createScreen(methods);
  screen.requestUiTick();
  assert.equal(screen.ticks, 1);
  // timeupdate at 4 Hz plus an AVPlay callback and a progress event inside 250 ms.
  [40, 60, 80, 110, 150].forEach((at) => {
    clock.now = 5_000 + at;
    screen.requestUiTick();
  });
  assert.equal(screen.ticks, 1, "burst did not run extra ticks");
  assert.equal(pending(), 1, "exactly one trailing timer is armed");
  advance(99);
  assert.equal(screen.ticks, 1, "trailing tick waits for the interval boundary");
  advance(1);
  assert.equal(screen.ticks, 2, "trailing tick fires once at the boundary");
  assert.equal(pending(), 0);
  assert.equal(screen.uiTickPendingTimer, null);
});

test("a direct updateUiTick() cancels a pending trailing tick", async () => {
  const clock = { now: 1_000 };
  const { methods, advance, pending } = await loadTickMethods(clock);
  const screen = createScreen(methods);
  screen.requestUiTick();
  clock.now = 1_100;
  screen.requestUiTick();
  assert.equal(pending(), 1);
  // Pause/seeked handlers call updateUiTick() directly for immediate feedback.
  screen.updateUiTick();
  assert.equal(screen.ticks, 2);
  assert.equal(pending(), 0, "the direct tick cleared the trailing timer");
  advance(1_000);
  assert.equal(screen.ticks, 2, "nothing fires later");
});

test("requests after the interval tick immediately again", async () => {
  const clock = { now: 20_000 };
  const { methods } = await loadTickMethods(clock);
  const screen = createScreen(methods);
  screen.requestUiTick();
  clock.now = 20_250;
  screen.requestUiTick();
  clock.now = 21_250;
  screen.requestUiTick();
  assert.equal(screen.ticks, 3);
});

test("a screen whose clock reads zero still ticks on the first request", async () => {
  const clock = { now: 0 };
  const { methods, pending } = await loadTickMethods(clock);
  const screen = createScreen(methods);
  screen.requestUiTick();
  assert.equal(screen.ticks, 1);
  assert.equal(pending(), 0);
});

test("metadata and next-up work runs once per second, not on every position tick", async () => {
  const clock = { now: 40_000 };
  const { methods } = await loadTickMethods(clock);
  const counts = {
    prefetch: 0,
    nextEpisodeCheck: 0,
    postPlay: 0,
    autoplay: 0,
    nextEpisodeRender: 0
  };
  const screen = {
    ...methods,
    uiRefs: {},
    lastUiTickAt: 0,
    playerRouteActive: false,
    chapterSkipIntervalsLoaded: true,
    isExternalFrameMode: () => false,
    isStartupErrorVisible: () => false,
    syncHdrPresentation: () => {},
    syncChaptersPanelHighlight: () => {},
    syncStartupGateAndParentalGuide: () => {},
    isLivePlayback: () => false,
    liveWatchClock: { update: () => 0 },
    getPlaybackCurrentSeconds: () => 10,
    getPlaybackDisplayCurrentSeconds: () => 10,
    getPlaybackDisplayDurationSeconds: () => 100,
    getPlaybackBufferedSeconds: () => 0,
    getPlaybackSpeed: () => 1,
    updateActiveSkipInterval: () => {},
    updateSkipIntroCountdown: () => {},
    renderProgressPosition: () => {},
    syncSkipIntroButtonProgress: () => {},
    renderSkipIntroButton: () => {},
    syncPlayerOverlayLayoutState: () => {},
    renderBitmapSubtitleAtCurrentTime: () => {},
    syncPauseOverlayState: () => {},
    ensureNextEpisodeStreamsPrefetch: () => {
      counts.prefetch += 1;
    },
    shouldShowNextEpisodeCard: () => {
      counts.nextEpisodeCheck += 1;
      return false;
    },
    refreshLoadingOverlayProgress: () => {},
    evaluatePostPlayRecommendation: () => {
      counts.postPlay += 1;
    },
    maybeAutoplayNextEpisode: () => {
      counts.autoplay += 1;
    },
    renderNextEpisodeCard: () => {
      counts.nextEpisodeRender += 1;
    }
  };

  screen.updateUiTick();
  assert.deepEqual(counts, {
    prefetch: 1,
    nextEpisodeCheck: 1,
    postPlay: 1,
    autoplay: 1,
    nextEpisodeRender: 1
  });

  clock.now += 250;
  screen.updateUiTick();
  assert.deepEqual(counts, {
    prefetch: 1,
    nextEpisodeCheck: 1,
    postPlay: 1,
    autoplay: 1,
    nextEpisodeRender: 1
  });

  clock.now += 750;
  screen.updateUiTick();
  assert.deepEqual(counts, {
    prefetch: 2,
    nextEpisodeCheck: 2,
    postPlay: 2,
    autoplay: 2,
    nextEpisodeRender: 2
  });

  clock.now += 250;
  screen.audioDialogVisible = true;
  screen.updateUiTick();
  assert.equal(counts.nextEpisodeCheck, 3, "opening a dialog refreshes immediately");

  clock.now += 250;
  screen.episodePanelVisible = true;
  screen.updateUiTick();
  assert.equal(counts.nextEpisodeCheck, 4, "opening the episode panel refreshes immediately");

  clock.now += 250;
  screen.updateUiTick();
  assert.equal(
    counts.nextEpisodeCheck,
    4,
    "the slow group stays gated after the state stops changing"
  );
});

test("cancelPendingUiTick() drops the trailing timer on cleanup", async () => {
  const clock = { now: 30_000 };
  const { methods, advance, pending } = await loadTickMethods(clock);
  const screen = createScreen(methods);
  screen.requestUiTick();
  clock.now = 30_050;
  screen.requestUiTick();
  assert.equal(pending(), 1);
  screen.cancelPendingUiTick();
  assert.equal(pending(), 0);
  assert.equal(screen.uiTickPendingTimer, null);
  advance(1_000);
  assert.equal(screen.ticks, 1);
});
