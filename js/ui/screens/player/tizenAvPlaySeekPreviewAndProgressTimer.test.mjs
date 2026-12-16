import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../../..");

function loadMethodsModule(relativePath, factoryName, internals = {}, extraGlobals = {}) {
  const source = fs.readFileSync(path.join(repoRoot, relativePath), "utf8");
  const transformed = source
    .replace(/^import\s+[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(new RegExp(`export\\s+function\\s+${factoryName}`), `function ${factoryName}`);
  const context = vm.createContext({
    console,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    Promise,
    JSON,
    setTimeout: (...args) => globalThis.setTimeout(...args),
    clearTimeout: (...args) => globalThis.clearTimeout(...args),
    setInterval: (...args) => globalThis.setInterval(...args),
    clearInterval: (...args) => globalThis.clearInterval(...args),
    performance: globalThis.performance,
    document: globalThis.document,
    window: globalThis.window,
    internals,
    ...extraGlobals
  });
  vm.runInContext(`${transformed}\nglobalThis.__factory = ${factoryName};`, context, {
    filename: relativePath
  });
  return context.__factory();
}

function withFakeClock(fn) {
  const origNow = Date.now;
  const origPerf = globalThis.performance;
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;

  let nowMs = 1_700_000_000_000;
  let nextId = 1;
  const timers = new Map();

  Date.now = () => nowMs;
  globalThis.performance = { now: () => nowMs };
  globalThis.setTimeout = (cb, delay = 0) => {
    const id = nextId++;
    timers.set(id, { id, cb, dueAt: nowMs + Math.max(0, Number(delay) || 0), interval: null });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    timers.delete(id);
  };
  globalThis.setInterval = (cb, delay = 0) => {
    const id = nextId++;
    const step = Math.max(1, Number(delay) || 1);
    timers.set(id, { id, cb, dueAt: nowMs + step, interval: step });
    return id;
  };
  globalThis.clearInterval = (id) => {
    timers.delete(id);
  };

  const advance = (ms) => {
    const target = nowMs + ms;
    while (true) {
      let next = null;
      for (const timer of timers.values()) {
        if (
          timer.dueAt <= target &&
          (!next || timer.dueAt < next.dueAt || (timer.dueAt === next.dueAt && timer.id < next.id))
        ) {
          next = timer;
        }
      }
      if (!next) {
        nowMs = target;
        break;
      }
      nowMs = next.dueAt;
      if (next.interval != null) {
        next.dueAt = nowMs + next.interval;
      } else {
        timers.delete(next.id);
      }
      next.cb();
    }
  };

  try {
    return fn({
      advance,
      now: () => nowMs,
      timerCount: () => timers.size
    });
  } finally {
    Date.now = origNow;
    globalThis.performance = origPerf;
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
  }
}

function makeNode() {
  const classes = new Set();
  const attrs = new Map();
  return {
    textContent: "",
    style: {},
    classList: {
      toggle(name, force) {
        if (force === undefined) {
          if (classes.has(name)) classes.delete(name);
          else classes.add(name);
        } else if (force) {
          classes.add(name);
        } else {
          classes.delete(name);
        }
      },
      contains(name) {
        return classes.has(name);
      }
    },
    setAttribute(k, v) {
      attrs.set(k, v);
    },
    getAttribute(k) {
      return attrs.get(k);
    }
  };
}

function createPlayerSeekHarness(controllerState = {}) {
  const controller = {
    video: {},
    isPlaying: true,
    avplaySeekInFlight: false,
    pause() {
      this.isPlaying = false;
    },
    resume() {
      this.isPlaying = true;
      return true;
    },
    ...controllerState
  };
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const formatTime = (s) => {
    const total = Math.max(0, Math.floor(Number(s) || 0));
    const m = Math.floor(total / 60);
    const sec = total % 60;
    return `${m}:${String(sec).padStart(2, "0")}`;
  };

  const methods32 = loadMethodsModule(
    "js/ui/screens/player/playerScreenMethods-32-update-ui-tick.js",
    "createPlayerScreenMethods32",
    {
      renderPlayerImageBadgeChip: () => "",
      getTrackLanguageLabel: () => "",
      PlayerController: controller,
      PlayerSettingsStore: { getSnapshot: () => ({}) },
      deltaMsForKeyRepeat: () => 10_000,
      calculateRemainingPlaybackMilliseconds: (pos, dur) => Math.max(0, (dur - pos) * 1000),
      t: (_k, params, fallback) =>
        Array.isArray(params) && params.length
          ? fallback.replace("%1$s", String(params[0]))
          : fallback,
      formatTime,
      formatClock: () => "21:00",
      formatEndsAt: (pos, dur) => formatTime(Math.max(0, dur - pos)),
      clamp
    },
    {
      syncPlayerPlaybackBadges: () => {},
      syncHtmlSubtitleClearance: () => {},
      buildPlayerSlowTickStateKey: () => "k",
      shouldRunPlayerSlowTick: () => false,
      MediaServerScrobbleService: { update() {} }
    }
  );

  const methods33 = loadMethodsModule(
    "js/ui/screens/player/playerScreenMethods-33-resolve-media-action.js",
    "createPlayerScreenMethods33",
    {
      PlayerController: controller,
      clamp,
      isSeriesItemType: () => false
    }
  );

  const methods71 = loadMethodsModule(
    "js/ui/screens/player/playerScreenMethods-71-on-key-down.js",
    "createPlayerScreenMethods71",
    {
      Router: { back() {} },
      isBackEvent: () => false,
      isSelectKeyCode: (code) => code === 13
    },
    {
      isStreamInfoKey: () => false,
      shouldExitPostPlayOnLongBack: () => false,
      document: { activeElement: null }
    }
  );

  const methods72 = loadMethodsModule(
    "js/ui/screens/player/playerScreenMethods-72-on-key-up.js",
    "createPlayerScreenMethods72",
    {
      PlayerController: controller,
      PlayerSettingsStore: { get: () => ({}) },
      hasReleaseToken: () => false,
      Environment: { isTizen: () => true, isWebOS: () => false },
      Router: {},
      DirectDebridResolver: {},
      TrackingScrobbleService: {},
      WebOsEngineFsResolver: {},
      TizenStreamingServerResolver: {},
      shouldEnterStillWatchingPrompt: () => false,
      isSelectKeyCode: (code) => code === 13,
      POST_PLAY_LONG_PRESS_DELAY_MS: 500,
      streamDirectPlaybackUrl: () => ""
    },
    { canResolveMediaServerStream: () => false }
  );

  const seeks = [];
  let liveSeconds = 420; // 07:00
  const durationSeconds = 3450; // 57:30

  const screen = Object.assign(
    Object.create({ ...methods32, ...methods33, ...methods71, ...methods72 }),
    {
      controlsVisible: false,
      controlFocusZone: "buttons",
      paused: false,
      seekPreviewSeconds: null,
      seekPreviewDirection: 0,
      seekRepeatCount: 0,
      seekCommitTimer: null,
      seekOverlayTimer: null,
      seekOverlayVisible: false,
      autoHideControlsAfterSeek: false,
      stickyProgressFocus: false,
      lastUiTickAt: 0,
      uiTickPendingTimer: null,
      lastUiTickState: {},
      liveWatchClock: { update: () => 0 },
      uiRefs: {
        root: makeNode(),
        progressFill: makeNode(),
        progressBuffered: makeNode(),
        progressShell: makeNode(),
        timeLabel: makeNode(),
        clock: makeNode(),
        endsAt: makeNode(),
        seekOverlay: makeNode(),
        seekDirection: makeNode(),
        seekPreview: makeNode(),
        seekFill: makeNode()
      },
      isExternalFrameMode: () => false,
      isStartupErrorVisible: () => false,
      isPostPlayVisible: () => false,
      isDialogOpen: () => false,
      isLivePlayback: () => false,
      isSeekBarAvailable: () => true,
      isBufferingForPauseOverlay: () => false,
      isSkipIntroButtonFocusable: () => false,
      isNextEpisodeCardFocusable: () => false,
      isNextEpisodeCardVisible: () => false,
      getPlaybackControlPaused: () => screen.paused,
      getPlaybackCurrentSeconds: () => liveSeconds,
      getPlaybackDisplayCurrentSeconds: () => liveSeconds,
      getPlaybackDurationSeconds: () => durationSeconds,
      getPlaybackDisplayDurationSeconds: () => durationSeconds,
      getPlaybackBufferedSeconds: () => null,
      getPlaybackSpeed: () => 1,
      seekPlaybackSeconds(seconds) {
        seeks.push(seconds);
        liveSeconds = seconds;
        return true;
      },
      setControlsVisible(visible, { focus = false } = {}) {
        this.controlsVisible = Boolean(visible);
        if (this.controlsVisible) {
          this.seekOverlayVisible = false;
          this.renderSeekOverlay();
          if (focus) {
            this.controlFocusZone = "buttons";
          }
        }
      },
      focusFirstControl() {
        this.controlFocusZone = "buttons";
      },
      focusProgressBar() {
        this.controlFocusZone = "progress";
      },
      focusSkipIntroButton: () => false,
      syncControlFocusDom() {},
      suppressControlsForHiddenSeek() {},
      scheduleProgressBarRefocus() {},
      resetControlsAutoHide() {},
      updateActiveSkipInterval() {},
      updateSkipIntroCountdown() {},
      syncSkipIntroButtonProgress() {},
      renderSkipIntroButton() {},
      syncPlayerOverlayLayoutState() {},
      renderBitmapSubtitleAtCurrentTime() {},
      syncPauseOverlayState() {},
      dismissPauseOverlay() {},
      schedulePauseOverlay() {},
      updateMediaSessionPlaybackState() {},
      renderControlButtons() {}
    }
  );

  return {
    screen,
    controller,
    seeks,
    setLiveSeconds: (s) => {
      liveSeconds = s;
    }
  };
}

function createKeyEvent(keyCode, { repeat = false } = {}) {
  return {
    keyCode,
    repeat,
    preventDefault() {},
    stopPropagation() {},
    stopImmediatePropagation() {}
  };
}

test("dropped Left/Right keyup expires stale commit-on-release seekPreviewSeconds on updateUiTick without freezing progress or seeking backward", () => {
  withFakeClock(({ advance }) => {
    const { screen, seeks, setLiveSeconds } = createPlayerSeekHarness();

    // User taps Right at 07:00 while controls are hidden, but TV remote drops keyup.
    screen.onKeyDown(createKeyEvent(39));
    assert.equal(screen.seekPreviewSeconds, 430);
    assert.equal(screen.uiRefs.timeLabel.textContent, "7:10 / 57:30");

    // While actively holding (repeats every 500ms), preview stays alive past 2000ms total hold.
    for (let i = 0; i < 5; i += 1) {
      advance(500);
      screen.onKeyDown(createKeyEvent(39, { repeat: true }));
      screen.updateUiTick();
    }
    assert.equal(screen.seekPreviewSeconds, 480, "active repeats must keep seek preview alive");

    // Remote drops keyup. Playback keeps advancing to 24:10 (1450s).
    setLiveSeconds(1450);
    advance(1999);
    screen.updateUiTick();
    assert.equal(
      screen.seekPreviewSeconds,
      480,
      "preview still within 2000ms grace before timeout"
    );

    advance(1);
    screen.updateUiTick();
    assert.equal(
      screen.seekPreviewSeconds,
      null,
      "dropped keyup must expire stale seekPreviewSeconds"
    );
    assert.equal(screen.seekOverlayVisible, false);
    assert.deepEqual(seeks, [], "expiring a dropped keyup must not jump playback backward");
    assert.equal(
      screen.uiRefs.timeLabel.textContent,
      "24:10 / 57:30",
      "progress label must resume live playback time"
    );
    assert.equal(
      screen.uiRefs.progressFill.style.width,
      "42.03%",
      "progress fill must reflect live playback time"
    );

    // Later Pause/Play must pause without seeking back to the expired preview position.
    screen.applyMediaAction("toggle");
    assert.equal(screen.paused, true);
    assert.deepEqual(seeks, [], "later Pause/Play must not seek backward after expired preview");
  });
});

test("leaving progress zone via Up/Down before keyup cancels uncommitted seekPreviewSeconds so progress bar never freezes and Pause/Play never seeks backward", () => {
  withFakeClock(({ advance }) => {
    // Subcase A: progress zone -> Right -> Down (moves focus to buttons before keyup).
    {
      const { screen, seeks, setLiveSeconds } = createPlayerSeekHarness();
      screen.controlsVisible = true;
      screen.controlFocusZone = "progress";

      screen.onKeyDown(createKeyEvent(39));
      assert.equal(screen.seekPreviewSeconds, 430);

      screen.onKeyDown(createKeyEvent(40));
      assert.equal(screen.controlFocusZone, "buttons");
      assert.equal(
        screen.seekPreviewSeconds,
        null,
        "Down from progress zone must clear uncommitted preview"
      );

      // Late keyup arrives while on buttons, playback advances to 20:38 (1238s).
      screen.onKeyUp(createKeyEvent(39));
      setLiveSeconds(1238);
      screen.updateUiTick();
      assert.equal(screen.uiRefs.timeLabel.textContent, "20:38 / 57:30");
      assert.deepEqual(seeks, []);

      screen.applyMediaAction("toggle");
      assert.equal(screen.paused, true);
      assert.deepEqual(seeks, [], "Pause/Play after leaving progress zone must not seek backward");
    }

    // Subcase B: progress zone -> Right -> Up (hides controls or focuses skipIntro).
    {
      const { screen, seeks, setLiveSeconds } = createPlayerSeekHarness();
      screen.controlsVisible = true;
      screen.controlFocusZone = "progress";

      screen.onKeyDown(createKeyEvent(39));
      assert.equal(screen.seekPreviewSeconds, 430);

      screen.onKeyDown(createKeyEvent(38));
      assert.equal(screen.controlsVisible, false);
      assert.equal(
        screen.seekPreviewSeconds,
        null,
        "Up from progress zone must clear uncommitted preview"
      );

      setLiveSeconds(1450);
      screen.updateUiTick();
      assert.equal(screen.uiRefs.timeLabel.textContent, "24:10 / 57:30");
      assert.deepEqual(seeks, []);
    }

    // Subcase C: hidden controls -> Right -> Up/Down (opens controls on buttons before keyup).
    for (const dirKey of [38, 40]) {
      const { screen, seeks, setLiveSeconds } = createPlayerSeekHarness();
      screen.controlsVisible = false;

      screen.onKeyDown(createKeyEvent(39));
      assert.equal(screen.seekPreviewSeconds, 430);

      screen.onKeyDown(createKeyEvent(dirKey));
      assert.equal(screen.controlsVisible, true);
      assert.equal(screen.controlFocusZone, "buttons");
      assert.equal(
        screen.seekPreviewSeconds,
        null,
        `key ${dirKey} opening controls must clear uncommitted preview`
      );

      screen.onKeyUp(createKeyEvent(39));
      setLiveSeconds(1450);
      screen.updateUiTick();
      assert.equal(screen.uiRefs.timeLabel.textContent, "24:10 / 57:30");
      assert.deepEqual(seeks, []);
    }

    // Subcase D: Pause/Play or OK pressed after dropped keyup before next updateUiTick() refuses to seek backward.
    {
      const { screen, seeks, setLiveSeconds } = createPlayerSeekHarness();
      screen.onKeyDown(createKeyEvent(39));
      assert.equal(screen.seekPreviewSeconds, 430);
      setLiveSeconds(1450);
      advance(2500); // No updateUiTick() called yet!
      screen.onKeyDown(createKeyEvent(13));
      assert.equal(screen.paused, true);
      assert.equal(screen.seekPreviewSeconds, null);
      assert.deepEqual(
        seeks,
        [],
        "stale preview must not commit on OK/Pause even before updateUiTick"
      );
    }
    {
      const { screen, seeks, setLiveSeconds } = createPlayerSeekHarness();
      screen.onKeyDown(createKeyEvent(39));
      assert.equal(screen.seekPreviewSeconds, 430);
      setLiveSeconds(1450);
      advance(2500); // No updateUiTick() called yet!
      screen.applyMediaAction("toggle");
      assert.equal(screen.paused, true);
      assert.equal(screen.seekPreviewSeconds, null);
      assert.deepEqual(
        seeks,
        [],
        "stale preview must clear on MediaPlayPause without seeking backward"
      );
    }
  });
});

test("normal commit-on-release seeks and in-flight AVPlay commit retries still commit cleanly", () => {
  withFakeClock(({ advance }) => {
    // Normal tap + release commits seek.
    {
      const { screen, seeks } = createPlayerSeekHarness();
      screen.onKeyDown(createKeyEvent(39));
      advance(120);
      screen.onKeyUp(createKeyEvent(39));
      assert.deepEqual(seeks, [430]);
      assert.equal(screen.seekPreviewSeconds, null);
      clearTimeout(screen.seekOverlayTimer);
    }

    // Fresh tap followed by immediate OK while controls hidden commits seek before toggling pause.
    {
      const { screen, seeks } = createPlayerSeekHarness();
      screen.paused = true;
      screen.onKeyDown(createKeyEvent(39));
      advance(150);
      screen.onKeyDown(createKeyEvent(13));
      assert.deepEqual(seeks, [430]);
      assert.equal(screen.paused, false);
      clearTimeout(screen.seekOverlayTimer);
    }

    // Committed release waiting for a slow avplaySeekInFlight (> 2000ms) must NOT be expired.
    {
      const { screen, controller, seeks } = createPlayerSeekHarness({ avplaySeekInFlight: true });
      screen.onKeyDown(createKeyEvent(39));
      advance(100);
      screen.onKeyUp(createKeyEvent(39));
      assert.deepEqual(seeks, [], "deferred while avplaySeekInFlight is true");

      advance(2500);
      screen.updateUiTick();
      assert.equal(
        screen.seekPreviewSeconds,
        430,
        "already-released seek waiting on avplaySeekInFlight must stay queued"
      );

      controller.avplaySeekInFlight = false;
      advance(100);
      assert.deepEqual(seeks, [430], "queued seek commits once avplaySeekInFlight settles");
      assert.equal(screen.seekPreviewSeconds, null);
      clearTimeout(screen.seekOverlayTimer);
    }
  });
});

test("Tizen AVPlay resumes periodic progressSaveTimer after waiting -> seeked / canplay / timeupdate without requiring a playing event", () => {
  withFakeClock(({ advance }) => {
    const WATCH_PROGRESS_SAVE_INTERVAL_MS = 60_000;
    const listeners = new Map();
    const fakeVideo = {
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      }
    };
    const emit = (type) => {
      for (const fn of [...(listeners.get(type) || [])]) {
        fn({ type, target: fakeVideo });
      }
    };

    const origDocument = globalThis.document;
    const origWindow = globalThis.window;
    globalThis.document = {
      getElementById: () => fakeVideo,
      addEventListener() {},
      visibilityState: "visible"
    };
    globalThis.window = { addEventListener() {} };

    try {
      const methods16 = loadMethodsModule(
        "js/core/player/playerControllerMethods-16-set-web-os-embedded-subtitle-track.js",
        "createPlayerControllerMethods16",
        {
          Platform: { isWebOS: () => false, isTizen: () => true, prepareVideoElement() {} },
          loadStreamingLibs: () => Promise.resolve(),
          WATCH_PROGRESS_SAVE_INTERVAL_MS
        }
      );

      let saveCalls = 0;
      let startCalls = 0;
      let usingAvPlay = true;
      const controller = Object.assign(Object.create(methods16), {
        video: null,
        lifecycleBound: false,
        playbackSessionActive: true,
        isPlaying: false,
        avplayReady: false,
        avplayEnded: false,
        avplaySeekInFlight: false,
        startupAudioGateActive: false,
        progressSaveTimer: null,
        isUsingAvPlay: () => usingAvPlay,
        isUsingNativePlayback: () => false,
        isLivePlaybackItemType: () => false,
        isLikelyDirectFileUrl: () => false,
        canUseAvPlay: () => true,
        syncNativeMediaId() {},
        refreshWebOsDeviceInfo() {},
        reapplyWebOsNativeTrackSelections() {},
        reapplyWebOsPlaybackRate: () => Promise.resolve(),
        clearHlsBufferStallWarning() {},
        resetNativeMediaState() {},
        syncPlaybackKeepAwake() {},
        createProgressContext: () => ({}),
        getDurationSeconds: () => 3450,
        getCurrentTimeSeconds: () => 1200,
        flushProgress() {},
        flushCurrentProgress() {},
        cancelProgressSyncAfterSeek() {},
        saveProgressIfNeeded() {
          saveCalls += 1;
          return true;
        }
      });

      const origStart = controller.startProgressSaving.bind(controller);
      controller.startProgressSaving = () => {
        startCalls += 1;
        return origStart();
      };

      controller.init();

      // 1. Startup onPrepared ("canplay") while not yet playing must NOT start timer early.
      controller.avplayReady = true;
      emit("canplay");
      assert.equal(
        controller.progressSaveTimer,
        null,
        "startup canplay before play() must not start timer"
      );

      // 2. Normal playback start ("playing") starts periodic timer.
      controller.isPlaying = true;
      emit("playing");
      assert.notEqual(controller.progressSaveTimer, null);
      assert.equal(startCalls, 1);

      // 3. Mid-playback AVPlay seek: waiting stops timer; seeked restarts it once; canplay/timeupdate do not reset countdown.
      controller.avplaySeekInFlight = true;
      controller.avplayReady = false;
      emit("waiting");
      assert.equal(controller.progressSaveTimer, null, "waiting must stop periodic progress timer");
      const savesAtWaiting = saveCalls;

      // While seek is still in flight, timeupdate must not restart timer.
      emit("timeupdate");
      assert.equal(controller.progressSaveTimer, null, "in-flight seek must not restart timer");

      // Seek settles: AVPlay emits "seeked" then "canplay" (no "playing").
      controller.avplaySeekInFlight = false;
      controller.avplayReady = true;
      emit("seeked");
      assert.notEqual(
        controller.progressSaveTimer,
        null,
        "seeked on playing AVPlay must resume progressSaveTimer"
      );
      assert.equal(startCalls, 2);

      // Follow-up canplay & timeupdate ticks must NOT restart/reset the 60s timer.
      advance(30_000);
      emit("canplay");
      emit("timeupdate");
      assert.equal(
        startCalls,
        2,
        "canplay/timeupdate must not reset an already-running progressSaveTimer"
      );
      advance(30_000);
      assert.equal(
        saveCalls,
        savesAtWaiting + 1,
        "periodic 60s checkpoint must fire on schedule after seek"
      );

      // 4. Mid-playback rebuffering: waiting stops timer; timeupdate while !avplayReady keeps it stopped; canplay resumes it.
      controller.avplayReady = false;
      emit("waiting");
      assert.equal(controller.progressSaveTimer, null);
      emit("timeupdate");
      assert.equal(
        controller.progressSaveTimer,
        null,
        "buffering timeupdate while !avplayReady must not restart timer"
      );

      controller.avplayReady = true;
      emit("canplay");
      assert.notEqual(
        controller.progressSaveTimer,
        null,
        "onbufferingcomplete canplay must resume progressSaveTimer"
      );
      assert.equal(startCalls, 3);
      const savesAfterBufferResume = saveCalls;
      advance(60_000);
      assert.equal(
        saveCalls,
        savesAfterBufferResume + 1,
        "periodic 60s checkpoint must fire after rebuffer"
      );

      // 5. Firmware omitting onbufferingcomplete: advancing oncurrentplaytime sets avplayReady=true and emits timeupdate.
      controller.avplayReady = false;
      emit("waiting");
      assert.equal(controller.progressSaveTimer, null);
      controller.avplayReady = true;
      emit("timeupdate");
      assert.notEqual(
        controller.progressSaveTimer,
        null,
        "advancing timeupdate with avplayReady=true must resume timer"
      );
      assert.equal(startCalls, 4);

      // 6. Paused AVPlay seek must NOT start progressSaveTimer.
      controller.isPlaying = false;
      controller.stopProgressSaving();
      emit("seeked");
      emit("canplay");
      emit("timeupdate");
      assert.equal(
        controller.progressSaveTimer,
        null,
        "paused AVPlay must never start progressSaveTimer"
      );

      // 7. Non-AVPlay engines keep existing playing-only resume semantics.
      usingAvPlay = false;
      controller.isPlaying = true;
      controller.avplayReady = true;
      emit("waiting");
      assert.equal(controller.progressSaveTimer, null);
      emit("seeked");
      emit("canplay");
      emit("timeupdate");
      assert.equal(
        controller.progressSaveTimer,
        null,
        "non-AVPlay engines must wait for native playing event"
      );

      controller.stopProgressSaving();
    } finally {
      globalThis.document = origDocument;
      globalThis.window = origWindow;
    }
  });
});
