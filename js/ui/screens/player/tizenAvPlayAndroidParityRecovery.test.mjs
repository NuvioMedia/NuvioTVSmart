import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../../..");
const require = createRequire(import.meta.url);

function loadModuleFactory(
  relPath,
  exportName,
  { internalsOverride = {}, extraImports = {} } = {}
) {
  const fullPath = path.join(repoRoot, relPath);
  const raw = fs.readFileSync(fullPath, "utf8");
  const stripped = raw
    .replace(/^\s*import\s+\*\s+as\s+internals\s+from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(/^\s*import\s+\{([^}]+)\}\s+from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(new RegExp(`export\\s+function\\s+${exportName}`), `function ${exportName}`);
  const context = {
    console: { log() {}, info() {}, warn() {}, error() {} },
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Math,
    Promise,
    Set,
    Map,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    internals: internalsOverride,
    ...extraImports
  };
  vm.runInNewContext(`${stripped}\nthis.__exported = ${exportName};`, context, {
    filename: fullPath
  });
  return context.__exported;
}

function createFakeTimers() {
  let nextId = 1;
  const scheduled = new Map();
  return {
    scheduled,
    setTimeout(fn, delay) {
      const id = nextId++;
      scheduled.set(id, { id, fn, delay });
      return id;
    },
    clearTimeout(id) {
      scheduled.delete(id);
    },
    runNext() {
      const first = scheduled.values().next().value;
      if (!first) return null;
      scheduled.delete(first.id);
      first.fn();
      return first;
    }
  };
}

test("1. Tizen AVPlay onPrepareError resets playbackEngine to none yet still schedules retry #2+ and preserves resume position", async () => {
  const timers = createFakeTimers();
  const dispatchedEvents = [];

  const controller = {
    playbackEngine: "tizen-avplay",
    avplayActive: false,
    avplayUrl: "",
    avplayReady: false,
    avplayPlaybackStarted: false,
    avplayPreparedHandled: false,
    avplayCurrentTimeMs: 3300_000,
    avplayDurationMs: 7200_000,
    avplayBufferingStartedAt: 0,
    lastPlaybackErrorCode: 0,
    cancelProxyRedirectObservation: null,
    canUseAvPlay: () => true,
    isUsingAvPlay: () => controller.playbackEngine === "tizen-avplay",
    getPlatformAvplayEngineName: () => "tizen-avplay",
    isPlaybackRequestActive: () => true,
    getAvPlay: () => avplayStub,
    teardownAvPlay() {
      this.clearAvPlayPreparedPoll();
      this.avplayActive = false;
      this.avplayCurrentTimeMs = 0;
    },
    configureAvPlayForSource() {},
    configureAvPlayBuffering() {},
    setAvPlayDisplayRect() {},
    reapplyTizenAvPlayDisplayRect() {},
    clearAvPlayPreparedPoll() {
      if (this.avplayPreparedPollTimer) {
        timers.clearTimeout(this.avplayPreparedPollTimer);
        this.avplayPreparedPollTimer = null;
      }
    },
    clearAvPlaySeekTimeout() {},
    stopAvPlayTickTimer() {},
    closeNativeAvPlaySession() {},
    syncPlaybackKeepAwake() {},
    getLastAvPlayErrorDiagnostic: () => null,
    getAvPlayDiagnosticSnapshot: () => ({}),
    mapAvPlayErrorToMediaCode: () => 2,
    emitVideoEvent(type, detail) {
      dispatchedEvents.push({ type, detail });
    }
  };

  let prepareErrorCb = null;
  const avplayStub = {
    open() {},
    setListener() {},
    prepareAsync(_ok, err) {
      prepareErrorCb = err;
    }
  };

  const createMethods09 = loadModuleFactory(
    "js/core/player/playerControllerMethods-09-play-with-av-play.js",
    "createPlayerControllerMethods09",
    {
      internalsOverride: {
        Platform: { isTizen: () => true, isWebOS: () => false },
        logTizenAvPlayDebug() {},
        isTizenAvPlayDebugEnabled: () => false
      },
      extraImports: {
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout
      }
    }
  );
  Object.assign(controller, createMethods09());

  const createMethods36 = loadModuleFactory(
    "js/ui/screens/player/playerScreenMethods-36-reset-playback-engine-validation.js",
    "createPlayerScreenMethods36",
    {
      internalsOverride: {
        PlayerController: controller,
        STARTUP_PLAYBACK_ADVANCE_EPSILON_SECONDS: 0.25,
        PLAYBACK_ENGINE_VALIDATION_WINDOW_MS: 5000,
        PLAYBACK_ENGINE_VALIDATION_MAX_PROGRESS_GAP_SECONDS: 3,
        POST_VALIDATION_SAME_ENGINE_RECOVERY_MAX_ATTEMPTS: 1,
        logEngineFsDebug() {}
      },
      extraImports: {
        toCurrentCncVerseHlsUrl: () => null,
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout
      }
    }
  );

  const createEventHandlers = loadModuleFactory(
    "js/ui/screens/player/playerVideoEventHandlers.js",
    "createPlayerVideoEventHandlers",
    {
      internalsOverride: {
        PlayerController: controller,
        Environment: { isTizen: () => true, isWebOS: () => false },
        isExpiredStreamUrl: () => false,
        isTerminalHlsHttpStatus: () => false,
        logEngineFsDebug() {},
        claimEngineFsPlayback: () => 0
      }
    }
  );

  const playCalls = [];
  const screen = {
    playerMountToken: 1,
    activePlaybackUrl: "https://cdn.example.com/movie.mkv",
    hasPresentedPlaybackFrame: true,
    currentEngineFsStream: null,
    tizenAvPlayConnectionRetryAttempts: 1,
    tizenAvPlayConnectionRetryTimer: null,
    tizenAvPlayConnectionRetryBudgetResetTimer: null,
    pendingPlaybackRestore: { timeSeconds: 3300, progressPercent: 0 },
    lastPlaybackErrorAt: 0,
    isStartupErrorVisible: () => false,
    isActiveMountToken: (t) => t === 1,
    getStreamCandidateByUrl: () => ({ id: "s1", url: "https://cdn.example.com/movie.mkv" }),
    getCurrentStreamCandidate: () => ({ id: "s1", url: "https://cdn.example.com/movie.mkv" }),
    getPlaybackEventErrorDetail: () => "",
    getPlaybackCurrentSeconds: () => controller.avplayCurrentTimeMs / 1000,
    clearPlaybackStallGuard() {},
    releaseStartupAudioGate() {},
    dismissPauseOverlay() {},
    updateLoadingVisibility() {},
    updateMediaSessionPlaybackState() {},
    setControlsVisible() {},
    markPlaybackSourceFailed() {},
    mediaErrorMessage: () => "Network error",
    formatPlaybackErrorForSources: (msg) => msg,
    renderSourcesPanel() {},
    playStreamByUrl(url, opts) {
      playCalls.push({ url, opts });
    }
  };
  Object.assign(screen, createMethods36());

  const isTizenAvPlayPlayback = () => controller.isUsingAvPlay();
  const { onError } = createEventHandlers.call(screen, { error: null }, isTizenAvPlayPlayback);

  // Start retry #1 attempt via AVPlay, then fail inside prepareAsync (onPrepareError sets playbackEngine = "none").
  assert.equal(
    controller.playWithAvPlay("https://cdn.example.com/movie.mkv", {}, "video/x-matroska", 10),
    true
  );
  assert.equal(typeof prepareErrorCb, "function");
  prepareErrorCb("PLAYER_ERROR_CONNECTION_FAILED");

  assert.equal(controller.playbackEngine, "none", "onPrepareError tears down AVPlay to none");
  const errorEvent = dispatchedEvents.find((e) => e.type === "error");
  assert.ok(errorEvent, "onPrepareError emits an error event");
  assert.equal(errorEvent.detail.playbackEngine, "tizen-avplay");

  await onError({ detail: errorEvent.detail });

  assert.equal(
    screen.tizenAvPlayConnectionRetryAttempts,
    2,
    "retry #2 must still be scheduled after onPrepareError"
  );
  assert.equal(
    screen.sourcesError,
    null,
    "must not surface fatal sourcesError while retries remain"
  );

  // Run the scheduled retry timer while playbackEngine is still "none".
  const fired = timers.runNext();
  assert.ok(fired, "retry timer must be scheduled");
  assert.equal(
    playCalls.length,
    1,
    "retry timer must call playStreamByUrl even when playbackEngine is none"
  );
  assert.equal(playCalls[0].opts.forceEngine, "tizen-avplay");
  assert.equal(
    playCalls[0].opts.recoveryPositionSeconds,
    3300,
    "must preserve saved resume position from pendingPlaybackRestore when AVPlay clock was zeroed"
  );

  // Switching to a different engine before the timer fires must still abort the AVPlay retry.
  controller.playbackEngine = "none";
  screen.lastPlaybackErrorAt = 0;
  await onError({ detail: errorEvent.detail });
  assert.equal(screen.tizenAvPlayConnectionRetryAttempts, 3);
  controller.playbackEngine = "hls.js";
  timers.runNext();
  assert.equal(
    playCalls.length,
    1,
    "switching to hls.js before timer fires must abort the AVPlay retry"
  );
});

test("2. Tizen AVPlay mid-playback retry schedule mirrors Android Media3 loader (6) + attemptAutoRetry (2) backoff and 5s stable reset", () => {
  const timers = createFakeTimers();
  const controller = { playbackEngine: "tizen-avplay", isPlaying: true };
  const createMethods36 = loadModuleFactory(
    "js/ui/screens/player/playerScreenMethods-36-reset-playback-engine-validation.js",
    "createPlayerScreenMethods36",
    {
      internalsOverride: {
        PlayerController: controller,
        STARTUP_PLAYBACK_ADVANCE_EPSILON_SECONDS: 0.25,
        PLAYBACK_ENGINE_VALIDATION_WINDOW_MS: 5000,
        PLAYBACK_ENGINE_VALIDATION_MAX_PROGRESS_GAP_SECONDS: 3,
        POST_VALIDATION_SAME_ENGINE_RECOVERY_MAX_ATTEMPTS: 1,
        logEngineFsDebug() {}
      },
      extraImports: {
        toCurrentCncVerseHlsUrl: () => null,
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout
      }
    }
  );

  const screen = {
    playerMountToken: 1,
    activePlaybackUrl: "https://cdn.example.com/remux.mkv",
    hasPresentedPlaybackFrame: true,
    currentEngineFsStream: null,
    paused: false,
    tizenAvPlayConnectionRetryAttempts: 0,
    tizenAvPlayConnectionRetryTimer: null,
    tizenAvPlayConnectionRetryBudgetResetTimer: null,
    isActiveMountToken: () => true,
    getStreamCandidateByUrl: () => ({ id: "s1", url: "https://cdn.example.com/remux.mkv" }),
    getCurrentStreamCandidate: () => ({ id: "s1", url: "https://cdn.example.com/remux.mkv" }),
    getPlaybackCurrentSeconds: () => 1200,
    clearPlaybackStallGuard() {},
    updateLoadingVisibility() {},
    updateMediaSessionPlaybackState() {},
    playStreamByUrl() {}
  };
  Object.assign(screen, createMethods36());

  const observedDelays = [];
  for (let i = 0; i < 8; i += 1) {
    assert.equal(
      screen.scheduleTizenAvPlayConnectionErrorRetry(),
      true,
      `attempt ${i + 1} should schedule`
    );
    const entry = timers.runNext();
    observedDelays.push(entry.delay);
  }
  assert.deepEqual(observedDelays, [1000, 2000, 3000, 4000, 5000, 5000, 1500, 1500]);
  assert.equal(
    screen.scheduleTizenAvPlayConnectionErrorRetry(),
    false,
    "attempt 9 must stop once budget is exhausted"
  );

  // Stable playback for 5000 ms resets the retry budget (Android STABLE_PROGRESS_RESET_DELAY_MS).
  assert.equal(screen.scheduleTizenAvPlayConnectionRetryBudgetReset(), true);
  const resetEntry = timers.runNext();
  assert.equal(resetEntry.delay, 5000);
  assert.equal(screen.tizenAvPlayConnectionRetryAttempts, 0);
});

test("3. Mid-playback error refreshes expiring/cached link like Android before showing fatal error, and preserves position", async () => {
  const { findSourceRefreshCandidate, hasLikelyExpiringPlaybackCredentials } =
    await import("../../../core/player/playbackUrlCredentials.js");
  const expiringUrl = "https://cdn.example.com/dld/stream.mkv?token=abc&expires=1234";
  const refreshedUrl = "https://cdn2.example.com/dld/stream.mkv?token=fresh&expires=9999";
  let addonStreamsResult = [
    { streams: [{ name: "4K Remux", addonName: "DebridAddon", url: refreshedUrl }] }
  ];

  const createMethods35 = loadModuleFactory(
    "js/ui/screens/player/playerScreenMethods-35-play-stream-candidate.js",
    "createPlayerScreenMethods35",
    {
      internalsOverride: {
        PlayerController: { playbackEngine: "tizen-avplay" },
        PlayerSettingsStore: { get: () => ({}) },
        streamRepository: {
          getStreamsFromAllAddons: async () => addonStreamsResult
        },
        DirectDebridResolver: {
          canResolveStream: () => false
        },
        normalizeItemType: (x) => x,
        flattenStreamGroups: (groups) => groups.flatMap((g) => g.streams || []),
        mergeStreamItems: (a, b) => [...a, ...b],
        streamDirectPlaybackUrl: (c) => c?.url || "",
        t: (_k, _a, d) => d
      },
      extraImports: {
        StreamLinkCacheStore: { remove() {} },
        sourceFallbackKey: (c) => c?.url || "",
        isSourceFallbackActive: () => false,
        findSourceRefreshCandidate,
        hasLikelyExpiringPlaybackCredentials
      }
    }
  );

  const createEventHandlers = loadModuleFactory(
    "js/ui/screens/player/playerVideoEventHandlers.js",
    "createPlayerVideoEventHandlers",
    {
      internalsOverride: {
        PlayerController: {
          playbackEngine: "tizen-avplay",
          getLastPlaybackErrorCode: () => 2,
          getLastHlsErrorDiagnostic: () => null,
          cancelProxyRedirectObservation: () => {
            proxyObservationCancellations += 1;
          }
        },
        Environment: { isTizen: () => true, isWebOS: () => false },
        isExpiredStreamUrl: () => false,
        isTerminalHlsHttpStatus: () => false,
        logEngineFsDebug() {},
        claimEngineFsPlayback: () => 0
      }
    }
  );

  const playedCandidates = [];
  let startupErrors = 0;
  let renderedSourcesPanel = 0;
  let proxyObservationCancellations = 0;
  const buildScreen = () => {
    const screen = {
      playerMountToken: 7,
      params: { itemType: "movie", itemId: "tt1234567", videoId: "tt1234567" },
      activePlaybackUrl: expiringUrl,
      hasPresentedPlaybackFrame: true,
      currentEngineFsStream: null,
      linkCacheSourceUrl: null,
      linkRefreshAttemptedUrl: null,
      pendingPlaybackRestore: { timeSeconds: 2450, progressPercent: 0 },
      streamCandidates: [{ name: "4K Remux", addonName: "DebridAddon", url: expiringUrl }],
      lastPlaybackErrorAt: 0,
      sourcesError: null,
      isStartupErrorVisible: () => false,
      isActiveMountToken: (t) => t === 7,
      isLivePlayback: () => false,
      getStreamCandidateByUrl: () => screen.streamCandidates[0],
      getCurrentStreamCandidate: () => screen.streamCandidates[0],
      getPlaybackEventErrorDetail: () => "",
      getPlaybackCurrentSeconds: () => 0,
      scheduleTizenAvPlayConnectionErrorRetry: () => false,
      tryServerPlaybackFallback: () => false,
      clearPlaybackStallGuard() {},
      releaseStartupAudioGate() {},
      dismissPauseOverlay() {},
      updateLoadingVisibility() {},
      refreshLoadingOverlayPresentation() {},
      setControlsVisible() {},
      markPlaybackSourceFailed() {},
      mediaErrorMessage: () => "Network error",
      formatPlaybackErrorForSources: (msg) => msg,
      showStartupError() {
        startupErrors += 1;
      },
      renderSourcesPanel() {
        renderedSourcesPanel += 1;
      },
      async playStreamCandidate(candidate, opts) {
        playedCandidates.push({ candidate, opts });
      }
    };
    screen.tryRefreshExpiredLinkAfterError = createMethods35().tryRefreshExpiredLinkAfterError;
    return screen;
  };

  // Case 3a: refresh succeeds mid-playback and resumes from preserved position.
  const screenOk = buildScreen();
  const handlersOk = createEventHandlers.call(screenOk, { error: null }, () => true);
  await handlersOk.onError({
    detail: {
      playbackEngine: "tizen-avplay",
      mediaErrorCode: 2,
      avplayError: "PLAYER_ERROR_CONNECTION_FAILED"
    }
  });
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(playedCandidates.length, 1, "mid-playback error must trigger expired-link refresh");
  assert.equal(playedCandidates[0].candidate.url, refreshedUrl);
  assert.equal(playedCandidates[0].opts.preservePlaybackState, true);
  assert.equal(playedCandidates[0].opts.recoveryPositionSeconds, 2450);
  assert.equal(screenOk.sourcesError, null);
  assert.equal(startupErrors, 0);
  assert.equal(
    proxyObservationCancellations,
    1,
    "fatal mid-playback error must stop the old proxy redirect observation before refreshing"
  );

  // Case 3b: refresh finds no fresh URL -> falls back to mid-playback sourcesError (NOT showStartupError).
  addonStreamsResult = [
    { streams: [{ name: "4K Remux", addonName: "DebridAddon", url: expiringUrl }] }
  ];
  const screenFail = buildScreen();
  const handlersFail = createEventHandlers.call(screenFail, { error: null }, () => true);
  await handlersFail.onError({
    detail: {
      playbackEngine: "tizen-avplay",
      mediaErrorCode: 2,
      avplayError: "PLAYER_ERROR_CONNECTION_FAILED"
    }
  });
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(startupErrors, 0, "failed mid-playback refresh must NOT open startup error screen");
  assert.match(String(screenFail.sourcesError || ""), /Network error/);
  assert.equal(renderedSourcesPanel, 1);

  // Case 3c: switching source while the async refresh is in flight must not hijack the new playback.
  const playedBeforeStaleRefresh = playedCandidates.length;
  const screenStale = buildScreen();
  const handlersStale = createEventHandlers.call(screenStale, { error: null }, () => true);
  const pendingStaleError = handlersStale.onError({
    detail: {
      playbackEngine: "tizen-avplay",
      mediaErrorCode: 2,
      avplayError: "PLAYER_ERROR_CONNECTION_FAILED"
    }
  });
  screenStale.activePlaybackUrl = "https://cdn.example.com/other-source.mkv";
  await pendingStaleError;
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(
    playedCandidates.length,
    playedBeforeStaleRefresh,
    "stale refresh must not play the old source"
  );
  assert.equal(
    screenStale.sourcesError,
    null,
    "stale refresh failure must not touch the new source error state"
  );
});

test("4a. AVPlay cancels proxy redirect observation on onPrepareError, post-start onerror, onstreamcompleted, and open throw", () => {
  const createMethods09 = loadModuleFactory(
    "js/core/player/playerControllerMethods-09-play-with-av-play.js",
    "createPlayerControllerMethods09",
    {
      internalsOverride: {
        Platform: { isTizen: () => true, isWebOS: () => false },
        logTizenAvPlayDebug() {},
        isTizenAvPlayDebugEnabled: () => false
      }
    }
  );

  function makeHarness({ openThrows = false } = {}) {
    let listener = null;
    let prepareErr = null;
    let cancelled = 0;
    const avplay = {
      open() {
        if (openThrows) throw new Error("PLAYER_ERROR_INVALID_URI");
      },
      setListener(l) {
        listener = l;
      },
      prepareAsync(_ok, err) {
        prepareErr = err;
      }
    };
    const controller = {
      playbackEngine: "tizen-avplay",
      avplayPlaybackStarted: false,
      cancelProxyRedirectObservation() {
        cancelled += 1;
      },
      canUseAvPlay: () => true,
      isUsingAvPlay: () => controller.playbackEngine === "tizen-avplay",
      getPlatformAvplayEngineName: () => "tizen-avplay",
      isPlaybackRequestActive: () => true,
      getAvPlay: () => avplay,
      teardownAvPlay() {},
      configureAvPlayForSource() {},
      configureAvPlayBuffering() {},
      setAvPlayDisplayRect() {},
      clearAvPlayPreparedPoll() {
        if (this.avplayPreparedPollTimer) {
          timers.clearTimeout(this.avplayPreparedPollTimer);
          this.avplayPreparedPollTimer = null;
        }
      },
      clearAvPlaySeekTimeout() {},
      stopAvPlayTickTimer() {},
      refreshAvPlayTimeline() {},
      closeNativeAvPlaySession() {},
      syncPlaybackKeepAwake() {},
      getLastAvPlayErrorDiagnostic: () => null,
      getAvPlayDiagnosticSnapshot: () => ({}),
      mapAvPlayErrorToMediaCode: () => 2,
      emitVideoEvent() {}
    };
    Object.assign(controller, createMethods09());
    return {
      controller,
      getListener: () => listener,
      getPrepareErr: () => prepareErr,
      getCancelled: () => cancelled
    };
  }

  // open() throws
  const hOpen = makeHarness({ openThrows: true });
  assert.equal(
    hOpen.controller.playWithAvPlay("http://127.0.0.1:2710/proxy/x", {}, null, 1),
    false
  );
  assert.equal(hOpen.getCancelled(), 1, "open throw cancels proxy redirect observation");
  assert.equal(hOpen.controller.cancelProxyRedirectObservation, null);

  // onPrepareError
  const hPrep = makeHarness();
  assert.equal(hPrep.controller.playWithAvPlay("http://127.0.0.1:2710/proxy/x", {}, null, 2), true);
  hPrep.getPrepareErr()("PLAYER_ERROR_CONNECTION_FAILED");
  assert.equal(hPrep.getCancelled(), 1, "onPrepareError cancels proxy redirect observation");
  assert.equal(hPrep.controller.cancelProxyRedirectObservation, null);

  // pre-start onerror must NOT cancel active startup observation; post-start onerror MUST cancel it
  const hErr = makeHarness();
  assert.equal(hErr.controller.playWithAvPlay("http://127.0.0.1:2710/proxy/x", {}, null, 3), true);
  hErr.getListener().onerror("PLAYER_ERROR_CONNECTION_FAILED");
  assert.equal(
    hErr.getCancelled(),
    0,
    "pre-start onerror leaves active startup observation intact"
  );
  hErr.controller.avplayPlaybackStarted = true;
  hErr.getListener().onerror("PLAYER_ERROR_CONNECTION_FAILED");
  assert.equal(hErr.getCancelled(), 1, "post-start onerror cancels proxy redirect observation");

  // onstreamcompleted
  const hEnd = makeHarness();
  assert.equal(hEnd.controller.playWithAvPlay("http://127.0.0.1:2710/proxy/x", {}, null, 4), true);
  hEnd.getListener().onstreamcompleted();
  assert.equal(hEnd.getCancelled(), 1, "onstreamcompleted cancels proxy redirect observation");
});

test("4b. Tizen local playback proxy patch sets Android-parity 15s upstream socket timeout", () => {
  const patchPlaybackProxy = require(
    path.join(repoRoot, "services/tizen/runtime/playback-proxy-patch.cjs")
  );
  const mediaHttpSource = fs.readFileSync(
    path.join(repoRoot, "services/tizen/runtime/media-http.cjs"),
    "utf8"
  );
  const patched = patchPlaybackProxy(mediaHttpSource);

  const extractFunctionSource = (source, name) => {
    const start = source.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `${name} present in patched media-http.cjs`);
    let depth = 0;
    for (let index = start; index < source.length; index += 1) {
      if (source[index] === "{") depth += 1;
      if (source[index] === "}") {
        depth -= 1;
        if (depth === 0) return source.slice(start, index + 1);
      }
    }
    throw new Error(`Unterminated ${name} in patched media-http.cjs`);
  };
  // Recent main wraps the upstream fetch in fetchHttp1 (HTTP/2 retry fallback);
  // older branches call fetchWithRedirects directly. Both must carry the timeout.
  const fetchFunctionName = patched.includes("function fetchHttp1(){")
    ? "fetchHttp1"
    : "fetchWithRedirects";
  const fetchFunctionSource = extractFunctionSource(patched, fetchFunctionName);
  const fetchCalls = [];
  const run = new Function(
    "url",
    "fetch",
    "dest",
    "req",
    "headers",
    "httpsAgent",
    "opts",
    "cfgOpts",
    "targetUrl",
    `${fetchFunctionSource}\nreturn ${fetchFunctionName}();`
  );
  const fakeHttpsAgent = { kind: "https-agent" };
  run(
    { format: (d) => d.href },
    async (targetUrl, init) => fetchCalls.push({ targetUrl, init }),
    { protocol: "https:", href: "https://cdn.example.com/movie.mkv" },
    { method: "GET" },
    {},
    fakeHttpsAgent,
    {},
    {},
    "https://cdn.example.com/movie.mkv"
  );
  run(
    { format: (d) => d.href },
    async (targetUrl, init) => fetchCalls.push({ targetUrl, init }),
    { protocol: "http:", href: "http://cdn.example.com/movie.mkv" },
    { method: "GET" },
    {},
    fakeHttpsAgent,
    {},
    {},
    "http://cdn.example.com/movie.mkv"
  );

  assert.equal(fetchCalls.length, 2);
  assert.equal(fetchCalls[0].init.timeout, 15000, "HTTPS upstream fetch must enforce 15s timeout");
  assert.equal(fetchCalls[0].init.agent, fakeHttpsAgent);
  assert.equal(fetchCalls[1].init.timeout, 15000, "HTTP upstream fetch must enforce 15s timeout");
  assert.equal(fetchCalls[1].init.agent, undefined);
});
