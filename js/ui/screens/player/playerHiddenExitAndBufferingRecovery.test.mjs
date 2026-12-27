import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const stripModule = (source) =>
  source
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^import\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");

const [
  appSource,
  router01Source,
  router02Source,
  router03Source,
  player21Source,
  player32Source,
  player36Source,
  player38Source,
  player70Source,
  player73Source,
  lifecycleSource,
  controller19Source
] = await Promise.all([
  readFile(new URL("../../../app.js", import.meta.url), "utf8"),
  readFile(
    new URL("../../navigation/routerMethods-01-get-route-state-key.js", import.meta.url),
    "utf8"
  ),
  readFile(
    new URL(
      "../../navigation/routerMethods-02-complete-route-return-back-guard.js",
      import.meta.url
    ),
    "utf8"
  ),
  readFile(new URL("../../navigation/routerMethods-03-back.js", import.meta.url), "utf8"),
  readFile(
    new URL("./playerScreenMethods-21-resolve-next-episode-info.js", import.meta.url),
    "utf8"
  ),
  readFile(new URL("./playerScreenMethods-32-update-ui-tick.js", import.meta.url), "utf8"),
  readFile(
    new URL("./playerScreenMethods-36-reset-playback-engine-validation.js", import.meta.url),
    "utf8"
  ),
  readFile(
    new URL("./playerScreenMethods-38-schedule-playback-stall-guard.js", import.meta.url),
    "utf8"
  ),
  readFile(new URL("./playerScreenMethods-70-on-pointer-activate.js", import.meta.url), "utf8"),
  readFile(new URL("./playerScreenMethods-73-cleanup.js", import.meta.url), "utf8"),
  readFile(new URL("./playerVideoLifecycleHandlers.js", import.meta.url), "utf8"),
  readFile(
    new URL("../../../core/player/playerControllerMethods-19-pause.js", import.meta.url),
    "utf8"
  )
]);

function loadFactory(source, factoryName, internals, globals = {}) {
  const sandbox = {
    internals,
    requestAppExit: () => {},
    startSidebarExitTransition: () => {},
    console,
    Date,
    Number,
    String,
    Boolean,
    Object,
    Array,
    Math,
    Set,
    Map,
    Promise,
    setTimeout,
    clearTimeout,
    ...globals
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(`${stripModule(source)}\nglobalThis.__factory = ${factoryName};`, sandbox);
  return sandbox.__factory;
}

function createFakeTimers() {
  let nextId = 1;
  const timers = new Map();
  return {
    timers,
    setTimeout(fn, delay) {
      const id = nextId++;
      const entry = { fn, delay, unrefCalled: false };
      timers.set(id, entry);
      return {
        id,
        unref() {
          entry.unrefCalled = true;
        }
      };
    },
    clearTimeout(handle) {
      const id = handle && typeof handle === "object" ? handle.id : handle;
      timers.delete(id);
    },
    runAll() {
      const entries = Array.from(timers.entries());
      timers.clear();
      for (const [, entry] of entries) {
        entry.fn();
      }
    }
  };
}

test("1. PlayerScreen.navigateBackToStreamScreen recovers back latch via state check, cleanup, teardown isolation, and failure paths", async () => {
  let popResult = true;
  let popShouldThrow = false;
  let navigateReject = false;
  let navigateCalls = 0;
  let popCalls = 0;

  const routerStub = {
    pendingHistoryReturn: null,
    pendingPostPlayNavigation: null,
    popToExistingRoute: () => {
      popCalls += 1;
      if (popShouldThrow) throw new Error("pop failed");
      if (popResult) {
        routerStub.pendingHistoryReturn = { route: "stream", sourceRoute: "player" };
      }
      return popResult;
    },
    navigate: async () => {
      navigateCalls += 1;
      if (navigateReject) {
        throw new Error("navigate rejected");
      }
    }
  };

  const internals = {
    PlayerController: {
      stop() {},
      video: null
    },
    Router: routerStub,
    TrackingScrobbleService: { isEnabled: () => false, stop() {}, cancel() {} },
    streamRepository: { setLocalPluginSearchPaused() {} },
    ENGINEFS_NAVIGATION_CLEANUP_GRACE_MS: 5000,
    normalizeItemType: (t) => String(t || "movie"),
    isSeriesItemType: () => false
  };

  const methods21 = loadFactory(player21Source, "createPlayerScreenMethods21", internals)();
  const methods73 = loadFactory(player73Source, "createPlayerScreenMethods73", internals)();

  const makeScreen = (overrides = {}) => ({
    ...methods21,
    ...methods73,
    params: { itemId: "tt100", itemType: "movie", returnToStreamOnBack: true },
    playerBackNavigationInProgress: false,
    playerFallbackNavigationInFlight: false,
    playerHiddenExitPending: false,
    hasPresentedPlaybackFrame: true,
    postPlayNaturalCompletionPrepared: false,
    closeStreamInfo() {},
    leavePartyPlayback() {},
    closePartyModalDialog() {},
    unbindParty() {},
    cancelSourceLoad() {},
    resetNextEpisodeLaunchPresentation() {},
    resetStillWatchingPromptState() {},
    clearPostPlayFocusTimer() {},
    clearPostPlayLongPressTimer() {},
    clearEpisodePanelLongPressTimer() {},
    closeEpisodeOptionsDialog() {},
    closeChaptersPanel() {},
    clearPostPlaySynopsisScrollAnimation() {},
    cancelPostPlayPlayerSurfaceAnimation() {},
    stopPostPlayTrailer() {},
    clearPostPlaySummaryTransition() {},
    unbindVideoEvents() {},
    unbindPlayerExitCleanup() {},
    releaseCurrentEngineFsStreamBestEffort() {},
    cancelSeekPreview() {},
    dismissPauseOverlay() {},
    clearSubtitleDelayOverlayTimer() {},
    resetSubtitleAutoSyncState() {},
    resetAutomaticSubtitleSyncState() {},
    clearStartupAudioPreferenceRetry() {},
    clearWebOsEmbeddedTextSubtitleOverlay() {},
    clearHtmlSubtitleOverlay() {},
    destroyAssSubtitleRenderer() {},
    clearBitmapSubtitleOverlay() {},
    cancelScheduledSourcesPanelRender() {},
    clearTrackDiscoveryTimer() {},
    stopLoadingLogoFillAnimation() {},
    resetPlaybackEngineValidation() {},
    clearPlaybackStallGuard() {},
    clearBufferingSpinnerTimer() {},
    stopSeekLoadingWatchdog() {},
    clearSubtitleCueStyleBindings() {},
    clearEmbeddedSubtitleCueRefreshTimers() {},
    clearMountedExternalSubtitleTracks() {},
    clearControlsAutoHide() {},
    stopSkipIntroCountdownAnimation() {},
    stopSkipIntervalCheckTimer() {},
    stopParentalGuideLineAnimation() {},
    clearMediaSessionHandlers() {},
    releaseStartupAudioGate() {},
    buildReturnStreamRouteParamsFromPlayer: () => ({ itemId: "tt100", itemType: "movie" }),
    shouldReturnToStreamOnBack: () => true,
    buildScrobbleContext: () => ({}),
    ...overrides
  });

  // a) Duplicate Back while Router.pendingHistoryReturn is active returns "history" without double-popping.
  const screen = makeScreen();
  assert.equal(screen.navigateBackToStreamScreen(), "history");
  assert.equal(screen.playerBackNavigationInProgress, true);
  assert.equal(popCalls, 1);
  assert.equal(screen.navigateBackToStreamScreen(), "history");
  assert.equal(popCalls, 1, "active pendingHistoryReturn must absorb duplicate Back");

  // b) If pendingHistoryReturn clears while still on player (and no fallback in flight), next Back self-heals.
  routerStub.pendingHistoryReturn = null;
  assert.equal(screen.navigateBackToStreamScreen(), "history");
  assert.equal(popCalls, 2, "stale latch without active router pending state must self-heal");

  // c) cleanup() resets playerBackNavigationInProgress, playerFallbackNavigationInFlight, and playerHiddenExitPending.
  screen.playerHiddenExitPending = true;
  screen.playerFallbackNavigationInFlight = true;
  screen.cleanup();
  assert.equal(screen.playerBackNavigationInProgress, false);
  assert.equal(screen.playerFallbackNavigationInFlight, false);
  assert.equal(screen.playerHiddenExitPending, false);
  routerStub.pendingHistoryReturn = null;

  // d) Teardown errors in releaseCurrentEngineFsStreamBestEffort/stopTrackingBeforeTeardown must not abort exit.
  const screenTeardownThrow = makeScreen({
    releaseCurrentEngineFsStreamBestEffort() {
      throw new Error("enginefs release failed");
    },
    stopTrackingBeforeTeardown() {
      throw new Error("scrobble failed");
    }
  });
  assert.equal(screenTeardownThrow.navigateBackToStreamScreen(), "history");
  screenTeardownThrow.clearPlayerBackNavigationGuard();
  routerStub.pendingHistoryReturn = null;

  // e) Synchronous throw inside popToExistingRoute clears guard and returns false.
  const prevWarn = console.warn;
  console.warn = () => {};
  try {
    popShouldThrow = true;
    assert.equal(screen.navigateBackToStreamScreen(), false);
    assert.equal(screen.playerBackNavigationInProgress, false);
    assert.equal(screen.playerFallbackNavigationInFlight, false);

    // f) Rejected Router.navigate() clears both back guard flags.
    popShouldThrow = false;
    popResult = false;
    navigateReject = true;
    assert.equal(screen.navigateBackToStreamScreen(), true);
    assert.equal(screen.playerFallbackNavigationInFlight, true);
    assert.equal(navigateCalls, 1);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(
      screen.playerBackNavigationInProgress,
      false,
      "rejected Router.navigate must clear back guard"
    );
    assert.equal(screen.playerFallbackNavigationInFlight, false);
  } finally {
    console.warn = prevWarn;
  }
});

test("2. PlayerScreen.consumeBackRequest preserves 'history' return on startup error", () => {
  let routerBackCalls = 0;
  const internals = {
    PlayerController: { stop() {}, video: null },
    Router: {
      popToExistingRoute: () => true,
      back: () => {
        routerBackCalls += 1;
      }
    },
    ENGINEFS_NAVIGATION_CLEANUP_GRACE_MS: 5000,
    normalizeItemType: (t) => String(t || "movie"),
    isSeriesItemType: () => false
  };

  const methods21 = loadFactory(player21Source, "createPlayerScreenMethods21", internals)();
  const methods70 = loadFactory(player70Source, "createPlayerScreenMethods70", internals)();

  const screen = {
    ...methods21,
    ...methods70,
    params: { itemId: "tt200", itemType: "movie", returnToStreamOnBack: true },
    playerBackNavigationInProgress: false,
    streamInfoVisible: false,
    chaptersPanelVisible: false,
    isStartupErrorVisible: () => true,
    releaseCurrentEngineFsStreamBestEffort() {},
    stopTrackingBeforeTeardown() {},
    buildReturnStreamRouteParamsFromPlayer: () => ({ itemId: "tt200", itemType: "movie" }),
    shouldReturnToStreamOnBack: () => true
  };

  assert.equal(
    screen.consumeBackRequest(),
    "history",
    "consumeBackRequest() must return 'history' rather than true so FocusEngine does not suppress popstate"
  );
  assert.equal(
    screen.consumeBackRequest(),
    "history",
    "duplicate Back while history pop is pending must still return 'history'"
  );
  assert.equal(routerBackCalls, 0);
  screen.clearPlayerBackNavigationGuard?.();
});

test("3. Router.resumePendingHistoryReturn completes in place on route drift, stack mismatch, or history.go throw", async () => {
  async function createRouter({ goThrows = false } = {}) {
    const entries = [];
    const listeners = [];
    let index = -1;
    let dropTraversal = true;
    const history = {
      listeners,
      get state() {
        return index >= 0 ? entries[index] : null;
      },
      setTestIndex(next) {
        index = next;
      },
      replaceState(state) {
        if (index < 0) {
          entries.push(state);
          index = 0;
        } else {
          entries[index] = state;
        }
      },
      pushState(state) {
        entries.splice(index + 1);
        entries.push(state);
        index = entries.length - 1;
      },
      go(delta) {
        if (goThrows) {
          throw new Error("history.go failed on wake");
        }
        if (dropTraversal) {
          return undefined;
        }
        index += delta;
        return Promise.all(
          listeners.slice().map((listener) => listener({ state: entries[index] }))
        );
      },
      back() {
        return history.go(-1);
      }
    };
    const window = {
      history,
      addEventListener: (name, listener) => {
        if (name === "popstate") history.listeners.push(listener);
      }
    };
    const internals = {
      Platform: { isWebOS: () => false, isTizen: () => true, exitApp: () => {} },
      TizenCapabilities: { canUsePlugins: () => true },
      LocalStore: { get: (_k, fallback) => fallback, set: () => {}, remove: () => {} },
      RouteStateStore: { clear: () => {}, get: () => null },
      ROUTER_PERF_DEBUG: false,
      routerPerfNow: () => 0,
      logRouterPerf: () => {},
      NON_BACKSTACK_ROUTES: new Set(),
      openPendingLaunchDeepLink: async () => {},
      WEBOS_RESUME_ROUTE_KEY: "k",
      WEBOS_RESUME_ROUTE_TTL_MS: 1,
      TIZEN_ROUTE_RETURN_BACK_GUARD_MS: 700,
      WEBOS_NON_RESTORABLE_ROUTES: new Set(),
      getStackEntryRoute: (entry) =>
        typeof entry === "string" ? entry : String(entry?.route || ""),
      getStackEntryParams: (entry) => (typeof entry === "string" ? {} : entry?.params || {}),
      resolvePendingHistoryReturnParams: (pending, _state, entry) =>
        entry?.params || pending.params || {}
    };
    const makeScreen = () => ({
      mount: async () => {},
      cleanup: () => {},
      consumeBackRequest: () => false
    });
    const router = {
      current: null,
      currentParams: {},
      stack: [],
      historyInitialized: false,
      suppressPopstateUntil: 0,
      skipConsumeNextPopstate: false,
      ignoreNextPopstate: false,
      routeReturnBackGuardNavigationId: 0,
      pendingHistoryReturn: null,
      pendingPostPlayNavigation: null,
      routes: {
        home: makeScreen(),
        detail: makeScreen(),
        stream: makeScreen(),
        player: makeScreen()
      },
      captureCurrentRouteState() {},
      resolveNavigationContext: (_r, _p, options) => ({ ...options }),
      suppressNextPopstate() {},
      ...loadFactory(router01Source, "createRouterMethods01", internals, { window })(),
      ...loadFactory(router02Source, "createRouterMethods02", internals, { window })(),
      ...loadFactory(router03Source, "createRouterMethods03", internals, { window })()
    };
    router.getCurrentScreen = () => router.routes[router.current] || null;
    router.init();
    await router.navigate("home", {});
    await router.navigate("detail", { itemId: "tt300", itemType: "movie" });
    await router.navigate("stream", { itemId: "tt300", itemType: "movie" });
    await router.navigate("player", { itemId: "tt300", itemType: "movie" });
    return {
      router,
      history,
      setGoThrows: (v) => {
        goThrows = v;
      }
    };
  }

  // Case A: browser history drifted to "home" while pending target was "stream".
  {
    const { router, history } = await createRouter();
    assert.equal(router.popToExistingRoute("stream", { itemId: "tt300", itemType: "movie" }), true);
    history.setTestIndex(0); // history.state.route === "home"
    const resumed = await router.resumePendingHistoryReturn();
    assert.equal(resumed, true);
    assert.equal(router.current, "stream", "route drift must still complete return to stream");
    assert.equal(router.pendingHistoryReturn, null);
    assert.equal(router.skipConsumeNextPopstate, false);
    assert.equal(history.state.route, "stream");
  }

  // Case B: stack mutated before resume.
  {
    const { router, history } = await createRouter();
    assert.equal(router.popToExistingRoute("stream", { itemId: "tt300", itemType: "movie" }), true);
    router.stack.pop();
    const resumed = await router.resumePendingHistoryReturn();
    assert.equal(resumed, true);
    assert.equal(router.current, "stream", "stack mismatch must still complete return to stream");
    assert.equal(router.pendingHistoryReturn, null);
    assert.equal(history.state.route, "stream");
  }

  // Case C: history.go throws on wake.
  {
    const { router, history, setGoThrows } = await createRouter();
    assert.equal(router.popToExistingRoute("stream", { itemId: "tt300", itemType: "movie" }), true);
    setGoThrows(true);
    const resumed = await router.resumePendingHistoryReturn();
    assert.equal(resumed, true);
    assert.equal(
      router.current,
      "stream",
      "history.go throw on wake must complete return in place"
    );
    assert.equal(router.pendingHistoryReturn, null);
    assert.equal(history.state.route, "stream");
  }
});

test("4. setupTizenPlaybackLifecycle marks hidden exit pending and retries/clears guard on visible", async () => {
  const docListeners = new Map();
  let currentRoute = "player";
  let resumeResult = false;
  const calls = [];
  const screen = {
    playerHiddenExitPending: false,
    cancelSourceLoad() {
      calls.push("cancelSourceLoad");
    },
    clearPlayerBackNavigationGuard() {
      calls.push("clearPlayerBackNavigationGuard");
    },
    navigateBackToStreamScreen() {
      calls.push("navigateBackToStreamScreen");
      return "history";
    }
  };
  const doc = {
    visibilityState: "visible",
    addEventListener(name, fn) {
      if (!docListeners.has(name)) docListeners.set(name, []);
      docListeners.get(name).push(fn);
    }
  };
  const context = vm.createContext({
    Platform: { isTizen: () => true },
    Router: {
      getCurrent: () => currentRoute,
      getCurrentScreen: () => screen,
      resumePendingHistoryReturn: async () => {
        calls.push("resumePendingHistoryReturn");
        return resumeResult;
      }
    },
    document: doc,
    Promise,
    console
  });
  const start = appSource.indexOf("function setupTizenPlaybackLifecycle()");
  const end = appSource.indexOf("function setupPluginRuntimeLifecycle()");
  assert.ok(start >= 0 && end > start);
  vm.runInContext(`${appSource.slice(start, end)}\nsetupTizenPlaybackLifecycle();`, context);

  const dispatchVisibility = async (state) => {
    doc.visibilityState = state;
    for (const fn of docListeners.get("visibilitychange") || []) {
      fn();
    }
    await new Promise((resolve) => setImmediate(resolve));
  };

  // Hidden while on player -> marks playerHiddenExitPending and triggers exit.
  await dispatchVisibility("hidden");
  assert.equal(screen.playerHiddenExitPending, true);
  assert.deepEqual(calls, ["cancelSourceLoad", "navigateBackToStreamScreen"]);

  // Visible when resumePendingHistoryReturn returns false & still on player -> clears flag + guard and retries exit.
  calls.length = 0;
  resumeResult = false;
  await dispatchVisibility("visible");
  assert.equal(screen.playerHiddenExitPending, false);
  assert.deepEqual(calls, [
    "resumePendingHistoryReturn",
    "clearPlayerBackNavigationGuard",
    "navigateBackToStreamScreen"
  ]);

  // Visible when playerHiddenExitPending is false -> only clears back guard, does NOT exit player.
  calls.length = 0;
  screen.playerHiddenExitPending = false;
  await dispatchVisibility("visible");
  assert.deepEqual(calls, ["resumePendingHistoryReturn", "clearPlayerBackNavigationGuard"]);
});

test("5. PlayerScreen.schedulePlaybackStallGuard bounds post-first-frame bufferingActive spinner and respects paused state", async () => {
  const fakeTimers = createFakeTimers();
  let readyState = 1;
  let openSourcesCalls = 0;
  let clearBufferingTimerCalls = 0;
  let updateLoadingCalls = 0;
  let recoverCalls = 0;
  let validated = true;

  const internals = {
    PlayerController: {
      playbackEngine: "tizen-avplay",
      getPlaybackReadyState: () => readyState,
      getLastPlaybackErrorCode: () => 2,
      getLastHlsErrorDetail: () => "",
      getLastHlsErrorDiagnostic: () => null,
      getAlternativePlaybackEngine: () => null,
      video: { readyState: 1, networkState: 2 }
    },
    isRecoverableHlsFragmentTimeout: () => false,
    isExpiredStreamUrl: () => false,
    isTerminalHlsHttpStatus: () => false,
    Environment: { isWebOS: () => false, isTizen: () => true },
    WEBOS_NATIVE_STARTUP_LOADING_EXTENSION_MS: 10000,
    WEBOS_HLS_PLAYBACK_RECOVERY_MAX_ATTEMPTS: 2,
    logEngineFsDebug: () => {},
    t: (_k, _p, f) => f || ""
  };

  const methods38 = loadFactory(player38Source, "createPlayerScreenMethods38", internals, {
    setTimeout: fakeTimers.setTimeout,
    clearTimeout: fakeTimers.clearTimeout
  })();

  const makeScreen = (overrides = {}) => ({
    ...methods38,
    activePlaybackUrl: "https://cdn.example/movie.mkv",
    hasPresentedPlaybackFrame: true,
    loadingVisible: false,
    bufferingActive: true,
    paused: false,
    streamCandidates: [{ id: "s1" }, { id: "s2" }],
    currentEngineFsStream: null,
    isExternalFrameMode: () => false,
    clearPlaybackStallGuard() {
      if (this.playbackStallTimer) {
        fakeTimers.clearTimeout(this.playbackStallTimer);
        this.playbackStallTimer = null;
      }
    },
    getPlaybackStallTimeoutMs: () => 22000,
    isPlaybackEngineValidated: () => validated,
    recoverValidatedPlaybackOnStall: () => {
      recoverCalls += 1;
      return false;
    },
    tryServerPlaybackFallback: () => false,
    releaseStartupAudioGate: () => {},
    clearBufferingSpinnerTimer: () => {
      clearBufferingTimerCalls += 1;
    },
    updateLoadingVisibility: () => {
      updateLoadingCalls += 1;
    },
    dismissPauseOverlay: () => {},
    updateMediaSessionPlaybackState() {},
    setControlsVisible() {},
    getStreamCandidateByUrl: () => ({ id: "s1" }),
    getCurrentStreamCandidate: () => ({ id: "s1" }),
    mediaErrorMessage: () => "Playback error",
    formatPlaybackErrorForSources: (msg) => msg,
    openSourcesPanel: () => {
      openSourcesCalls += 1;
    },
    renderSourcesPanel() {},
    updateUiTick() {},
    ...overrides
  });

  // Case A: Post-first-frame bufferingActive = true, loadingVisible = false, retries exhausted -> clears bufferingActive.
  const prevWarn = console.warn;
  console.warn = () => {};
  try {
    const screen = makeScreen();
    screen.schedulePlaybackStallGuard();
    assert.equal(fakeTimers.timers.size, 1);
    fakeTimers.runAll();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(recoverCalls, 1, "stall guard must run for post-first-frame bufferingActive");
    assert.equal(
      screen.bufferingActive,
      false,
      "give-up path must clear bufferingActive so spinner stops"
    );
    assert.equal(screen.loadingVisible, false);
    assert.equal(screen.paused, true);
    assert.ok(clearBufferingTimerCalls >= 1);
    assert.ok(updateLoadingCalls >= 1);
    assert.equal(openSourcesCalls, 1);

    // Case B: readyState >= 3 during post-first-frame buffering -> clears bufferingActive cleanly.
    readyState = 4;
    clearBufferingTimerCalls = 0;
    const screenReady = makeScreen();
    screenReady.schedulePlaybackStallGuard();
    fakeTimers.runAll();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(screenReady.bufferingActive, false);
    assert.ok(clearBufferingTimerCalls >= 1);

    // Case C: paused during post-first-frame -> timer exits early without opening sources or clearing pause state.
    readyState = 1;
    openSourcesCalls = 0;
    const screenPaused = makeScreen({ paused: true, bufferingActive: true });
    screenPaused.schedulePlaybackStallGuard();
    fakeTimers.runAll();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(openSourcesCalls, 0);
  } finally {
    console.warn = prevWarn;
  }
});

test("5b. Tizen AVPlay post-validation stall waits longer while the native session is still playing", async () => {
  const fakeTimers = createFakeTimers();
  let avplayState = "PLAYING";
  let recoverCalls = 0;

  const internals = {
    PlayerController: {
      playbackEngine: "tizen-avplay",
      getPlaybackReadyState: () => 1,
      getLastPlaybackErrorCode: () => 0,
      getLastHlsErrorDetail: () => "",
      getLastHlsErrorDiagnostic: () => null,
      getAlternativePlaybackEngine: () => null,
      getAvPlayState: () => avplayState,
      video: { readyState: 1, networkState: 2 }
    },
    isRecoverableHlsFragmentTimeout: () => false,
    isExpiredStreamUrl: () => false,
    isTerminalHlsHttpStatus: () => false,
    Environment: { isWebOS: () => false, isTizen: () => true },
    WEBOS_NATIVE_STARTUP_LOADING_EXTENSION_MS: 10000,
    WEBOS_HLS_PLAYBACK_RECOVERY_MAX_ATTEMPTS: 2,
    logEngineFsDebug: () => {},
    t: (_k, _p, f) => f || ""
  };

  const methods38 = loadFactory(player38Source, "createPlayerScreenMethods38", internals, {
    setTimeout: fakeTimers.setTimeout,
    clearTimeout: fakeTimers.clearTimeout
  })();

  const makeScreen = (overrides = {}) => ({
    ...methods38,
    activePlaybackUrl: "https://cdn.example/uhd-dovi.mkv",
    hasPresentedPlaybackFrame: true,
    loadingVisible: false,
    bufferingActive: true,
    paused: false,
    streamCandidates: [{ id: "s1" }, { id: "s2" }],
    currentEngineFsStream: null,
    isExternalFrameMode: () => false,
    clearPlaybackStallGuard() {
      if (this.playbackStallTimer) {
        fakeTimers.clearTimeout(this.playbackStallTimer);
        this.playbackStallTimer = null;
      }
    },
    getPlaybackStallTimeoutMs: () => 22000,
    isPlaybackEngineValidated: () => true,
    recoverValidatedPlaybackOnStall: () => {
      recoverCalls += 1;
      return false;
    },
    tryServerPlaybackFallback: () => false,
    releaseStartupAudioGate: () => {},
    clearBufferingSpinnerTimer() {},
    updateLoadingVisibility() {},
    dismissPauseOverlay() {},
    updateMediaSessionPlaybackState() {},
    setControlsVisible() {},
    getStreamCandidateByUrl: () => ({ id: "s1" }),
    getCurrentStreamCandidate: () => ({ id: "s1" }),
    mediaErrorMessage: () => "Playback error",
    formatPlaybackErrorForSources: (msg) => msg,
    openSourcesPanel() {},
    renderSourcesPanel() {},
    updateUiTick() {},
    ...overrides
  });

  const prevWarn = console.warn;
  console.warn = () => {};
  try {
    const screen = makeScreen();
    screen.schedulePlaybackStallGuard();
    assert.equal(fakeTimers.timers.size, 1);
    fakeTimers.runAll();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(
      recoverCalls,
      0,
      "a live AVPlay session must not be torn down at the first long buffer"
    );
    assert.equal(
      fakeTimers.timers.size,
      1,
      "the stall guard is rescheduled after the longer grace window"
    );
    assert.equal(
      screen.bufferingActive,
      true,
      "the player stays buffering while waiting for the native session"
    );
    fakeTimers.runAll();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(recoverCalls, 1, "the retry is still bounded and runs after the grace window");

    // A non-playing native state keeps the existing short recovery path.
    recoverCalls = 0;
    avplayState = "READY";
    const nonPlayingScreen = makeScreen();
    nonPlayingScreen.schedulePlaybackStallGuard();
    fakeTimers.runAll();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(recoverCalls, 1);

    // A live channel leaves its window during the grace time (#2340).
    recoverCalls = 0;
    avplayState = "PLAYING";
    internals.PlayerController.isLivePlaybackItemType = () => true;
    makeScreen().schedulePlaybackStallGuard();
    fakeTimers.runAll();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(recoverCalls, 1, "no grace window on a live channel");

    // The clock moved a little after "waiting" and then stopped for good.
    for (const [idleMs, expected] of [
      [15000, 1],
      [200, 0]
    ]) {
      recoverCalls = 0;
      makeScreen({
        bufferingActive: false,
        lastPlaybackProgressAt: Date.now() - idleMs
      }).schedulePlaybackStallGuard();
      fakeTimers.runAll();
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(recoverCalls, expected, `last progress ${idleMs} ms ago`);
    }
  } finally {
    console.warn = prevWarn;
  }
});

test("5b2. Tizen AVPlay direct playback stuck in a rebuffer loop switches to the local proxy", async () => {
  const url = "https://cdn.example/uhd.mkv";
  const playCalls = [];
  const warnings = [];
  const controller = {
    playbackEngine: "tizen-avplay",
    lastTizenAvPlayRoute: { url, viaLocalProxy: false },
    isLivePlaybackItemType: () => false,
    getPlatformAvplayEngineName: () => "tizen-avplay"
  };
  const internals = {
    PlayerController: controller,
    Environment: { isTizen: () => true, isWebOS: () => false },
    requestWebOsCompanionService: async () => ({}),
    STARTUP_PLAYBACK_ADVANCE_EPSILON_SECONDS: 0.25,
    PLAYBACK_ENGINE_VALIDATION_WINDOW_MS: 30000,
    PLAYBACK_ENGINE_VALIDATION_MAX_PROGRESS_GAP_SECONDS: 15,
    POST_VALIDATION_SAME_ENGINE_RECOVERY_MAX_ATTEMPTS: 1,
    logEngineFsDebug() {},
    PlayerSettingsStore: {},
    TrackingScrobbleService: { isEnabled: () => false },
    getUsableAudioTrackLanguageValue: () => ""
  };
  const methods36 = loadFactory(player36Source, "createPlayerScreenMethods36", internals)();
  const createLifecycle = loadFactory(
    lifecycleSource,
    "createPlayerVideoLifecycleHandlers",
    internals
  );
  const makeScreen = (overrides = {}) => {
    const screen = {
      ...methods36,
      activePlaybackUrl: url,
      hasPresentedPlaybackFrame: true,
      playbackEngineValidated: true,
      paused: false,
      seekLoading: false,
      bufferingActive: false,
      loadingVisible: false,
      sourcesPanelVisible: false,
      currentEngineFsStream: null,
      tizenLocalProxyRequiredUrl: "",
      tizenAvPlayConnectionRetryAttempts: 0,
      lastPlaybackProgressAt: 0,
      isStartupErrorVisible: () => false,
      isSeekOverlaySuppressingControls: () => false,
      getPlaybackCurrentSeconds: () => 1200,
      getCurrentStreamCandidate: () => ({ id: "s1", url }),
      getStreamCandidateByUrl: () => ({ id: "s1", url }),
      clearPlaybackStallGuard() {},
      schedulePlaybackStallGuard() {},
      scheduleBufferingSpinnerRefresh() {},
      dismissPauseOverlay() {},
      updateLoadingVisibility() {},
      setControlsVisible() {},
      updateUiTick() {},
      playStreamByUrl(targetUrl, options) {
        playCalls.push({ url: targetUrl, options });
      },
      ...overrides
    };
    const { onWaiting } = createLifecycle.call(screen, {}, () => true);
    screen.onWaiting = onWaiting;
    return screen;
  };

  const prevWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    const screen = makeScreen();
    screen.onWaiting();
    screen.bufferingActive = false;
    screen.onWaiting();
    screen.bufferingActive = false;
    assert.equal(playCalls.length, 0, "two rebuffers stay on direct AVPlay");
    screen.onWaiting();
    assert.equal(playCalls.length, 1, "third rebuffer in the window switches to the local proxy");
    assert.equal(playCalls[0].url, url);
    assert.equal(playCalls[0].options.forceEngine, "tizen-avplay");
    assert.equal(playCalls[0].options.preservePlaybackState, true);
    assert.equal(playCalls[0].options.preservePlaybackRecoveryState, true);
    assert.equal(
      screen.tizenLocalProxyRequiredUrl,
      url,
      "the same URL stays on the proxy for later replays"
    );
    assert.equal(
      warnings.some(([message]) => String(message).includes("direct playback stalled repeatedly")),
      true
    );
    assert.equal(
      screen.maybeRecoverTizenAvPlayRebufferLoop(),
      false,
      "proxy route is not retried again"
    );
    assert.equal(playCalls.length, 1);

    // A converted file already comes from the local service (#2103).
    controller.isPlayingTizenConvertedAudio = () => true;
    const convertedScreen = makeScreen();
    for (let stall = 0; stall < 4; stall += 1) {
      convertedScreen.onWaiting();
      convertedScreen.bufferingActive = false;
    }
    assert.equal(playCalls.length, 1, "rebuffers of a converted file do not reopen the source");
    delete controller.isPlayingTizenConvertedAudio;

    // Stalls outside the loop window do not accumulate toward the proxy fallback.
    const isolatedScreen = makeScreen();
    isolatedScreen.tizenAvPlayRebufferLoopUrl = url;
    isolatedScreen.tizenAvPlayRebufferLoopAt = [Date.now() - 200000, Date.now() - 190000];
    isolatedScreen.onWaiting();
    assert.equal(playCalls.length, 1, "stalls outside the loop window do not trigger the proxy");
    assert.equal(isolatedScreen.tizenAvPlayRebufferLoopAt.length, 1);

    // Live streams keep the existing path.
    const liveScreen = makeScreen();
    controller.isLivePlaybackItemType = () => true;
    liveScreen.onWaiting();
    assert.equal(
      playCalls.length,
      1,
      "live playback rebuffers are not moved to the VOD proxy fallback"
    );
    controller.isLivePlaybackItemType = () => false;

    // Long continuous stalls use the same proxy recovery once playback was validated.
    playCalls.length = 0;
    const stalledScreen = makeScreen();
    assert.equal(stalledScreen.recoverValidatedPlaybackOnStall(), true);
    assert.equal(playCalls.length, 1);
    assert.equal(playCalls[0].options.preservePlaybackRecoveryState, true);
    assert.equal(stalledScreen.postValidationSameEngineRecoveryAttempts || 0, 0);
  } finally {
    console.warn = prevWarn;
  }
});

test("5b3. Tizen hls.js post-validation stall switches to AVPlay instead of retrying hls.js", () => {
  const url = "https://cdn.example/episode.m3u8";
  const playCalls = [];
  const warnings = [];
  let alternativeEngine = "tizen-avplay";
  const controller = {
    playbackEngine: "hls.js",
    isLivePlaybackItemType: () => false,
    getPlatformAvplayEngineName: () => "tizen-avplay",
    getAlternativePlaybackEngine: () => alternativeEngine
  };
  const internals = {
    PlayerController: controller,
    Environment: { isTizen: () => true, isWebOS: () => false },
    requestWebOsCompanionService: async () => ({}),
    STARTUP_PLAYBACK_ADVANCE_EPSILON_SECONDS: 0.25,
    PLAYBACK_ENGINE_VALIDATION_WINDOW_MS: 30000,
    PLAYBACK_ENGINE_VALIDATION_MAX_PROGRESS_GAP_SECONDS: 15,
    POST_VALIDATION_SAME_ENGINE_RECOVERY_MAX_ATTEMPTS: 1,
    logEngineFsDebug() {},
    PlayerSettingsStore: {},
    TrackingScrobbleService: { isEnabled: () => false },
    getUsableAudioTrackLanguageValue: () => ""
  };
  const methods36 = loadFactory(player36Source, "createPlayerScreenMethods36", internals)();
  const makeScreen = (overrides = {}) => ({
    ...methods36,
    activePlaybackUrl: url,
    hasPresentedPlaybackFrame: true,
    playbackEngineValidated: true,
    postValidationSameEngineRecoveryAttempts: 0,
    getCurrentStreamCandidate: () => ({ id: "s1", url }),
    getStreamCandidateByUrl: () => ({ id: "s1", url }),
    playStreamByUrl(targetUrl, options) {
      playCalls.push({ url: targetUrl, options });
    },
    ...overrides
  });

  const prevWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    const screen = makeScreen();
    assert.equal(screen.recoverValidatedPlaybackOnStall(), true);
    assert.equal(playCalls.length, 1);
    assert.equal(playCalls[0].url, url);
    assert.equal(playCalls[0].options.forceEngine, "tizen-avplay");
    assert.equal(playCalls[0].options.preservePlaybackState, true);
    assert.equal(playCalls[0].options.preservePlaybackRecoveryState, true);
    assert.equal(playCalls[0].options.resetSilentAudioState, false);
    assert.equal(
      screen.postValidationSameEngineRecoveryAttempts,
      0,
      "switching engines does not spend the same-engine retry"
    );
    assert.equal(screen.postValidationRecoveryValidationActive, true);
    assert.equal(
      warnings.some(([message]) => String(message).includes("switching player engine")),
      true
    );

    // Without an alternative engine (for example ClearKey) the same-engine retry stays.
    playCalls.length = 0;
    alternativeEngine = null;
    const sameEngineScreen = makeScreen();
    assert.equal(sameEngineScreen.recoverValidatedPlaybackOnStall(), true);
    assert.equal(playCalls.length, 1);
    assert.equal(playCalls[0].options.forceEngine, "hls.js");
    assert.equal(sameEngineScreen.postValidationSameEngineRecoveryAttempts, 1);

    // Live playback keeps the existing same-engine recovery.
    playCalls.length = 0;
    alternativeEngine = "tizen-avplay";
    controller.isLivePlaybackItemType = () => true;
    const liveScreen = makeScreen();
    assert.equal(liveScreen.recoverValidatedPlaybackOnStall(), true);
    assert.equal(playCalls.length, 1);
    assert.equal(playCalls[0].options.forceEngine, "hls.js");
  } finally {
    console.warn = prevWarn;
  }
});

test("5c. webOS post-first-frame stall waits for an active audio conversion instead of restarting the source", async () => {
  const fakeTimers = createFakeTimers();
  let conversionBuffering = true;
  const playCalls = [];
  const warnings = [];

  const internals = {
    PlayerController: {
      playbackEngine: "native-file",
      getPlaybackReadyState: () => 1,
      getLastPlaybackErrorCode: () => 0,
      getLastHlsErrorDetail: () => "",
      getLastHlsErrorDiagnostic: () => null,
      getAlternativePlaybackEngine: () => null,
      isWebOsDtsAudioBuffering: () => conversionBuffering,
      video: { readyState: 1, networkState: 2 }
    },
    isRecoverableHlsFragmentTimeout: () => false,
    isExpiredStreamUrl: () => false,
    isTerminalHlsHttpStatus: () => false,
    Environment: { isWebOS: () => true, isTizen: () => false },
    WEBOS_NATIVE_STARTUP_LOADING_EXTENSION_MS: 10000,
    WEBOS_HLS_PLAYBACK_RECOVERY_MAX_ATTEMPTS: 2,
    logEngineFsDebug: () => {},
    t: (_k, _p, f) => f || ""
  };

  const methods38 = loadFactory(player38Source, "createPlayerScreenMethods38", internals, {
    setTimeout: fakeTimers.setTimeout,
    clearTimeout: fakeTimers.clearTimeout
  })();

  const screen = {
    ...methods38,
    activePlaybackUrl: "https://cdn.example/remux.mkv",
    hasPresentedPlaybackFrame: true,
    loadingVisible: false,
    bufferingActive: true,
    paused: false,
    streamCandidates: [{ id: "s1" }, { id: "s2" }],
    currentEngineFsStream: null,
    isExternalFrameMode: () => false,
    clearPlaybackStallGuard() {
      if (this.playbackStallTimer) {
        fakeTimers.clearTimeout(this.playbackStallTimer);
        this.playbackStallTimer = null;
      }
    },
    getPlaybackStallTimeoutMs: () => 12000,
    isPlaybackEngineValidated: () => false,
    tryServerPlaybackFallback: () => false,
    releaseStartupAudioGate: () => {},
    clearBufferingSpinnerTimer() {},
    updateLoadingVisibility() {},
    dismissPauseOverlay() {},
    updateMediaSessionPlaybackState() {},
    setControlsVisible() {},
    getStreamCandidateByUrl: () => ({ id: "s1" }),
    getCurrentStreamCandidate: () => ({ id: "s1" }),
    mediaErrorMessage: () => "Playback error",
    formatPlaybackErrorForSources: (msg) => msg,
    playStreamByUrl: (url, options) => {
      playCalls.push({ url, options });
    },
    openSourcesPanel() {},
    renderSourcesPanel() {},
    updateUiTick() {}
  };

  const previousWarn = console.warn;
  console.warn = (...args) => {
    warnings.push(args);
  };
  try {
    screen.schedulePlaybackStallGuard();
    fakeTimers.runAll();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(playCalls.length, 0, "active conversion must not be torn down by the stall guard");
    assert.equal(warnings.length, 0);
    assert.equal(
      fakeTimers.timers.size,
      1,
      "the guard is rescheduled while conversion is buffering"
    );

    conversionBuffering = false;
    fakeTimers.runAll();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(playCalls.length, 1);
    assert.equal(playCalls[0].url, "https://cdn.example/remux.mkv");
  } finally {
    console.warn = previousWarn;
  }
});

test("6. PlayerController.resume detects dead AVPlay / stopped session and PlayerScreen.togglePauseLocally stays synced", () => {
  const events = [];
  let avplayState = "NONE";
  let avplayPlayThrows = false;
  let avplayPlayCalls = 0;
  let videoPlayCalls = 0;
  let stopTickCalls = 0;

  const methods19 = loadFactory(controller19Source, "createPlayerControllerMethods19", {
    CloudLibraryPlaybackProgressStore: {},
    CloudLibraryPlaybackSessionStore: {},
    cloudPlaybackFileForSession: () => null,
    MIN_PROGRESS_SYNC_DURATION_MS: 1000
  })();

  const makeCtrl = (overrides = {}) =>
    Object.assign(Object.create(methods19), {
      video: {
        play: () => {
          videoPlayCalls += 1;
          return Promise.resolve();
        }
      },
      playbackSessionActive: true,
      playbackEngine: "tizen-avplay",
      playRequestToken: 1,
      isPlaying: false,
      avplayReady: true,
      startupAudioGateActive: false,
      isUsingAvPlay: () => true,
      getAvPlay: () => ({
        play: () => {
          avplayPlayCalls += 1;
          if (avplayPlayThrows) throw new Error("PLAYER_ERROR_INVALID_STATE");
        }
      }),
      getAvPlayState: () => avplayState,
      cancelProgressSyncAfterSeek() {},
      flushCurrentProgress() {},
      startProgressSaving() {},
      syncPlaybackKeepAwake() {},
      reapplyAvPlayPlaybackRate() {},
      startAvPlayTickTimer() {},
      stopAvPlayTickTimer: () => {
        stopTickCalls += 1;
      },
      applyPendingAvPlayAudioTrackSelection() {},
      applyPendingAvPlaySubtitleTrackSelection() {},
      setWebOsExactSeekPaused: () => false,
      mapAvPlayErrorToMediaCode: () => 2,
      emitVideoEvent: (name, detail) => events.push({ name, detail }),
      ...overrides
    });

  // Case A: AVPlay reclaimed to NONE/IDLE while paused -> emits error, does not call avplay.play(), returns false.
  for (const deadState of ["NONE", "IDLE"]) {
    events.length = 0;
    avplayPlayCalls = 0;
    stopTickCalls = 0;
    avplayState = deadState;
    const ctrl = makeCtrl();
    const result = ctrl.resume();
    assert.equal(result, false);
    assert.equal(avplayPlayCalls, 0);
    assert.equal(ctrl.avplayReady, false);
    assert.equal(ctrl.isPlaying, false);
    assert.equal(stopTickCalls, 1);
    assert.equal(events.length, 1);
    assert.equal(events[0].name, "error");
    assert.equal(events[0].detail.mediaErrorCode, 2);
    assert.equal(events[0].detail.avplayError, "PLAYER_ERROR_CONNECTION_FAILED");
    assert.equal(events[0].detail.avplayResumeState, deadState);
  }

  // Case B: avplay.play() throws -> emits error and returns false.
  const prevWarn = console.warn;
  console.warn = () => {};
  try {
    events.length = 0;
    avplayState = "PAUSED";
    avplayPlayThrows = true;
    const ctrlThrow = makeCtrl();
    assert.equal(ctrlThrow.resume(), false);
    assert.equal(ctrlThrow.avplayReady, false);
    assert.equal(ctrlThrow.isPlaying, false);
    assert.equal(events.length, 1);
    assert.equal(events[0].name, "error");

    // Case C: playbackSessionActive === false -> returns false without calling video.play().
    videoPlayCalls = 0;
    const ctrlStopped = makeCtrl({ playbackSessionActive: false, isUsingAvPlay: () => false });
    assert.equal(ctrlStopped.resume(), false);
    assert.equal(videoPlayCalls, 0);
  } finally {
    console.warn = prevWarn;
  }

  // Case D: PlayerScreen.togglePauseLocally keeps paused=true when resume() returns false without retry timer,
  // and clears paused=false when retry timer is armed synchronously.
  let resumeReturnValue = false;
  let armRetryOnResume = false;
  const controllerStub = {
    resume() {
      if (armRetryOnResume) {
        screenStub.tizenAvPlayConnectionRetryTimer = 123;
      }
      return resumeReturnValue;
    },
    pause() {}
  };
  const methods32 = loadFactory(player32Source, "createPlayerScreenMethods32", {
    PlayerController: controllerStub,
    PlayerSettingsStore: { get: () => ({}) },
    renderPlayerImageBadgeChip: () => "",
    getTrackLanguageLabel: () => "",
    deltaMsForKeyRepeat: () => 0,
    calculateRemainingPlaybackMilliseconds: () => 0,
    t: (_k, _p, f) => f || "",
    formatTime: () => "0:00",
    formatClock: () => "0:00",
    formatEndsAt: () => "",
    clamp: (v, a, b) => Math.max(a, Math.min(b, v))
  })();

  const screenStub = {
    ...methods32,
    paused: true,
    hasPresentedPlaybackFrame: true,
    tizenAvPlayConnectionRetryTimer: null,
    controlFocusZone: "buttons",
    getPlaybackControlPaused: () => screenStub.paused,
    dismissPauseOverlay() {},
    updateMediaSessionPlaybackState() {},
    setControlsVisible() {},
    renderControlButtons() {},
    schedulePauseOverlay() {}
  };

  resumeReturnValue = false;
  armRetryOnResume = false;
  screenStub.togglePauseLocally();
  assert.equal(
    screenStub.paused,
    true,
    "failed resume without retry timer must keep screen.paused = true"
  );

  screenStub.paused = true;
  screenStub.tizenAvPlayConnectionRetryTimer = null;
  armRetryOnResume = true;
  screenStub.togglePauseLocally();
  assert.equal(
    screenStub.paused,
    false,
    "failed resume that armed connection retry sets screen.paused = false"
  );

  // Case E: a pause during the startup gate stays paused; the gate is released
  // by the loading heartbeat without resuming (covered in the gate test).
  const releaseCalls = [];
  screenStub.startupAudioGateActive = true;
  screenStub.releaseStartupAudioGate = (options) => releaseCalls.push(options);
  screenStub.paused = false;
  screenStub.togglePauseLocally();
  assert.equal(screenStub.paused, true);
  assert.equal(releaseCalls.length, 0);

  // Case F: resuming re-arms an unconfirmed resume restore so it cannot play
  // from 0 after the pause interrupted the seek.
  const attemptCalls = [];
  screenStub.pendingPlaybackRestore = { lastAttemptAt: 0 };
  screenStub.attemptPendingPlaybackRestore = (options) => attemptCalls.push(options);
  screenStub.paused = true;
  resumeReturnValue = true;
  armRetryOnResume = false;
  screenStub.togglePauseLocally();
  assert.equal(attemptCalls.length, 1);
  assert.equal(attemptCalls[0].force, true);
  assert.ok(
    screenStub.pendingPlaybackRestore.lastAttemptAt > 0,
    "the stale native settle no longer counts as the restore result"
  );
});
