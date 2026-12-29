import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

if (typeof globalThis.localStorage === "undefined") {
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key)
  };
}

const { Environment } = await import("../../../platform/environment.js");
const { PlayerController } = await import("../../../core/player/playerController.js");
const { createPlayerScreenMethods30 } =
  await import("./playerScreenMethods-30-schedule-buffering-spinner-refresh.js");

function loadMethodsFile(relativePath, exportName, internals = {}, extraBindings = {}) {
  const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
  const stripped = source
    .replace(/^import .*;\r?\n/gm, "")
    .replace(/export function /g, "function ");
  const extraKeys = Object.keys(extraBindings);
  const extraValues = Object.values(extraBindings);
  return new Function(
    "internals",
    ...extraKeys,
    `"use strict";\n${stripped}\nreturn ${exportName}();`
  )(internals, ...extraValues);
}

function withFakeTimers(fn) {
  let now = 1_000_000;
  let nextId = 1;
  let timers = [];
  const origDateNow = Date.now;
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;

  Date.now = () => now;
  globalThis.setTimeout = (callback, delay) => {
    const id = nextId++;
    timers.push({ id, at: now + Math.max(0, Number(delay || 0)), callback });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    timers = timers.filter((entry) => entry.id !== id);
  };

  const advance = (ms) => {
    const end = now + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at || a.id - b.id);
      const next = timers[0];
      if (!next || next.at > end) {
        break;
      }
      timers.shift();
      now = next.at;
      next.callback();
    }
    now = end;
  };

  try {
    return fn({
      advance,
      getNow: () => now,
      pendingTimers: () => timers.length
    });
  } finally {
    Date.now = origDateNow;
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  }
}

test("Tizen AVPlay post-seek fast poll clears seek spinner at ~150 ms without waiting for 1000 ms tick", () => {
  withFakeTimers(({ advance, getNow, pendingTimers }) => {
    const origIsTizen = Environment.isTizen;
    const origIsWebOS = Environment.isWebOS;
    const savedController = {
      isUsingAvPlay: PlayerController.isUsingAvPlay,
      getCurrentTimeSeconds: PlayerController.getCurrentTimeSeconds,
      getPlaybackReadyState: PlayerController.getPlaybackReadyState,
      isPlaybackEnded: PlayerController.isPlaybackEnded,
      getAvPlayState: PlayerController.getAvPlayState,
      avplaySeekInFlight: PlayerController.avplaySeekInFlight,
      avplaySeekSettledAt: PlayerController.avplaySeekSettledAt,
      video: PlayerController.video
    };

    try {
      let currentSeconds = 100;
      let uiTicks = 0;
      let visibilityUpdates = 0;
      Environment.isTizen = () => true;
      Environment.isWebOS = () => false;
      Object.assign(PlayerController, {
        isUsingAvPlay: () => true,
        getCurrentTimeSeconds: () => currentSeconds,
        getPlaybackReadyState: () => 4,
        isPlaybackEnded: () => false,
        getAvPlayState: () => "PLAYING",
        avplaySeekInFlight: false,
        avplaySeekSettledAt: 0,
        video: null
      });

      const screen = Object.assign(
        {
          seekLoading: true,
          seekLoadingBaselineSeconds: 100,
          seekLoadingTargetSeconds: 110,
          seekLoadingSettled: false,
          seekLoadingProgressSeconds: null,
          seekLoadingProgressAt: 0,
          seekLoadingStartedAt: getNow(),
          pendingPlaybackRestore: null,
          hasPresentedPlaybackFrame: true,
          loadingVisible: true,
          paused: false,
          isStartupLoadingVisible: () => false,
          getPlaybackControlPaused: () => false,
          updateLoadingVisibility: () => {
            visibilityUpdates += 1;
          },
          clearBufferingSpinnerTimer: () => {},
          requestUiTick: () => {
            uiTicks += 1;
          }
        },
        createPlayerScreenMethods30()
      );
      screen.startSeekLoadingWatchdog();

      // Native seek settles at +300 ms; first sample establishes baseline.
      advance(300);
      currentSeconds = 110;
      PlayerController.avplaySeekSettledAt = getNow();
      screen.seekLoadingSettled = true;
      assert.equal(screen.completeSeekLoadingIfReady(), false);
      assert.equal(screen.seekLoading, true);

      // Playback advances by 0.15 s within 150 ms; no 1000 ms tick arrives.
      advance(100);
      currentSeconds = 110.15;
      advance(50);

      assert.equal(screen.seekLoading, false, "fast poll must clear seekLoading at 150 ms");
      assert.equal(uiTicks, 1, "fast poll requests a UI tick after clearing spinner");
      assert.ok(visibilityUpdates >= 1);
      assert.equal(pendingTimers(), 0, "clearing seekLoading stops both poll and watchdog timers");
    } finally {
      Environment.isTizen = origIsTizen;
      Environment.isWebOS = origIsWebOS;
      Object.assign(PlayerController, savedController);
    }
  });
});

test("post-seek fast poll handles coarse ticks, backward keyframe snap, re-buffering pause, and 3 s cap", () => {
  withFakeTimers(({ advance, getNow, pendingTimers }) => {
    const origIsTizen = Environment.isTizen;
    const origIsWebOS = Environment.isWebOS;
    const savedController = {
      isUsingAvPlay: PlayerController.isUsingAvPlay,
      getCurrentTimeSeconds: PlayerController.getCurrentTimeSeconds,
      getPlaybackReadyState: PlayerController.getPlaybackReadyState,
      isPlaybackEnded: PlayerController.isPlaybackEnded,
      getAvPlayState: PlayerController.getAvPlayState,
      avplaySeekInFlight: PlayerController.avplaySeekInFlight,
      avplaySeekSettledAt: PlayerController.avplaySeekSettledAt,
      video: PlayerController.video
    };

    try {
      let currentSeconds = 110;
      let readyState = 4;
      let timeReads = 0;
      Environment.isTizen = () => true;
      Environment.isWebOS = () => false;
      Object.assign(PlayerController, {
        isUsingAvPlay: () => true,
        getCurrentTimeSeconds: () => {
          timeReads += 1;
          return currentSeconds;
        },
        getPlaybackReadyState: () => readyState,
        isPlaybackEnded: () => false,
        getAvPlayState: () => "PLAYING",
        avplaySeekInFlight: false,
        avplaySeekSettledAt: 0,
        video: null
      });

      const makeScreen = (target) => {
        const s = Object.assign(
          {
            seekLoading: true,
            seekLoadingBaselineSeconds: 100,
            seekLoadingTargetSeconds: target,
            seekLoadingSettled: true,
            seekLoadingProgressSeconds: null,
            seekLoadingProgressAt: 0,
            seekLoadingStartedAt: getNow(),
            pendingPlaybackRestore: null,
            hasPresentedPlaybackFrame: true,
            loadingVisible: true,
            paused: false,
            isStartupLoadingVisible: () => false,
            getPlaybackControlPaused: () => false,
            updateLoadingVisibility: () => {},
            clearBufferingSpinnerTimer: () => {}
          },
          createPlayerScreenMethods30()
        );
        PlayerController.avplaySeekSettledAt = getNow();
        return s;
      };

      // Case 1: Coarse clock stays flat for 1.8 s then steps by +2.0 s.
      {
        currentSeconds = 110;
        const screen = makeScreen(110);
        assert.equal(screen.completeSeekLoadingIfReady(), false);
        advance(1650);
        assert.equal(screen.seekLoading, true);
        currentSeconds = 112;
        advance(150);
        assert.equal(
          screen.seekLoading,
          false,
          "preserving baseline timestamp accepts coarse +2 s jump over 1.8 s"
        );
      }

      // Case 2: Backward keyframe snap re-baselines instead of waiting to climb past target.
      {
        currentSeconds = 110;
        const screen = makeScreen(110);
        screen.completeSeekLoadingIfReady();
        currentSeconds = 108.4;
        advance(150);
        assert.equal(screen.seekLoading, true);
        assert.equal(screen.seekLoadingProgressSeconds, 108.4);
        currentSeconds = 108.55;
        advance(150);
        assert.equal(
          screen.seekLoading,
          false,
          "forward motion after keyframe snap clears spinner immediately"
        );
      }

      // Case 3: Buffering clears the pre-buffering baseline, and a single keyframe
      // step, during buffering or as it ends, must not clear the spinner.
      {
        currentSeconds = 200;
        readyState = 4;
        const screen = makeScreen(200);
        screen.completeSeekLoadingIfReady();
        readyState = 1; // onbufferingstart
        currentSeconds = 200.4;
        advance(150);
        assert.equal(screen.seekLoading, true, "drift before buffering is not playback");
        currentSeconds = 200.8; // keyframe snap during buffering
        advance(4000);
        assert.equal(screen.seekLoading, true, "one step while buffering is not playback");
        currentSeconds = 201.2;
        readyState = 4; // onbufferingcomplete -> onPlayable -> completeSeekLoadingIfReady
        screen.completeSeekLoadingIfReady();
        assert.equal(
          screen.seekLoading,
          true,
          "onbufferingcomplete must re-baseline instead of clearing on pre-buffering drift"
        );
        currentSeconds = 201.35;
        advance(150);
        assert.equal(
          screen.seekLoading,
          false,
          "fresh fast-poll window clears spinner after post-buffering movement"
        );
      }

      // Case 3b (#2462): the picture moves again long before onbufferingcomplete.
      {
        currentSeconds = 250;
        readyState = 4;
        const screen = makeScreen(250);
        screen.completeSeekLoadingIfReady();
        readyState = 1;
        advance(4000);
        assert.equal(screen.seekLoading, true, "still buffering");
        for (let i = 0; i < 2; i += 1) {
          currentSeconds += 0.15;
          advance(150);
        }
        assert.equal(
          screen.seekLoading,
          false,
          "a running clock clears the spinner without onbufferingcomplete"
        );

        // The next seek counts from zero again.
        Object.assign(screen, {
          seekLoading: true,
          seekLoadingSettled: true,
          seekLoadingProgressSeconds: null
        });
        screen.completeSeekLoadingIfReady();
        currentSeconds += 0.8;
        advance(300);
        assert.equal(screen.seekLoading, true, "a keyframe step after a new seek is not playback");
        screen.stopSeekLoadingWatchdog();
        assert.equal(pendingTimers(), 0);
      }

      // Case 3c: a paused seek keeps waiting for the frame and does not poll.
      {
        currentSeconds = 280;
        readyState = 1;
        const screen = makeScreen(280);
        screen.getPlaybackControlPaused = () => true;
        assert.equal(screen.completeSeekLoadingIfReady(), false);
        assert.equal(pendingTimers(), 0);
      }

      // Case 4: Genuine stall stops fast polling after the 3 s window and refreshes baseline timestamp
      // so a late +30 s seek jump after a 10 s freeze is still rejected as implausible.
      {
        currentSeconds = 300;
        readyState = 4;
        const screen = makeScreen(300);
        screen.completeSeekLoadingIfReady();
        advance(3200);
        const readsAfterCap = timeReads;
        advance(3000);
        assert.equal(timeReads, readsAfterCap, "fast poll stops after 3000 ms window");
        assert.equal(pendingTimers(), 0);
        for (let i = 0; i < 10; i += 1) {
          advance(1000);
          screen.completeSeekLoadingIfReady();
        }
        currentSeconds = 330; // +30 s jump in 1 s after freeze
        advance(1000);
        screen.completeSeekLoadingIfReady();
        assert.equal(
          screen.seekLoading,
          true,
          "+30 s jump after a long freeze must not clear spinner"
        );
        screen.stopSeekLoadingWatchdog();
      }

      // Case 5: stopSeekLoadingWatchdog (called by cleanup) cancels pending fast poll.
      {
        currentSeconds = 400;
        readyState = 4;
        const screen = makeScreen(400);
        screen.completeSeekLoadingIfReady();
        assert.equal(pendingTimers(), 1);
        screen.stopSeekLoadingWatchdog();
        assert.equal(pendingTimers(), 0);
      }

      // Case 6: Synchronous seek settle keeps its fast poll when startSeekLoadingWatchdog runs immediately after;
      // synchronous paused seek leaves zero watchdog/poll timers.
      {
        currentSeconds = 500;
        readyState = 4;
        const screen = makeScreen(500);
        screen.completeSeekLoadingIfReady(); // synchronous onSeeked armed fast poll
        screen.startSeekLoadingWatchdog(); // called by seekPlaybackSeconds right after seekToSeconds() returns
        currentSeconds = 500.15;
        advance(150);
        assert.equal(
          screen.seekLoading,
          false,
          "startSeekLoadingWatchdog must not cancel a fast poll armed by a synchronous seek settle"
        );
        assert.equal(pendingTimers(), 0);

        const pausedScreen = makeScreen(520);
        pausedScreen.getPlaybackControlPaused = () => true;
        pausedScreen.completeSeekLoadingIfReady();
        assert.equal(pausedScreen.seekLoading, false);
        pausedScreen.startSeekLoadingWatchdog();
        assert.equal(
          pendingTimers(),
          0,
          "settled paused seek must not arm an orphan watchdog timer"
        );
      }

      // Case 7: A second seek after a stalled seek gets a fresh 3 s fast-poll window.
      {
        currentSeconds = 600;
        readyState = 4;
        const screen = makeScreen(600);
        screen.completeSeekLoadingIfReady();
        advance(3500); // Seek #1 exhausts its 3 s fast-poll window
        assert.equal(pendingTimers(), 0);
        // Seek #2 settles via onSeeked (resets seekLoadingProgressSeconds = null)
        screen.seekLoadingSettled = true;
        screen.seekLoadingProgressSeconds = null;
        currentSeconds = 700;
        screen.completeSeekLoadingIfReady();
        currentSeconds = 700.15;
        advance(150);
        assert.equal(
          screen.seekLoading,
          false,
          "second seek must receive a fresh 3 s fast-poll window"
        );
      }
    } finally {
      Environment.isTizen = origIsTizen;
      Environment.isWebOS = origIsWebOS;
      Object.assign(PlayerController, savedController);
    }
  });
});

test("beginSeekPreview / scheduleSeekPreviewCommit coalesces taps and commits faster on single vs held repeat", () => {
  withFakeTimers(({ advance, pendingTimers }) => {
    const methods32 = loadMethodsFile(
      "./playerScreenMethods-32-update-ui-tick.js",
      "createPlayerScreenMethods32",
      {
        renderPlayerImageBadgeChip: () => "",
        getTrackLanguageLabel: () => "",
        PlayerController: { video: {}, avplaySeekInFlight: false },
        PlayerSettingsStore: { get: () => ({}) },
        deltaMsForKeyRepeat: () => 10000,
        calculateRemainingPlaybackMilliseconds: () => 0,
        t: (_k, _p, f) => f,
        formatTime: (s) => `${Math.floor(s)}`,
        formatClock: () => "",
        formatEndsAt: () => "",
        clamp: (v, min, max) => Math.min(max, Math.max(min, v))
      },
      {
        syncPlayerPlaybackBadges: () => {},
        syncHtmlSubtitleClearance: () => {},
        MediaServerScrobbleService: { update() {} }
      }
    );

    const makeNode = () => ({
      textContent: "",
      style: {},
      classList: { toggle() {} },
      setAttribute() {}
    });
    const createScreen = () => {
      const seeks = [];
      const screen = Object.assign(Object.create(methods32), {
        controlsVisible: false,
        controlFocusZone: "progress",
        seekPreviewSeconds: null,
        seekPreviewDirection: 0,
        seekRepeatCount: 0,
        seekCommitTimer: null,
        seekOverlayTimer: null,
        uiRefs: {
          root: makeNode(),
          progressFill: makeNode(),
          timeLabel: makeNode(),
          progressShell: makeNode(),
          seekOverlay: makeNode(),
          seekDirection: makeNode(),
          seekPreview: makeNode(),
          seekFill: makeNode()
        },
        isSeekBarAvailable: () => true,
        isLivePlayback: () => false,
        getPlaybackCurrentSeconds: () => 600,
        getPlaybackDisplayCurrentSeconds: () => 600,
        getPlaybackDurationSeconds: () => 3600,
        getPlaybackDisplayDurationSeconds: () => 3600,
        seekPlaybackSeconds: (sec) => seeks.push(sec),
        suppressControlsForHiddenSeek() {},
        focusProgressBar() {},
        scheduleProgressBarRefocus() {},
        resetControlsAutoHide() {}
      });
      return { screen, seeks };
    };

    // Single non-repeat FF press: clears 600 ms TV/CEC repeat delay, commits at 650 ms.
    {
      const { screen, seeks } = createScreen();
      screen.beginSeekPreview(1, false, false);
      advance(600);
      assert.deepEqual(seeks, [], "must not commit before 600 ms TV/CEC key-repeat delay");
      advance(50);
      assert.deepEqual(seeks, [610], "single preview press commits at 650 ms");
      clearTimeout(screen.seekOverlayTimer);
    }

    // Two rapid taps 300 ms apart coalesce into a single seek to +20 s.
    {
      const { screen, seeks } = createScreen();
      screen.beginSeekPreview(1, false, false);
      advance(300);
      screen.beginSeekPreview(1, false, false);
      advance(649);
      assert.deepEqual(seeks, []);
      advance(1);
      assert.deepEqual(seeks, [620], "rapid taps coalesce into one seek");
      clearTimeout(screen.seekOverlayTimer);
    }

    // Held repeat (even after a 600 ms CEC initial repeat delay) commits 250 ms after the last repeat event.
    {
      const { screen, seeks } = createScreen();
      screen.beginSeekPreview(1, false, false);
      advance(600);
      screen.beginSeekPreview(1, true, false);
      advance(100);
      screen.beginSeekPreview(1, true, false);
      advance(249);
      assert.deepEqual(seeks, []);
      advance(1);
      assert.deepEqual(seeks, [630], "held repeat commits 250 ms after release");
      clearTimeout(screen.seekOverlayTimer);
    }

    // commitOnRelease=true does not schedule debounce timer; cancelSeekPreview clears pending timer.
    {
      const { screen, seeks } = createScreen();
      screen.beginSeekPreview(1, false, true);
      assert.equal(screen.seekCommitTimer, null);
      assert.equal(pendingTimers(), 0);
      screen.cancelSeekPreview();

      screen.beginSeekPreview(1, false, false);
      screen.cancelSeekPreview();
      advance(1000);
      assert.deepEqual(seeks, []);
    }

    // Invalid/negative/coercible-to-zero delayMs values fall back safely to 650 ms instead of firing at 0 ms.
    for (const invalidDelay of [Number.NaN, Number.POSITIVE_INFINITY, -100, null, "", false]) {
      const { screen, seeks } = createScreen();
      screen.seekPreviewSeconds = 640;
      screen.scheduleSeekPreviewCommit(invalidDelay);
      advance(600);
      assert.deepEqual(
        seeks,
        [],
        `invalid delay ${String(invalidDelay)} must fall back to 650 ms, not fire early`
      );
      advance(50);
      assert.deepEqual(seeks, [640]);
      clearTimeout(screen.seekOverlayTimer);
    }

    // Explicit 0 ms delay still commits immediately.
    {
      const { screen, seeks } = createScreen();
      screen.seekPreviewSeconds = 650;
      screen.scheduleSeekPreviewCommit(0);
      advance(0);
      assert.deepEqual(seeks, [650]);
      clearTimeout(screen.seekOverlayTimer);
    }
  });
});
