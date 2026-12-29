import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
if (!globalThis.window) {
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {}
  };
}

const badges = await import("./playerPlaybackBadges.js");
const { PlayerController } = await import("../../../core/player/playerController.js");
const { Environment } = await import("../../../platform/environment.js");
const { hdrBrightnessFactor } = await import("../../../core/player/hdrSubtitleStyle.js");
const { createPlayerScreenMethods75 } =
  await import("./playerScreenMethods-75-hdr-presentation.js");
const { createPlayerScreenMethods73 } = await import("./playerScreenMethods-73-cleanup.js");
const { createPlayerScreenMethods27 } =
  await import("./playerScreenMethods-27-bind-video-events.js");
const { createPlayerScreenMethods29 } =
  await import("./playerScreenMethods-29-sync-post-play-player-surface.js");
const { createPlayerScreenMethods30 } =
  await import("./playerScreenMethods-30-schedule-buffering-spinner-refresh.js");
const { createPlayerScreenMethods31 } =
  await import("./playerScreenMethods-31-seek-playback-seconds.js");
const { createPlayerScreenMethods34 } =
  await import("./playerScreenMethods-34-play-stream-by-url.js");
const { createPlayerScreenMethods36 } =
  await import("./playerScreenMethods-36-reset-playback-engine-validation.js");
const { initializePlayerMountState } = await import("./playerMountStateInitialization.js");
const { saveReusableStreamLink, cachedStreamLinkCandidate } =
  await import("../../../core/streams/streamLinkReuse.js");
const { StreamLinkCacheStore } = await import("../../../data/local/streamLinkCacheStore.js");
const { PlayerSettingsStore } = await import("../../../data/local/playerSettingsStore.js");

function createFakeEventTarget() {
  const listeners = new Map();
  return {
    videoWidth: 0,
    videoHeight: 0,
    readyState: 0,
    ended: false,
    paused: false,
    style: {
      setProperty() {},
      removeProperty() {},
      getPropertyValue() {
        return "";
      }
    },
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(handler);
    },
    removeEventListener(type, handler) {
      listeners.get(type)?.delete(handler);
    },
    dispatchEvent(event) {
      const type = typeof event === "string" ? event : event.type;
      const payload = typeof event === "string" ? { type } : event;
      for (const handler of Array.from(listeners.get(type) || [])) {
        handler(payload);
      }
    }
  };
}

function createFakeUiRoot() {
  const props = new Map();
  const classes = new Set();
  return {
    props,
    classes,
    style: {
      setProperty(k, v) {
        props.set(k, String(v));
      },
      removeProperty(k) {
        props.delete(k);
      },
      getPropertyValue(k) {
        return props.get(k) || "";
      }
    },
    classList: {
      add(...names) {
        for (const name of names) classes.add(name);
      },
      remove(...names) {
        for (const name of names) classes.delete(name);
      },
      toggle(name, force) {
        const next = force === undefined ? !classes.has(name) : Boolean(force);
        if (next) classes.add(name);
        else classes.delete(name);
        return next;
      },
      contains(name) {
        return classes.has(name);
      }
    }
  };
}

function createPlayerHarness({
  streamFilename = "Movie.2160p.HDR10.HEVC.mkv",
  streamUrl = "https://cdn.example.invalid/movie-hdr.mkv",
  hdrDimPlayerControls = true,
  hdrStyleEnabled = true,
  hdrBrightness = 40
} = {}) {
  const video = createFakeEventTarget();
  const uiRoot = createFakeUiRoot();
  const originals = {
    video: PlayerController.video,
    playbackEngine: PlayerController.playbackEngine,
    avplayUrl: PlayerController.avplayUrl,
    avplayActive: PlayerController.avplayActive,
    avplayReady: PlayerController.avplayReady,
    hlsInstance: PlayerController.hlsInstance,
    dashInstance: PlayerController.dashInstance,
    playbackTeardownPendingToken: PlayerController.playbackTeardownPendingToken,
    isUsingAvPlay: PlayerController.isUsingAvPlay,
    getAvPlay: PlayerController.getAvPlay,
    getAvPlayVideoDimensions: PlayerController.getAvPlayVideoDimensions,
    parseAvPlayExtraInfo: PlayerController.parseAvPlayExtraInfo,
    pickAvPlayExtraValue: PlayerController.pickAvPlayExtraValue,
    stop: PlayerController.stop,
    isTizen: Environment.isTizen,
    isWebOS: Environment.isWebOS
  };

  let avplayStreamInfo = [];
  let avplayDimensions = { width: 0, height: 0 };

  PlayerController.video = video;
  PlayerController.playbackEngine = "tizen-avplay";
  PlayerController.avplayUrl = streamUrl;
  PlayerController.avplayActive = false;
  PlayerController.avplayReady = false;
  PlayerController.hlsInstance = null;
  PlayerController.dashInstance = null;
  PlayerController.playbackTeardownPendingToken = 0;
  PlayerController.isUsingAvPlay = () =>
    String(PlayerController.playbackEngine || "").endsWith("avplay") &&
    Boolean(PlayerController.avplayActive);
  PlayerController.getAvPlay = () => ({
    getCurrentStreamInfo: () =>
      typeof avplayStreamInfo === "function" ? avplayStreamInfo() : avplayStreamInfo
  });
  PlayerController.getAvPlayVideoDimensions = () => avplayDimensions;
  PlayerController.parseAvPlayExtraInfo = (value) => value;
  PlayerController.pickAvPlayExtraValue = (source, keys) =>
    keys.map((key) => source?.[key]).find((value) => value !== undefined && value !== null);
  PlayerController.stop = () => {};
  Environment.isTizen = () => true;
  Environment.isWebOS = () => false;

  const eventsObserved = [];
  let applySubtitleCalls = 0;

  const screen = Object.assign(
    createPlayerScreenMethods75(),
    createPlayerScreenMethods73(),
    createPlayerScreenMethods27(),
    {
      playerMountToken: 1,
      activePlaybackUrl: streamUrl,
      currentStreamIndex: 0,
      streamCandidates: [{ id: "stream-1", url: streamUrl, filename: streamFilename }],
      manifestVariants: [],
      manifestMasterUrl: "",
      params: { filename: streamFilename },
      subtitleDialogVisible: false,
      subtitleStyleSettings: {
        hdrStyleEnabled,
        hdrTextColor: "#FFD700",
        hdrBrightness,
        hdrDimPlayerControls
      },
      videoListeners: [],
      embeddedAudioTracks: [],
      uiRefs: {
        root: uiRoot,
        htmlSubtitles: { classList: { toggle() {} } }
      },
      getCurrentStreamCandidate() {
        return this.streamCandidates[this.currentStreamIndex] || null;
      },
      isExternalFrameMode: () => false,
      isStartupErrorVisible: () => false,
      isSeekOverlaySuppressingControls: () => false,
      getPlaybackCurrentSeconds: () => 0,
      getPlaybackDurationSeconds: () => 3600,
      dismissPauseOverlay() {},
      updateLoadingVisibility() {},
      scheduleBufferingSpinnerRefresh() {},
      clearBufferingSpinnerTimer() {},
      setControlsVisible() {},
      schedulePlaybackStallGuard() {},
      clearPlaybackStallGuard() {},
      resetPlaybackEngineValidation() {},
      resetPostValidationRecoveryValidationWindow() {},
      beginPlaybackEngineValidation() {},
      completeSeekLoadingIfReady() {},
      markPlaybackProgress() {},
      refreshTrackDialogs() {},
      isActiveMountToken: () => false,
      applyAudioAmplification() {},
      applySubtitlePresentationSettings() {
        applySubtitleCalls += 1;
        eventsObserved.push({
          event: "applySubtitlePresentationSettings",
          isHdr: this.isCurrentPlaybackHdr(),
          hasDimClass: uiRoot.classList.contains("player-hdr-dim")
        });
      },
      applyAspectMode() {},
      attemptPendingPlaybackRestore() {},
      setLoadingLogoFillTarget() {},
      markPlaybackPresentedAfterAdvance() {
        return false;
      },
      scheduleLoadingCompletionCheck() {},
      resetControlsAutoHide() {},
      maybeShowParentalGuideOverlay() {},
      updateMediaSessionPlaybackState() {},
      updateMediaSessionPositionState() {},
      loadEmbeddedSubtitleTracks() {
        return Promise.resolve();
      },
      ensureTrackDataWarmup() {},
      schedulePauseOverlay() {},
      startTrackDiscoveryWindow() {},
      attemptSilentAudioRecovery() {},
      refreshSubtitleCueStyles: () => false,
      canDiscoverEmbeddedAudioTracks: () => false,
      hasAudioTracksAvailable: () => true,
      hasSubtitleTracksAvailable: () => true,
      isWebOsEngineFsEmbeddedTrackDiscoveryPending: () => false,
      clearTrackDiscoveryTimer() {},
      renderControlButtons() {},
      updateUiTick() {
        this.syncHdrPresentation();
      },
      closeStreamInfo() {},
      stopTrackingBeforeTeardown() {},
      leavePartyPlayback() {},
      unbindParty() {},
      cancelSourceLoad() {},
      resetNextEpisodeLaunchPresentation() {},
      resetStillWatchingPromptState() {},
      cancelTizenAvPlayConnectionRetryBudgetReset() {},
      clearPostPlayFocusTimer() {},
      clearPostPlayLongPressTimer() {},
      clearPostPlaySynopsisScrollAnimation() {},
      cancelPostPlayPlayerSurfaceAnimation() {},
      stopPostPlayTrailer() {},
      onPostPlayRecommendationStateChange() {},
      startPostPlayTrailer() {},
      clearPostPlaySummaryTransition() {},
      unbindVideoEvents() {
        for (const item of this.videoListeners || []) {
          item.target.removeEventListener(item.eventName, item.handler);
        }
        this.videoListeners = [];
      },
      unbindPlayerExitCleanup() {},
      releaseCurrentEngineFsStreamBestEffort() {},
      cancelSeekPreview() {},
      clearSubtitleDelayOverlayTimer() {},
      resetSubtitleAutoSyncState() {},
      resetAutomaticSubtitleSyncState() {},
      clearStartupAudioPreferenceRetry() {},
      clearWebOsEmbeddedTextSubtitleOverlay() {},
      clearHtmlSubtitleOverlay() {},
      destroyAssSubtitleRenderer() {},
      clearBitmapSubtitleOverlay() {},
      cancelScheduledSourcesPanelRender() {},
      stopLoadingLogoFillAnimation() {},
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
      getVideoTextTrackList: () => null,
      getVideoAudioTrackList: () => null
    }
  );

  screen.bindVideoEvents();

  return {
    screen,
    video,
    uiRoot,
    eventsObserved,
    getApplySubtitleCalls: () => applySubtitleCalls,
    setAvPlayStreamInfo: (next) => {
      avplayStreamInfo = next;
    },
    setAvPlayDimensions: (next) => {
      avplayDimensions = next;
    },
    restore() {
      screen.unbindVideoEvents();
      Object.assign(PlayerController, {
        video: originals.video,
        playbackEngine: originals.playbackEngine,
        avplayUrl: originals.avplayUrl,
        avplayActive: originals.avplayActive,
        avplayReady: originals.avplayReady,
        hlsInstance: originals.hlsInstance,
        dashInstance: originals.dashInstance,
        playbackTeardownPendingToken: originals.playbackTeardownPendingToken,
        isUsingAvPlay: originals.isUsingAvPlay,
        getAvPlay: originals.getAvPlay,
        getAvPlayVideoDimensions: originals.getAvPlayVideoDimensions,
        parseAvPlayExtraInfo: originals.parseAvPlayExtraInfo,
        pickAvPlayExtraValue: originals.pickAvPlayExtraValue,
        stop: originals.stop
      });
      Environment.isTizen = originals.isTizen;
      Environment.isWebOS = originals.isWebOS;
    }
  };
}

function withMockedNow(initialNow, fn) {
  let currentNow = initialNow;
  const originalNow = Date.now;
  Date.now = () => currentNow;
  const advance = (ms) => {
    currentNow += ms;
  };
  try {
    return fn({ advance, getNow: () => currentNow });
  } finally {
    Date.now = originalNow;
  }
}

test("(a) early waiting before avplayReady === true does not block HDR detection on loadedmetadata/canplay/playing/avplaytrackschanged", () => {
  for (const recoveryEvent of ["loadedmetadata", "canplay", "playing", "avplaytrackschanged"]) {
    withMockedNow(10000, ({ advance }) => {
      // Unlabeled filename: pre-ready waiting stays un-dimmed and must not stamp hdrPlaybackCheckedAt,
      // so decoder-reported HDR on the recovery event applies immediately.
      const harness = createPlayerHarness({
        streamFilename: "Movie.2160p.HEVC.mkv"
      });
      try {
        // playWithAvPlay() emits waiting BEFORE avplayActive = true and BEFORE avplayReady = true.
        PlayerController.avplayActive = false;
        PlayerController.avplayReady = false;
        harness.video.dispatchEvent("waiting");
        assert.equal(
          harness.uiRoot.classList.contains("player-hdr-dim"),
          false,
          `${recoveryEvent}: unlabeled stream not dimmed during pre-ready waiting`
        );
        assert.equal(
          Number(harness.screen.hdrPlaybackCheckedAt || 0),
          0,
          `${recoveryEvent}: waiting must not stamp hdrPlaybackCheckedAt`
        );

        // 10 ms later (well below 250 ms), AVPlay becomes active & ready with HDR stream info.
        advance(10);
        PlayerController.avplayActive = true;
        PlayerController.avplayReady = true;
        harness.setAvPlayDimensions({ width: 3840, height: 2160 });
        harness.setAvPlayStreamInfo([
          { type: "VIDEO", extra_info: { codec: "HEVC", hdr_type: "HDR10" } }
        ]);

        harness.video.dispatchEvent(recoveryEvent);
        assert.equal(
          harness.uiRoot.classList.contains("player-hdr-dim"),
          true,
          `${recoveryEvent}: .player-hdr-dim must apply immediately after early waiting`
        );
        assert.equal(
          harness.uiRoot.style.getPropertyValue("--player-controls-brightness"),
          String(hdrBrightnessFactor(40)),
          `${recoveryEvent}: brightness factor must equal 0.58`
        );
      } finally {
        harness.restore();
      }
    });
  }
});

test("(a2) startup recheck cadence retries within ~250 ms (not locked out for 2500 ms) when HDR metadata arrives late", () => {
  withMockedNow(20000, ({ advance }) => {
    const harness = createPlayerHarness({
      streamFilename: "Movie.2160p.HEVC.mkv"
    });
    try {
      PlayerController.avplayActive = true;
      PlayerController.avplayReady = true;
      harness.setAvPlayDimensions({ width: 3840, height: 2160 });
      // Initial stream info has HEVC without hdr_type yet (and filename has no HDR tag).
      harness.setAvPlayStreamInfo([{ type: "VIDEO", extra_info: { codec: "HEVC" } }]);
      harness.screen.updateUiTick();
      assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), false);

      // 260 ms later, decoder populates hdr_type: "HDR10"; updateUiTick must detect it without waiting 2500 ms.
      advance(260);
      harness.setAvPlayStreamInfo([
        { type: "VIDEO", extra_info: { codec: "HEVC", hdr_type: "HDR10" } }
      ]);
      harness.screen.updateUiTick();
      assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), true);
    } finally {
      harness.restore();
    }
  });
});

test("(b) HDR-tagged streams stay undimmed at t=0 before AVPlay prepares and engage blackout + dim cleanly on onPrepared/loadedmetadata", () => {
  withMockedNow(30000, ({ advance }) => {
    const harness = createPlayerHarness({
      streamFilename: "Sample.2160p.DV.HEVC.mkv"
    });
    try {
      // Option 3: waiting before avplayActive/avplayReady stays at 100% SDR brightness
      // so the loading overlay never visibly darkens below SDR before HDR starts.
      PlayerController.avplayActive = false;
      PlayerController.avplayReady = false;
      harness.video.dispatchEvent("waiting");
      assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), false);
      assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), false);
      assert.equal(harness.uiRoot.style.getPropertyValue("--player-controls-brightness"), "1");
      assert.equal(harness.screen.currentPlaybackIsHdr, undefined);
      assert.equal(Number(harness.screen.hdrPlaybackCheckedAt || 0), 0);

      // onPrepared sets avplayActive/avplayReady, syncs track info, and emits loadedmetadata BEFORE playing.
      advance(20);
      PlayerController.avplayActive = true;
      PlayerController.avplayReady = true;
      harness.setAvPlayDimensions({ width: 3840, height: 2160 });
      harness.setAvPlayStreamInfo([{ type: "VIDEO", extra_info: { fourCC: "HEVC" } }]);
      harness.eventsObserved.length = 0;

      harness.video.dispatchEvent("loadedmetadata");
      // Before avplay.play(), pure-black curtain + dimming + subtitle style must engage together.
      assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), true);
      assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), true);
      assert.equal(
        harness.uiRoot.style.getPropertyValue("--player-controls-brightness"),
        String(hdrBrightnessFactor(40))
      );
      const subtitleApply = harness.eventsObserved.find(
        (item) => item.event === "applySubtitlePresentationSettings"
      );
      assert.ok(subtitleApply, "applySubtitlePresentationSettings should run on loadedmetadata");
      assert.equal(subtitleApply.isHdr, true);
      assert.equal(subtitleApply.hasDimClass, true);
    } finally {
      harness.restore();
    }
  });
});

test("(c) transient avplayUrl/proxy/variant reloads and missing stream info preserve .player-hdr-dim, while explicit SDR or source change removes it", () => {
  withMockedNow(40000, ({ advance }) => {
    const harness = createPlayerHarness();
    try {
      PlayerController.avplayActive = true;
      PlayerController.avplayReady = true;
      harness.setAvPlayDimensions({ width: 3840, height: 2160 });
      harness.setAvPlayStreamInfo([
        { type: "VIDEO", extra_info: { codec: "HEVC", hdr_type: "HDR10" } }
      ]);
      harness.video.dispatchEvent("loadedmetadata");
      assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), true);

      // (c1) Tizen DTS/TrueHD conversion reload: avplayUrl changes and avplayReady flips false + waiting.
      advance(50);
      PlayerController.avplayUrl = "http://127.0.0.1:2715/audio-transcode/media.mkv";
      PlayerController.avplayReady = false;
      harness.setAvPlayStreamInfo([]);
      harness.video.dispatchEvent("waiting");
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        true,
        "DTS transcode reload must keep .player-hdr-dim"
      );

      // (c2) Tizen local proxy switch with avplayActive = false transiently.
      advance(50);
      PlayerController.avplayUrl = "http://127.0.0.1:2710/proxy/stream.mkv";
      PlayerController.avplayActive = false;
      harness.screen.updateUiTick();
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        true,
        "local proxy reload must keep .player-hdr-dim"
      );

      // (c3) Transient empty or throwing getCurrentStreamInfo() even when avplayReady is true.
      advance(50);
      PlayerController.avplayActive = true;
      PlayerController.avplayReady = true;
      harness.setAvPlayStreamInfo([]);
      harness.video.dispatchEvent("avplaytrackschanged");
      harness.screen.updateUiTick();
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        true,
        "empty stream info must not drop .player-hdr-dim"
      );

      harness.setAvPlayStreamInfo(() => {
        throw new Error("transient avplay ipc error");
      });
      harness.screen.updateUiTick();
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        true,
        "throwing stream info must not drop .player-hdr-dim"
      );

      // (c4) HLS variant & ABR level switches: transient currentLevel === -1 keeps dim; explicit videoRange: "SDR" removes dim.
      PlayerController.playbackEngine = "hls.js";
      PlayerController.avplayActive = false;
      PlayerController.hlsInstance = {
        currentLevel: 0,
        levels: [
          { videoCodec: "hev1.2.4", videoRange: "PQ" },
          { videoCodec: "hev1.2.4", videoRange: "SDR" }
        ]
      };
      harness.screen.manifestMasterUrl = "https://cdn.example.invalid/master.m3u8";
      harness.screen.manifestVariants = [
        { uri: "https://cdn.example.invalid/variant-a.m3u8" },
        { uri: "https://cdn.example.invalid/variant-b.m3u8" }
      ];
      harness.screen.activePlaybackUrl = "https://cdn.example.invalid/master.m3u8";
      harness.screen.syncHdrPresentation({ recheck: true });
      assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), true);

      // Variant URI switch + transient currentLevel = -1
      advance(50);
      harness.screen.activePlaybackUrl = "https://cdn.example.invalid/variant-a.m3u8";
      PlayerController.hlsInstance.currentLevel = -1;
      harness.screen.updateUiTick();
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        true,
        "HLS variant reload must keep .player-hdr-dim"
      );

      // Explicit SDR level removes dim
      advance(50);
      PlayerController.hlsInstance.currentLevel = 1;
      harness.screen.updateUiTick();
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        false,
        "explicit HLS SDR level must remove .player-hdr-dim"
      );

      // (c5) Genuine source switch from HDR to a different SDR stream removes dim.
      PlayerController.hlsInstance.currentLevel = 0;
      harness.screen.syncHdrPresentation({ recheck: true });
      assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), true);

      advance(50);
      PlayerController.hlsInstance = null;
      PlayerController.playbackEngine = "tizen-avplay";
      PlayerController.avplayActive = true;
      PlayerController.avplayReady = true;
      harness.screen.currentStreamIndex = 1;
      harness.screen.streamCandidates.push({
        id: "stream-2",
        url: "https://cdn.example.invalid/movie-sdr.mkv",
        filename: "Movie.1080p.AVC.mkv"
      });
      harness.screen.activePlaybackUrl = "https://cdn.example.invalid/movie-sdr.mkv";
      PlayerController.avplayUrl = "https://cdn.example.invalid/movie-sdr.mkv";
      harness.setAvPlayStreamInfo([
        { type: "VIDEO", extra_info: { codec: "H264", hdr_type: "SDR" } }
      ]);
      harness.screen.updateUiTick();
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        false,
        "genuine SDR source switch must remove .player-hdr-dim"
      );
    } finally {
      harness.restore();
    }
  });
});

test("(d) initializePlayerMountState() and cleanup() reset all HDR presentation state between sessions", () => {
  const harness = createPlayerHarness();
  try {
    PlayerController.avplayActive = true;
    PlayerController.avplayReady = true;
    harness.setAvPlayDimensions({ width: 3840, height: 2160 });
    harness.setAvPlayStreamInfo([
      { type: "VIDEO", extra_info: { codec: "HEVC", hdr_type: "HDR10" } }
    ]);
    harness.video.dispatchEvent("loadedmetadata");

    assert.equal(harness.screen.currentPlaybackIsHdr, true);
    assert.ok(harness.screen.hdrPlaybackKey);
    assert.ok(harness.screen.hdrPlaybackCheckedAt > 0);
    assert.ok(harness.screen.hdrPresentationSignature);
    harness.screen.hdrAwaitingStreamStart = "starting";
    harness.screen.hdrAwaitingStreamStartToken = 5;
    harness.screen.streamCandidates = [];
    harness.screen.aspectModes = [];

    initializePlayerMountState.call(
      harness.screen,
      { itemType: "movie", videoId: "tt123" },
      "https://cdn.example.invalid/next-sdr.mkv"
    );
    assert.equal(harness.screen.currentPlaybackIsHdr, undefined);
    assert.equal(harness.screen.hdrPlaybackSourceKey, "");
    assert.equal(harness.screen.hdrPlaybackSourceUrl, "");
    assert.equal(harness.screen.hdrPlaybackKey, "");
    assert.equal(harness.screen.hdrPlaybackSourceSnapshot, null);
    assert.equal(harness.screen.hdrPlaybackSnapshot, null);
    assert.equal(harness.screen.hdrManifestVariantCache, null);
    assert.equal(harness.screen.hdrPlaybackFirstCheckedAt, 0);
    assert.equal(harness.screen.hdrPlaybackCheckedAt, 0);
    assert.equal(harness.screen.hdrAwaitingStreamStart, false);
    assert.equal(harness.screen.hdrAwaitingStreamStartToken, 0);
    assert.equal(harness.screen.hdrPresentationSignature, "");

    // Re-establish HDR state then invoke cleanup()
    harness.screen.activePlaybackUrl = "https://cdn.example.invalid/movie-hdr.mkv";
    harness.video.dispatchEvent("loadedmetadata");
    assert.equal(harness.screen.currentPlaybackIsHdr, true);
    harness.screen.hdrAwaitingStreamStart = "pending-bootstrap";
    harness.screen.hdrAwaitingStreamStartToken = 9;

    harness.screen.cleanup();
    assert.equal(harness.screen.currentPlaybackIsHdr, undefined);
    assert.equal(harness.screen.hdrPlaybackSourceKey, "");
    assert.equal(harness.screen.hdrPlaybackSourceUrl, "");
    assert.equal(harness.screen.hdrPlaybackKey, "");
    assert.equal(harness.screen.hdrPlaybackSourceSnapshot, null);
    assert.equal(harness.screen.hdrPlaybackSnapshot, null);
    assert.equal(harness.screen.hdrManifestVariantCache, null);
    assert.equal(harness.screen.hdrPlaybackFirstCheckedAt, 0);
    assert.equal(harness.screen.hdrPlaybackCheckedAt, 0);
    assert.equal(harness.screen.hdrAwaitingStreamStart, false);
    assert.equal(harness.screen.hdrAwaitingStreamStartToken, 0);
    assert.equal(harness.screen.hdrPresentationSignature, "");

    // Next session with an SDR stream (even reusing URL/index) must start un-dimmed.
    harness.screen.uiRefs = {
      root: createFakeUiRoot(),
      htmlSubtitles: { classList: { toggle() {} } }
    };
    harness.screen.activePlaybackUrl = "https://cdn.example.invalid/movie-hdr.mkv";
    harness.setAvPlayStreamInfo([
      { type: "VIDEO", extra_info: { codec: "H264", hdr_type: "SDR" } }
    ]);
    harness.screen.syncHdrPresentation({ recheck: true });
    assert.equal(harness.screen.currentPlaybackIsHdr, false);
    assert.equal(harness.screen.uiRefs.root.classList.contains("player-hdr-dim"), false);
  } finally {
    harness.restore();
  }
});

test("readPlaybackHdrStatus reports ready/confirmed flags accurately across AVPlay, HLS, DASH, and native video", () => {
  assert.equal(
    typeof badges.readPlaybackHdrStatus,
    "function",
    "readPlaybackHdrStatus must be exported"
  );

  assert.deepEqual(
    badges.readPlaybackHdrStatus(
      {},
      {
        playbackEngine: "tizen-avplay",
        isUsingAvPlay: () => false,
        avplayReady: false
      }
    ),
    { isHdr: false, confirmed: false, ready: false }
  );

  assert.deepEqual(
    badges.readPlaybackHdrStatus(
      {},
      {
        playbackEngine: "tizen-avplay",
        isUsingAvPlay: () => true,
        avplayReady: true,
        getAvPlay: () => ({
          getCurrentStreamInfo: () => [
            { type: "VIDEO", extra_info: { codec: "HEVC", hdr_type: "SDR" } }
          ]
        }),
        parseAvPlayExtraInfo: (v) => v,
        pickAvPlayExtraValue: (s, k) => k.map((x) => s[x]).find((v) => v != null)
      }
    ),
    { isHdr: false, confirmed: true, ready: true }
  );

  assert.deepEqual(
    badges.readPlaybackHdrStatus(
      {},
      {
        playbackEngine: "hls.js",
        hlsInstance: { currentLevel: -1, levels: [{ videoCodec: "hev1", videoRange: "PQ" }] }
      }
    ),
    { isHdr: false, confirmed: false, ready: false }
  );

  assert.deepEqual(
    badges.readPlaybackHdrStatus(
      {},
      {
        playbackEngine: "html5",
        video: { readyState: 4, videoWidth: 1920, videoHeight: 1080 }
      }
    ),
    { isHdr: false, confirmed: false, ready: true }
  );
});

test("(e) onLoadedMetadata applies .player-hdr-dim before attemptPendingPlaybackRestore triggers AVPlay resume seek", () => {
  withMockedNow(50000, () => {
    const harness = createPlayerHarness({
      streamFilename: "Mutiny.2160p.HDR10.HEVC.mkv"
    });
    let restoredCalled = false;
    let dimDuringRestore = false;
    harness.screen.attemptPendingPlaybackRestore = () => {
      restoredCalled = true;
      dimDuringRestore = harness.uiRoot.classList.contains("player-hdr-dim");
      // Simulate seekAvPlayTo() clearing avplayReady and emitting waiting synchronously
      PlayerController.avplayReady = false;
      harness.video.dispatchEvent("waiting");
    };
    try {
      PlayerController.avplayActive = true;
      PlayerController.avplayReady = true;
      harness.setAvPlayDimensions({ width: 3840, height: 2160 });
      harness.setAvPlayStreamInfo([
        {
          type: "VIDEO",
          extra_info: { fourCC: "video/x-h265", Width: "3840", Height: "2160", Bit_rate: "0" }
        }
      ]);

      harness.video.dispatchEvent("loadedmetadata");
      assert.equal(restoredCalled, true);
      assert.equal(
        dimDuringRestore,
        true,
        ".player-hdr-dim must be applied before attemptPendingPlaybackRestore seeks"
      );
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        true,
        ".player-hdr-dim must remain active across resume-seek waiting"
      );

      PlayerController.avplayReady = true;
      harness.video.dispatchEvent("playing");
      assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), true);
    } finally {
      harness.restore();
    }
  });
});

test("(f) metadata fallback recognizes title/description/cachedName/visualTags at onPrepared, stays SDR at t=0, and un-dims on decoder SDR", () => {
  const harness = createPlayerHarness({
    streamFilename: "",
    streamUrl: "https://storage.torbox.app/v1/api/torrents/requestdl?token=abc"
  });
  try {
    // (f1) Stream URL has no extension and raw.name has no HDR, but description/title/cachedName carries HDR10+
    harness.screen.streamCandidates = [
      {
        id: "tb-hdr",
        url: "https://storage.torbox.app/v1/api/torrents/requestdl?token=abc",
        name: "[TB+] 4K",
        description: "Movie.2025.2160p.WEB-DL.HDR10+.HEVC-GRP.mkv",
        raw: { name: "[TB+] 4K", description: "Movie.2025.2160p.WEB-DL.HDR10+.HEVC-GRP.mkv" }
      }
    ];
    harness.screen.params = {};
    PlayerController.avplayActive = false;
    PlayerController.avplayReady = false;
    harness.screen.syncHdrPresentation();
    assert.equal(
      harness.uiRoot.classList.contains("player-hdr-dim"),
      false,
      "must stay un-dimmed during t=0 buffering before AVPlay prepares"
    );

    // Once onPrepared sets avplayReady = true before decoder stream info populates, metadata fallback arms curtain + dim.
    PlayerController.avplayActive = true;
    PlayerController.avplayReady = true;
    harness.screen.syncHdrPresentation();
    assert.equal(
      harness.uiRoot.classList.contains("player-hdr-dim"),
      true,
      "HDR10+ in stream description must dim on avplayReady before play()"
    );
    assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), true);

    // (f2) Mislabeled HDR stream confirmed SDR by decoder cleanly removes dim and blackout curtain
    harness.setAvPlayStreamInfo([
      { type: "VIDEO", extra_info: { codec: "HEVC", hdr_type: "SDR" } }
    ]);
    harness.video.dispatchEvent("loadedmetadata");
    assert.equal(
      harness.uiRoot.classList.contains("player-hdr-dim"),
      false,
      "explicit decoder SDR must clear metadata dim"
    );
    assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), false);

    // (f3) Tone-mapped, HDRip, and H.264/x264-only candidates must NOT pre-dim
    for (const nonHdrName of [
      "Movie.2160p.HDR-to-SDR.HEVC.mkv",
      "Movie.2160p.HDR2SDR.HEVC.mkv",
      "Movie.1080p.HDRip.mkv",
      "Movie.1080p.HDR.x264.mkv",
      "Movie.1080p.AVC.mkv"
    ]) {
      assert.equal(
        badges.readStreamMetadataHdrHint({
          getCurrentStreamCandidate: () => ({ filename: nonHdrName })
        }),
        false,
        `${nonHdrName} must not trigger metadata HDR pre-dim`
      );
    }

    // (f4) visualTags / parsed.hdr / debridCacheStatus.cachedName trigger pre-dim
    assert.equal(
      badges.readStreamMetadataHdrHint({
        getCurrentStreamCandidate: () => ({
          streamPresentation: { visualTags: ["HDR10"] }
        })
      }),
      true
    );
    assert.equal(
      badges.readStreamMetadataHdrHint({
        getCurrentStreamCandidate: () => ({
          debridCacheStatus: { cachedName: "Show.S01E01.2160p.Dolby.Vision.HEVC.mkv" }
        })
      }),
      true
    );
  } finally {
    harness.restore();
  }
});

test("(g) AVPlay getTotalTrackInfo fallback and extended HDR/codec extra_info keys detect HDR immediately", () => {
  // getCurrentStreamInfo returns [] in READY state while getTotalTrackInfo already exposes VIDEO.
  assert.deepEqual(
    badges.readPlaybackHdrStatus(
      { getCurrentStreamCandidate: () => ({ filename: "Film.2160p.HDR10.HEVC.mkv" }) },
      {
        playbackEngine: "tizen-avplay",
        isUsingAvPlay: () => true,
        avplayReady: true,
        getAvPlay: () => ({
          getCurrentStreamInfo: () => [],
          getTotalTrackInfo: () => [
            { type: "VIDEO", extra_info: { fourcc: "video/x-h265", Width: "3840", Height: "2160" } }
          ]
        }),
        parseAvPlayExtraInfo: (v) => v,
        pickAvPlayExtraValue: (s, k) => k.map((x) => s?.[x]).find((v) => v != null)
      }
    ),
    { isHdr: true, confirmed: true, ready: true }
  );

  // Extended AVPlay HDR strings (HDR10+, PQ, smpte2084, ARIB-STD-B67, DOLBY_VISION)
  for (const extra of [
    { codec: "HEVC", hdr_type: "HDR10+" },
    { codec: "HEVC", hdr_format: "PQ" },
    { codec: "HEVC", transfer: "smpte2084" },
    { codec: "HEVC", color_transfer: "ARIB-STD-B67" },
    { codec: "HEVC", hdr_info: "DOLBY_VISION" }
  ]) {
    const status = badges.readPlaybackHdrStatus(
      { getCurrentStreamCandidate: () => ({ filename: "Untitled.mkv" }) },
      {
        playbackEngine: "tizen-avplay",
        isUsingAvPlay: () => true,
        avplayReady: true,
        getAvPlay: () => ({
          getCurrentStreamInfo: () => [{ type: "VIDEO", extra_info: extra }]
        }),
        parseAvPlayExtraInfo: (v) => v,
        pickAvPlayExtraValue: (s, k) => k.map((x) => s?.[x]).find((v) => v != null)
      }
    );
    assert.deepEqual(
      status,
      { isHdr: true, confirmed: true, ready: true },
      `expected HDR for ${JSON.stringify(extra)}`
    );
  }
});

test("(h) startPreparedAvPlayPlayback defers avplay.play() behind double-rAF paint barrier when .player-hdr-dim just engaged, and starts immediately once painted", () => {
  const rafQueue = [];
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancelRaf = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (cb) => {
    rafQueue.push(cb);
    return rafQueue.length;
  };
  globalThis.cancelAnimationFrame = () => {};

  let playCalls = 0;
  const harness = createPlayerHarness({
    streamFilename: "Unlabeled.2160p.HEVC.mkv"
  });
  const originalPlayRequestToken = PlayerController.playRequestToken;
  const originalAvPlayTick = PlayerController.startAvPlayTickTimer;
  const originalReapplyRate = PlayerController.reapplyAvPlayPlaybackRate;
  const originalReapplyRect = PlayerController.reapplyTizenAvPlayDisplayRect;
  const originalKeepAwake = PlayerController.syncPlaybackKeepAwake;
  const originalSelectPendingAudio = PlayerController.selectPendingAvPlayAudioTrackBeforeStart;
  const originalEmit = PlayerController.emitVideoEvent;

  try {
    PlayerController.playRequestToken = 42;
    PlayerController.avplayActive = true;
    PlayerController.avplayReady = true;
    PlayerController.avplaySeekInFlight = false;
    PlayerController.startupAudioGateActive = false;
    PlayerController.startAvPlayTickTimer = () => {};
    PlayerController.reapplyAvPlayPlaybackRate = () => {};
    PlayerController.reapplyTizenAvPlayDisplayRect = () => {};
    PlayerController.syncPlaybackKeepAwake = () => {};
    PlayerController.selectPendingAvPlayAudioTrackBeforeStart = () => false;
    PlayerController.emitVideoEvent = () => {};
    PlayerController.getAvPlay = () => ({
      getCurrentStreamInfo: () => [
        { type: "VIDEO", extra_info: { codec: "HEVC", hdr_type: "HDR10" } }
      ],
      play: () => {
        playCalls += 1;
      }
    });

    // Unlabeled HDR stream: loadedmetadata flips .player-hdr-dim false -> true and arms paint barrier.
    harness.video.dispatchEvent("loadedmetadata");
    assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), true);
    assert.equal(PlayerController.hdrDimPaintPending, true);

    // Calling startPreparedAvPlayPlayback synchronously inside onPrepared must NOT call avplay.play() yet.
    PlayerController.startPreparedAvPlayPlayback({ syncTracks: true });
    assert.equal(playCalls, 0, "avplay.play() must wait until .player-hdr-dim has been painted");
    assert.equal(rafQueue.length, 1);

    // First rAF schedules second rAF (still before swap); play must still wait.
    rafQueue.shift()();
    assert.equal(playCalls, 0);
    assert.equal(rafQueue.length, 1);

    // Second rAF commits the dimmed paint and starts avplay.play().
    rafQueue.shift()();
    assert.equal(PlayerController.hdrDimPaintPending, false);
    assert.equal(playCalls, 1, "avplay.play() must run immediately after dim paint commits");

    // Once already dimmed & painted, a subsequent startPreparedAvPlayPlayback runs synchronously (0ms delay).
    PlayerController.startPreparedAvPlayPlayback({ syncTracks: false });
    assert.equal(playCalls, 2);
  } finally {
    PlayerController.clearHdrDimPaintPending?.();
    PlayerController.playRequestToken = originalPlayRequestToken;
    PlayerController.startAvPlayTickTimer = originalAvPlayTick;
    PlayerController.reapplyAvPlayPlaybackRate = originalReapplyRate;
    PlayerController.reapplyTizenAvPlayDisplayRect = originalReapplyRect;
    PlayerController.syncPlaybackKeepAwake = originalKeepAwake;
    PlayerController.selectPendingAvPlayAudioTrackBeforeStart = originalSelectPendingAudio;
    PlayerController.emitVideoEvent = originalEmit;
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCancelRaf;
    harness.restore();
  }
});

test("(i) pause() and teardownAvPlay() cancel any queued avplayStartAfterHdrDimPaint so stopped/paused sessions never auto-play", () => {
  const rafQueue = [];
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancelRaf = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (cb) => {
    rafQueue.push(cb);
    return rafQueue.length;
  };
  globalThis.cancelAnimationFrame = () => {};

  let playCalls = 0;
  const harness = createPlayerHarness({
    streamFilename: "Unlabeled.2160p.HEVC.mkv"
  });
  const originalPlayRequestToken = PlayerController.playRequestToken;
  const originalAvPlayTick = PlayerController.startAvPlayTickTimer;
  const originalReapplyRate = PlayerController.reapplyAvPlayPlaybackRate;
  const originalReapplyRect = PlayerController.reapplyTizenAvPlayDisplayRect;
  const originalKeepAwake = PlayerController.syncPlaybackKeepAwake;
  const originalSelectPendingAudio = PlayerController.selectPendingAvPlayAudioTrackBeforeStart;
  const originalEmit = PlayerController.emitVideoEvent;

  try {
    PlayerController.playRequestToken = 77;
    PlayerController.avplayActive = true;
    PlayerController.avplayReady = true;
    PlayerController.avplaySeekInFlight = false;
    PlayerController.startupAudioGateActive = false;
    PlayerController.startAvPlayTickTimer = () => {};
    PlayerController.reapplyAvPlayPlaybackRate = () => {};
    PlayerController.reapplyTizenAvPlayDisplayRect = () => {};
    PlayerController.syncPlaybackKeepAwake = () => {};
    PlayerController.selectPendingAvPlayAudioTrackBeforeStart = () => false;
    PlayerController.emitVideoEvent = () => {};
    PlayerController.getAvPlay = () => ({
      getCurrentStreamInfo: () => [
        { type: "VIDEO", extra_info: { codec: "HEVC", hdr_type: "HDR10" } }
      ],
      play: () => {
        playCalls += 1;
      },
      pause: () => {}
    });

    harness.video.dispatchEvent("loadedmetadata");
    PlayerController.startPreparedAvPlayPlayback({ syncTracks: true });
    assert.equal(playCalls, 0);

    // User pauses before rAF commits -> queued start must be cancelled.
    PlayerController.pause();
    while (rafQueue.length) {
      rafQueue.shift()();
    }
    assert.equal(playCalls, 0, "pause() must cancel queued post-paint avplay.play()");
  } finally {
    PlayerController.clearHdrDimPaintPending?.();
    PlayerController.playRequestToken = originalPlayRequestToken;
    PlayerController.startAvPlayTickTimer = originalAvPlayTick;
    PlayerController.reapplyAvPlayPlaybackRate = originalReapplyRate;
    PlayerController.reapplyTizenAvPlayDisplayRect = originalReapplyRect;
    PlayerController.syncPlaybackKeepAwake = originalKeepAwake;
    PlayerController.selectPendingAvPlayAudioTrackBeforeStart = originalSelectPendingAudio;
    PlayerController.emitVideoEvent = originalEmit;
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCancelRaf;
    harness.restore();
  }
});

test("(j) currentStreamIndex change on same activePlaybackUrl (streamredirect) preserves active .player-hdr-dim", () => {
  const harness = createPlayerHarness({
    streamFilename: "Movie.2160p.HDR10.HEVC.mkv",
    streamUrl: "https://cdn.example.invalid/redirect-stream"
  });
  try {
    harness.screen.streamCandidates.push({
      id: "stream-2",
      url: "https://cdn.example.invalid/resolved-target.mkv",
      filename: "Movie.2160p.HDR10.HEVC.mkv"
    });
    PlayerController.avplayActive = true;
    PlayerController.avplayReady = true;
    harness.setAvPlayStreamInfo([
      { type: "VIDEO", extra_info: { codec: "HEVC", hdr_type: "HDR10" } }
    ]);
    harness.video.dispatchEvent("loadedmetadata");
    assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), true);

    // Simulate streamredirect updating currentStreamIndex while avplayReady is transiently false.
    harness.screen.currentStreamIndex = 1;
    PlayerController.avplayReady = false;
    harness.setAvPlayStreamInfo([]);
    harness.screen.syncHdrPresentation({ recheck: true });
    assert.equal(
      harness.uiRoot.classList.contains("player-hdr-dim"),
      true,
      "streamredirect updating currentStreamIndex on same activePlaybackUrl must keep .player-hdr-dim"
    );
  } finally {
    harness.restore();
  }
});

test("(k) AVPlay color_transfer ISO codes, uninitialized sentinels, merged total track info, and bare DV FourCC", () => {
  const hdrScreen = {
    getCurrentStreamCandidate: () => ({ filename: "Movie.2025.2160p.HDR10.HEVC.mkv" })
  };
  const unlabeledScreen = {
    getCurrentStreamCandidate: () => ({ filename: "stream.mkv" })
  };
  const makeController = (currentStreams, totalStreams = []) => ({
    playbackEngine: "tizen-avplay",
    avplayReady: true,
    isUsingAvPlay: () => true,
    getAvPlay: () => ({
      getCurrentStreamInfo: () => currentStreams,
      getTotalTrackInfo: () => totalStreams
    }),
    getAvPlayVideoDimensions: () => ({ width: 3840, height: 2160 }),
    parseAvPlayExtraInfo: (v) => v,
    pickAvPlayExtraValue: (s, k) =>
      k.map((x) => s?.[x]).find((v) => v != null && String(v).trim() !== "")
  });

  // ISO color_transfer: 1 = BT.709 (SDR, must NOT falsely dim), 16 = PQ (HDR10), 18 = HLG.
  assert.deepEqual(
    badges.readPlaybackHdrStatus(
      unlabeledScreen,
      makeController([{ type: "VIDEO", extra_info: { codec: "HEVC", color_transfer: "1" } }])
    ),
    { isHdr: false, confirmed: true, ready: true },
    "color_transfer=1 (BT.709) must be treated as SDR, never HDR"
  );
  assert.deepEqual(
    badges.readPlaybackHdrStatus(
      unlabeledScreen,
      makeController([{ type: "VIDEO", extra_info: { codec: "HEVC", color_transfer: "16" } }])
    ),
    { isHdr: true, confirmed: true, ready: true },
    "color_transfer=16 (SMPTE 2084 PQ) must detect HDR10"
  );
  assert.deepEqual(
    badges.readPlaybackHdrStatus(
      unlabeledScreen,
      makeController([{ type: "VIDEO", extra_info: { codec: "HEVC", color_transfer: "18" } }])
    ),
    { isHdr: true, confirmed: true, ready: true },
    "color_transfer=18 (ARIB STD-B67) must detect HLG"
  );

  // Uninitialized READY-state sentinels (NONE / 0 / false) must NOT override HDR metadata and un-dim the UI.
  for (const extra of [
    { codec: "HEVC", hdr_type: "NONE" },
    { codec: "HEVC", hdr: "0" },
    { codec: "HEVC", is_hdr: "0" },
    { codec: "HEVC", is_hdr: "false" },
    { codec: "HEVC", color_transfer: "0" }
  ]) {
    assert.deepEqual(
      badges.readPlaybackHdrStatus(
        hdrScreen,
        makeController([{ type: "VIDEO", extra_info: extra }])
      ),
      { isHdr: true, confirmed: true, ready: true },
      `sentinel ${JSON.stringify(extra)} must not override HDR metadata into explicit SDR`
    );
  }

  // Merging getCurrentStreamInfo (codec only) with getTotalTrackInfo (HDR info) on an unlabeled stream.
  assert.deepEqual(
    badges.readPlaybackHdrStatus(
      unlabeledScreen,
      makeController(
        [{ type: "VIDEO", extra_info: { fourCC: "HEVC", Width: "3840", Height: "2160" } }],
        [{ type: "VIDEO", extra_info: { fourCC: "HEVC", hdr_type: "HDR10_PLUS" } }]
      )
    ),
    { isHdr: true, confirmed: true, ready: true },
    "totalTrackInfo HDR metadata must be merged when currentStreamInfo only exposes fourCC"
  );

  // Bare 4-char AVPlay Dolby Vision FourCC (no trailing .05.06) on an unlabeled stream.
  for (const fourCC of ["dvh1", "dvhe", "dva1", "dvav", "dav1"]) {
    assert.deepEqual(
      badges.readPlaybackHdrStatus(
        unlabeledScreen,
        makeController([{ type: "VIDEO", extra_info: { fourCC } }])
      ),
      { isHdr: true, confirmed: true, ready: true },
      `bare FourCC ${fourCC} must detect Dolby Vision HDR`
    );
  }
});

test("(l) native <video> keeps HDR10 streams undimmed at frame 0 and arms blackout + dim on loadedmetadata", () => {
  for (const filename of [
    "Movie.2025.2160p.WEB-DL.HDR10.x265-GRP.mkv",
    "Movie.2025.2160p.WEB-DL.HDR10.DDP5.1.Atmos.mkv"
  ]) {
    const harness = createPlayerHarness({
      streamFilename: filename,
      streamUrl: `https://cdn.example.invalid/${filename}`
    });
    try {
      PlayerController.playbackEngine = "native-file";
      PlayerController.avplayActive = false;
      PlayerController.avplayReady = false;
      harness.video.readyState = 0;
      harness.video.videoWidth = 0;
      harness.video.videoHeight = 0;

      // Frame 0 before metadata arrives stays at 100% SDR brightness.
      harness.screen.syncHdrPresentation();
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        false,
        `${filename}: stays un-dimmed before loadedmetadata`
      );
      assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), false);

      // loadedmetadata on native <video> engages blackout curtain + .player-hdr-dim.
      harness.video.readyState = 1;
      harness.video.videoWidth = 3840;
      harness.video.videoHeight = 2160;
      harness.video.dispatchEvent("loadedmetadata");
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        true,
        `${filename}: dimmed with blackout on native <video> loadedmetadata`
      );
      assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), true);
    } finally {
      harness.restore();
    }
  }
});

test("(m) percent-encoded URLs, Dolby-Vision hyphens, double-wrapped raw.raw, quality, and bingeGroup trigger HDR detection on avplayReady", () => {
  const cases = [
    {
      label: "percent-encoded URL",
      activePlaybackUrl:
        "https://cdn.example.invalid/d/Dune%20Part%20Two%202160p%20HDR10%20HEVC.mkv",
      candidate: {
        id: "s1",
        url: "https://cdn.example.invalid/d/Dune%20Part%20Two%202160p%20HDR10%20HEVC.mkv"
      }
    },
    {
      label: "hyphenated Dolby-Vision",
      activePlaybackUrl: "https://cdn.example.invalid/stream",
      candidate: { id: "s2", title: "Movie 2025 2160p Dolby-Vision HEVC" }
    },
    {
      label: "double-wrapped raw.raw.behaviorHints.bingeGroup",
      activePlaybackUrl: "https://cdn.example.invalid/stream",
      candidate: {
        id: "s3",
        title: "4K Stream",
        raw: { raw: { behaviorHints: { bingeGroup: "torrentio|4k|HDR10|HEVC" } } }
      }
    },
    {
      label: "stream.quality",
      activePlaybackUrl: "https://cdn.example.invalid/stream",
      candidate: { id: "s4", title: "Stream", quality: "2160p HDR10+" }
    }
  ];

  for (const item of cases) {
    const harness = createPlayerHarness({
      streamFilename: "",
      streamUrl: item.activePlaybackUrl
    });
    try {
      harness.screen.streamCandidates = [item.candidate];
      harness.screen.params = {};
      PlayerController.avplayActive = false;
      PlayerController.avplayReady = false;
      harness.screen.syncHdrPresentation();
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        false,
        `${item.label}: stays un-dimmed at t=0`
      );
      PlayerController.avplayReady = true;
      harness.screen.syncHdrPresentation();
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        true,
        `${item.label}: must dim + arm blackout on avplayReady`
      );
      assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), true);
    } finally {
      harness.restore();
    }
  }
});

test("(n) PlayerController.stop() clears hdrDimPaintPending so stopped sessions leave no dangling paint barrier", () => {
  const cancelledRafs = [];
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancelRaf = globalThis.cancelAnimationFrame;
  const realStop = PlayerController.stop;
  let rafId = 10;
  globalThis.requestAnimationFrame = () => {
    rafId += 1;
    return rafId;
  };
  globalThis.cancelAnimationFrame = (id) => {
    cancelledRafs.push(id);
  };

  const harness = createPlayerHarness({
    streamFilename: "Movie.2025.2160p.HDR10.HEVC.mkv"
  });
  const originalPlaybackSessionActive = PlayerController.playbackSessionActive;
  try {
    PlayerController.stop = realStop;
    PlayerController.playbackSessionActive = false;
    PlayerController.markHdrDimPaintPending();
    assert.equal(PlayerController.hdrDimPaintPending, true);
    PlayerController.stop({ flushProgress: false });
    assert.equal(
      PlayerController.hdrDimPaintPending,
      false,
      "stop() must clear hdrDimPaintPending"
    );
    assert.equal(
      PlayerController.avplayStartAfterHdrDimPaint,
      null,
      "stop() must clear queued start"
    );
    assert.equal(cancelledRafs.length, 1, "stop() must cancel the pending rAF");
  } finally {
    PlayerController.playbackSessionActive = originalPlaybackSessionActive;
    PlayerController.clearHdrDimPaintPending?.();
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCancelRaf;
    harness.restore();
  }
});

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function attachPlayStreamByUrlHarness(
  harness,
  { bootstrapDeferred = null, startPlayback = null } = {}
) {
  const { screen } = harness;
  Object.assign(screen, createPlayerScreenMethods34(), {
    silentAudioFallbackAttempts: new Set(),
    silentAudioFallbackCount: 0,
    currentEngineFsStream: null,
    isActiveMountToken(token) {
      return token == null || Number(token) === Number(this.playerMountToken || 0);
    },
    getStreamCandidateByUrl(url) {
      const normalized = String(url || "").trim();
      return (this.streamCandidates || []).find((entry) => entry.url === normalized) || null;
    },
    shouldPreserveWebOsTrackSelections: () => false,
    getPlaybackSourceContext: () => null,
    getEngineFsStateForStream: () => null,
    isCurrentSourceLikelyMkv: () => false,
    isCurrentSourceLikelyHls: () => false,
    isSameEngineFsState: () => true,
    clearStartupError() {},
    enableStartupAudioGate() {},
    closeSourcesPanel() {},
    resetLivePlaybackState() {},
    fetchSkipIntervals: () => Promise.resolve(),
    stopEngineFsKeepAlive() {},
    prefetchTizenEmbeddedAudioTracks() {},
    buildPlaybackContext: () => ({}),
    startPlayerControllerPlayback:
      startPlayback ||
      (async () => {
        PlayerController.avplayReady = false;
      }),
    loadSubtitles() {},
    waitForInitialEmbeddedTrackBootstrap: () =>
      bootstrapDeferred ? bootstrapDeferred.promise : Promise.resolve(),
    updateModalBackdrop() {},
    renderSubtitleDialog() {},
    renderAudioDialog() {},
    renderSpeedDialog() {},
    loadManifestTrackDataForCurrentStream() {}
  });
}

test("(o) playStreamByUrl SDR -> HDR keeps SDR overlays undimmed until prepareAsync finishes, then arms blackout + dim", async () => {
  const sdrUrl = "https://cdn.example.invalid/movie-sdr.mkv";
  const hdrUrl = "https://cdn.example.invalid/movie-hdr.mkv";

  for (const mode of ["tizen-avplay", "native-file"]) {
    const harness = createPlayerHarness({
      streamFilename: "Movie.1080p.AVC.mkv",
      streamUrl: sdrUrl
    });
    const bootstrapDeferred = createDeferred();
    const startPlaybackDeferred = createDeferred();
    let startPlaybackCalls = 0;

    try {
      harness.screen.streamCandidates = [
        { id: "sdr-1", url: sdrUrl, filename: "Movie.1080p.AVC.mkv" },
        { id: "hdr-2", url: hdrUrl, filename: "Movie.2160p.HDR10.HEVC.mkv" }
      ];
      harness.screen.params = {};
      attachPlayStreamByUrlHarness(harness, {
        bootstrapDeferred,
        startPlayback: () => {
          startPlaybackCalls += 1;
          return startPlaybackDeferred.promise;
        }
      });

      // Establish active SDR playback in the controller.
      if (mode === "tizen-avplay") {
        PlayerController.playbackEngine = "tizen-avplay";
        PlayerController.avplayActive = true;
        PlayerController.avplayReady = true;
        PlayerController.avplayUrl = sdrUrl;
        harness.setAvPlayDimensions({ width: 1920, height: 1080 });
        harness.setAvPlayStreamInfo([
          { type: "VIDEO", extra_info: { codec: "H264", hdr_type: "SDR" } }
        ]);
      } else {
        PlayerController.playbackEngine = "native-file";
        PlayerController.avplayActive = false;
        PlayerController.avplayReady = false;
        harness.video.readyState = 4;
        harness.video.videoWidth = 1920;
        harness.video.videoHeight = 1080;
      }
      harness.video.dispatchEvent("loadedmetadata");
      assert.equal(harness.screen.currentPlaybackIsHdr, false, `${mode}: initial SDR confirmed`);
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        false,
        `${mode}: initial SDR not dimmed`
      );

      // Switch SDR -> HDR via playStreamByUrl while PlayerController still holds the old SDR stream.
      const playPromise = harness.screen.playStreamByUrl(hdrUrl, { mountToken: 1 });
      await Promise.resolve();

      assert.equal(
        startPlaybackCalls,
        0,
        `${mode}: still awaiting waitForInitialEmbeddedTrackBootstrap`
      );
      assert.equal(harness.screen.hdrAwaitingStreamStart, "pending-bootstrap");
      assert.equal(
        harness.screen.currentPlaybackIsHdr,
        undefined,
        `${mode}: must not latch old SDR stream as currentPlaybackIsHdr = false`
      );
      // Option 3: SDR overlays stay at 100% SDR brightness while buffering before TV switches to HDR.
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        false,
        `${mode}: HDR candidate must NOT pre-dim SDR UI at t=0 during bootstrap wait`
      );
      assert.equal(
        harness.uiRoot.style.getPropertyValue("--player-controls-brightness"),
        "1",
        `${mode}: brightness stays 1 during SDR bootstrap wait`
      );

      // updateUiTick() and stray old-stream playing/canplay events while bootstrap is pending stay undimmed.
      harness.screen.updateUiTick();
      harness.video.dispatchEvent("canplay");
      harness.video.dispatchEvent("playing");
      assert.equal(
        harness.screen.currentPlaybackIsHdr,
        undefined,
        `${mode}: ticks/stray events must not latch old SDR`
      );
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        false,
        `${mode}: stays at 100% SDR across updateUiTick`
      );

      // Finish bootstrap -> startPlayback() runs, but PlayerController.play() is still async before tearing down old SDR.
      bootstrapDeferred.resolve();
      await playPromise;

      assert.equal(startPlaybackCalls, 1, `${mode}: startPlayback invoked after bootstrap`);
      assert.equal(
        harness.screen.hdrAwaitingStreamStart,
        "starting",
        `${mode}: hdrAwaitingStreamStart stays armed until PlayerController.play() finishes teardown/start`
      );
      assert.equal(
        harness.screen.currentPlaybackIsHdr,
        undefined,
        `${mode}: synchronous updateUiTick after startPlayback must not read old SDR stream`
      );
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        false,
        `${mode}: remains at 100% SDR while play() prepares`
      );

      // Simulate PlayerController.play() tearing down old SDR stream and preparing the new HDR stream.
      if (mode === "tizen-avplay") {
        PlayerController.avplayReady = false;
        PlayerController.avplayUrl = hdrUrl;
        harness.setAvPlayStreamInfo([]);
      } else {
        harness.video.readyState = 0;
        harness.video.videoWidth = 0;
        harness.video.videoHeight = 0;
      }
      startPlaybackDeferred.resolve();
      await Promise.resolve();
      await Promise.resolve();

      assert.equal(
        harness.screen.hdrAwaitingStreamStart,
        false,
        `${mode}: cleared once startPlayback settles`
      );
      harness.screen.updateUiTick();
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        false,
        `${mode}: still stays at 100% SDR until AVPlay/decoder finishes prepare`
      );

      // New HDR stream reports metadata -> latches currentPlaybackIsHdr = true + arms blackout + dim simultaneously.
      if (mode === "tizen-avplay") {
        PlayerController.avplayReady = true;
        harness.setAvPlayDimensions({ width: 3840, height: 2160 });
        harness.setAvPlayStreamInfo([
          { type: "VIDEO", extra_info: { codec: "HEVC", hdr_type: "HDR10" } }
        ]);
      } else {
        harness.video.readyState = 1;
        harness.video.videoWidth = 3840;
        harness.video.videoHeight = 2160;
      }
      harness.video.dispatchEvent("loadedmetadata");
      assert.equal(harness.screen.currentPlaybackIsHdr, true, `${mode}: new HDR stream confirmed`);
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        true,
        `${mode}: dims cleanly once HDR stream prepares`
      );
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-transition-blackout"),
        true,
        `${mode}: arms pure-black HDR transition curtain`
      );
    } finally {
      harness.restore();
    }
  }
});

test("(p) playStreamByUrl HDR -> SDR clears dimming immediately and never latches stale HDR across bootstrap wait or async startPlayback", async () => {
  const hdrUrl = "https://cdn.example.invalid/movie-hdr.mkv";
  const sdrUrl = "https://cdn.example.invalid/movie-sdr.mkv";

  for (const mode of ["tizen-avplay", "native-file"]) {
    const harness = createPlayerHarness({
      streamFilename: "Movie.2160p.HDR10.HEVC.mkv",
      streamUrl: hdrUrl
    });
    const bootstrapDeferred = createDeferred();
    const startPlaybackDeferred = createDeferred();

    try {
      // For native-file use an unlabeled SDR filename to prove stale HDR does not stick even when SDR is unconfirmed.
      const sdrFilename = mode === "tizen-avplay" ? "Movie.1080p.AVC.mkv" : "Movie.1080p.mkv";
      harness.screen.streamCandidates = [
        { id: "hdr-1", url: hdrUrl, filename: "Movie.2160p.HDR10.HEVC.mkv" },
        { id: "sdr-2", url: sdrUrl, filename: sdrFilename }
      ];
      harness.screen.params = {};
      attachPlayStreamByUrlHarness(harness, {
        bootstrapDeferred,
        startPlayback: () => startPlaybackDeferred.promise
      });

      // Establish active HDR playback.
      if (mode === "tizen-avplay") {
        PlayerController.playbackEngine = "tizen-avplay";
        PlayerController.avplayActive = true;
        PlayerController.avplayReady = true;
        PlayerController.avplayUrl = hdrUrl;
        harness.setAvPlayDimensions({ width: 3840, height: 2160 });
        harness.setAvPlayStreamInfo([
          { type: "VIDEO", extra_info: { codec: "HEVC", hdr_type: "HDR10" } }
        ]);
      } else {
        PlayerController.playbackEngine = "native-file";
        PlayerController.avplayActive = false;
        PlayerController.avplayReady = false;
        harness.video.readyState = 4;
        harness.video.videoWidth = 3840;
        harness.video.videoHeight = 2160;
      }
      harness.video.dispatchEvent("loadedmetadata");
      assert.equal(harness.screen.currentPlaybackIsHdr, true, `${mode}: initial HDR confirmed`);
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        true,
        `${mode}: initial HDR dimmed`
      );

      // Switch HDR -> SDR via playStreamByUrl while PlayerController still holds the old HDR stream.
      const playPromise = harness.screen.playStreamByUrl(sdrUrl, { mountToken: 1 });
      await Promise.resolve();

      assert.equal(harness.screen.hdrAwaitingStreamStart, "pending-bootstrap");
      assert.equal(
        harness.screen.currentPlaybackIsHdr,
        undefined,
        `${mode}: must not latch old HDR stream as currentPlaybackIsHdr = true`
      );
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        false,
        `${mode}: SDR switch must remove .player-hdr-dim immediately`
      );
      assert.equal(harness.uiRoot.style.getPropertyValue("--player-controls-brightness"), "1");

      // updateUiTick() and stray old-stream events while bootstrap is pending must NOT re-apply stale HDR dimming.
      harness.screen.updateUiTick();
      harness.video.dispatchEvent("playing");
      assert.equal(harness.screen.currentPlaybackIsHdr, undefined);
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        false,
        `${mode}: stays un-dimmed across updateUiTick`
      );

      // Finish bootstrap -> startPlayback() still pending (old HDR stream not torn down yet).
      bootstrapDeferred.resolve();
      await playPromise;

      assert.equal(harness.screen.hdrAwaitingStreamStart, "starting");
      assert.equal(harness.screen.currentPlaybackIsHdr, undefined);
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        false,
        `${mode}: stays un-dimmed while play() is in flight`
      );

      // Tear down old HDR stream, resolve startPlayback(), then emit new SDR loadedmetadata.
      if (mode === "tizen-avplay") {
        PlayerController.avplayReady = false;
        PlayerController.avplayUrl = sdrUrl;
        harness.setAvPlayStreamInfo([]);
      } else {
        harness.video.readyState = 0;
        harness.video.videoWidth = 0;
        harness.video.videoHeight = 0;
      }
      startPlaybackDeferred.resolve();
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(harness.screen.hdrAwaitingStreamStart, false);

      if (mode === "tizen-avplay") {
        PlayerController.avplayReady = true;
        harness.setAvPlayDimensions({ width: 1920, height: 1080 });
        harness.setAvPlayStreamInfo([
          { type: "VIDEO", extra_info: { codec: "H264", hdr_type: "SDR" } }
        ]);
      } else {
        harness.video.readyState = 1;
        harness.video.videoWidth = 1920;
        harness.video.videoHeight = 1080;
      }
      harness.video.dispatchEvent("loadedmetadata");
      assert.equal(
        harness.screen.currentPlaybackIsHdr,
        false,
        `${mode}: new SDR stream settles as SDR`
      );
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        false,
        `${mode}: new SDR stream stays un-dimmed`
      );
    } finally {
      harness.restore();
    }
  }
});

test("(q) hdrAwaitingStreamStart clears on early mount-token return, overlapping switches, and defensive lifecycle events", async () => {
  const sdrUrl = "https://cdn.example.invalid/movie-sdr.mkv";
  const hdrUrl = "https://cdn.example.invalid/movie-hdr.mkv";
  const hdrUrl2 = "https://cdn.example.invalid/movie-hdr-2.mkv";

  // (q1) Early return during waitForInitialEmbeddedTrackBootstrap() clears hdrAwaitingStreamStart.
  {
    const harness = createPlayerHarness({
      streamFilename: "Movie.1080p.AVC.mkv",
      streamUrl: sdrUrl
    });
    const bootstrapDeferred = createDeferred();
    try {
      harness.screen.streamCandidates = [
        { id: "sdr-1", url: sdrUrl, filename: "Movie.1080p.AVC.mkv" },
        { id: "hdr-2", url: hdrUrl, filename: "Movie.2160p.HDR10.HEVC.mkv" }
      ];
      attachPlayStreamByUrlHarness(harness, { bootstrapDeferred });
      const playPromise = harness.screen.playStreamByUrl(hdrUrl, { mountToken: 1 });
      await Promise.resolve();
      assert.equal(harness.screen.hdrAwaitingStreamStart, "pending-bootstrap");

      // Invalidate mount token before bootstrap resolves -> early return at line 322.
      harness.screen.playerMountToken = 2;
      bootstrapDeferred.resolve();
      await playPromise;
      assert.equal(
        harness.screen.hdrAwaitingStreamStart,
        false,
        "early return must clear hdrAwaitingStreamStart"
      );
    } finally {
      harness.restore();
    }
  }

  // (q2) Settlement of a superseded startPlayback() must NOT clear a newer switch's hdrAwaitingStreamStart.
  {
    const harness = createPlayerHarness({
      streamFilename: "Movie.1080p.AVC.mkv",
      streamUrl: sdrUrl
    });
    const start1 = createDeferred();
    const start2 = createDeferred();
    let callCount = 0;
    try {
      harness.screen.streamCandidates = [
        { id: "sdr-1", url: sdrUrl, filename: "Movie.1080p.AVC.mkv" },
        { id: "hdr-1", url: hdrUrl, filename: "Movie.2160p.HDR10.HEVC.mkv" },
        { id: "hdr-2", url: hdrUrl2, filename: "Movie2.2160p.DV.HEVC.mkv" }
      ];
      attachPlayStreamByUrlHarness(harness, {
        startPlayback: () => {
          callCount += 1;
          return callCount === 1 ? start1.promise : start2.promise;
        }
      });

      await harness.screen.playStreamByUrl(hdrUrl, { mountToken: 1 });
      assert.equal(harness.screen.hdrAwaitingStreamStart, "starting");

      await harness.screen.playStreamByUrl(hdrUrl2, { mountToken: 1 });
      assert.equal(harness.screen.hdrAwaitingStreamStart, "starting");

      // First request settles while second is still starting -> must NOT clear second request's flag.
      start1.resolve();
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(
        harness.screen.hdrAwaitingStreamStart,
        "starting",
        "stale request settlement must not clear newer switch"
      );

      start2.resolve();
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(
        harness.screen.hdrAwaitingStreamStart,
        false,
        "active request settlement clears flag"
      );
    } finally {
      harness.restore();
    }
  }

  // (q3) Defensive clear on loadedmetadata / canplay / playing if new stream emits before startPlayback settles.
  for (const eventName of ["loadedmetadata", "canplay", "playing"]) {
    const harness = createPlayerHarness({
      streamFilename: "Unlabeled.2160p.HEVC.mkv",
      streamUrl: hdrUrl
    });
    try {
      PlayerController.avplayActive = true;
      PlayerController.avplayReady = true;
      harness.setAvPlayDimensions({ width: 3840, height: 2160 });
      harness.setAvPlayStreamInfo([
        { type: "VIDEO", extra_info: { codec: "HEVC", hdr_type: "HDR10" } }
      ]);
      harness.screen.hdrAwaitingStreamStart = "starting";

      harness.video.dispatchEvent(eventName);
      assert.equal(
        harness.screen.hdrAwaitingStreamStart,
        false,
        `${eventName} must defensively clear hdrAwaitingStreamStart`
      );
      assert.equal(
        harness.screen.currentPlaybackIsHdr,
        true,
        `${eventName} must detect HDR immediately after clearing`
      );
      assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), true);
    } finally {
      harness.restore();
    }
  }
});

test("(r) real PlayerController.play() guards outgoing AVPlay/HLS/native events until teardown completes and clears on sync prepare, error, or stop", async () => {
  const sdrUrl = "https://cdn.example.invalid/movie-sdr.mkv";
  const hdrUrl = "https://cdn.example.invalid/movie-hdr.mkv";
  const realPlay = PlayerController.play;
  const realStop = PlayerController.stop;

  for (const mode of ["tizen-avplay", "hls.js", "native-file"]) {
    const harness = createPlayerHarness({
      streamFilename: "Movie.1080p.AVC.mkv",
      streamUrl: sdrUrl
    });
    const probeDeferred = createDeferred();
    const savedControllerFields = {
      playRequestToken: PlayerController.playRequestToken,
      playbackSessionActive: PlayerController.playbackSessionActive,
      flushCurrentProgress: PlayerController.flushCurrentProgress,
      resolveRemoteMediaSourceType: PlayerController.resolveRemoteMediaSourceType,
      ensureAdaptiveLibrariesForSource: PlayerController.ensureAdaptiveLibrariesForSource,
      choosePlaybackEngine: PlayerController.choosePlaybackEngine,
      rememberPlaybackEngineAttempt: PlayerController.rememberPlaybackEngineAttempt,
      teardownAdaptiveInstances: PlayerController.teardownAdaptiveInstances,
      teardownAvPlay: PlayerController.teardownAvPlay,
      resetNativeMediaState: PlayerController.resetNativeMediaState,
      playWithAvPlay: PlayerController.playWithAvPlay,
      applyNativeSource: PlayerController.applyNativeSource,
      attemptVideoPlay: PlayerController.attemptVideoPlay,
      syncPlaybackKeepAwake: PlayerController.syncPlaybackKeepAwake,
      startProgressSaving: PlayerController.startProgressSaving,
      stopProgressSaving: PlayerController.stopProgressSaving,
      cancelProgressSyncAfterSeek: PlayerController.cancelProgressSyncAfterSeek,
      stopWebOsDtsAudioTranscode: PlayerController.stopWebOsDtsAudioTranscode,
      stopTizenDtsAudioTranscode: PlayerController.stopTizenDtsAudioTranscode,
      stopWebOsServiceKeepAlive: PlayerController.stopWebOsServiceKeepAlive,
      clearWebOsTrackSelections: PlayerController.clearWebOsTrackSelections,
      applyStartupAudioGateToVideo: PlayerController.applyStartupAudioGateToVideo,
      isTizenHlsSource: PlayerController.isTizenHlsSource,
      canUseAvPlay: PlayerController.canUseAvPlay,
      isLivePlaybackItemType: PlayerController.isLivePlaybackItemType,
      isLikelyHlsMimeType: PlayerController.isLikelyHlsMimeType,
      isLikelyDashMimeType: PlayerController.isLikelyDashMimeType,
      getPlatformAvplayEngineName: PlayerController.getPlatformAvplayEngineName
    };
    let teardownRan = false;
    try {
      harness.video.querySelectorAll = () => [];
      harness.video.pause = () => {};
      harness.video.removeAttribute = () => {};
      harness.video.load = () => {
        harness.video.readyState = 0;
        harness.video.videoWidth = 0;
        harness.video.videoHeight = 0;
      };
      harness.screen.streamCandidates = [
        { id: "sdr-1", url: sdrUrl, filename: "Movie.1080p.AVC.mkv" },
        { id: "hdr-2", url: hdrUrl, filename: "Movie.2160p.HDR10.HEVC.mkv" }
      ];
      harness.screen.params = {};

      Object.assign(PlayerController, {
        flushCurrentProgress: async () => false,
        resolveRemoteMediaSourceType: () => probeDeferred.promise,
        ensureAdaptiveLibrariesForSource: async () => {},
        choosePlaybackEngine: () => (mode === "tizen-avplay" ? "tizen-avplay" : "native-file"),
        rememberPlaybackEngineAttempt() {},
        teardownAdaptiveInstances() {
          PlayerController.hlsInstance = null;
          PlayerController.dashInstance = null;
        },
        teardownAvPlay() {
          teardownRan = true;
          PlayerController.avplayActive = false;
          PlayerController.avplayReady = false;
          harness.setAvPlayStreamInfo([]);
        },
        resetNativeMediaState() {},
        playWithAvPlay(nextUrl) {
          // Simulate synchronous avplay.prepare() firing loadedmetadata BEFORE play() returns.
          PlayerController.playbackEngine = "tizen-avplay";
          PlayerController.avplayActive = true;
          PlayerController.avplayReady = true;
          PlayerController.avplayUrl = nextUrl;
          harness.setAvPlayDimensions({ width: 3840, height: 2160 });
          harness.setAvPlayStreamInfo([
            { type: "VIDEO", extra_info: { codec: "HEVC", hdr_type: "HDR10" } }
          ]);
          harness.video.dispatchEvent("loadedmetadata");
          return true;
        },
        applyNativeSource(_nextUrl, _sourceType, engine) {
          PlayerController.playbackEngine = engine;
        },
        attemptVideoPlay() {},
        syncPlaybackKeepAwake() {},
        startProgressSaving() {},
        stopProgressSaving() {},
        cancelProgressSyncAfterSeek() {},
        stopWebOsDtsAudioTranscode() {},
        stopTizenDtsAudioTranscode() {},
        stopWebOsServiceKeepAlive() {},
        clearWebOsTrackSelections() {},
        applyStartupAudioGateToVideo() {},
        isTizenHlsSource: () => false,
        canUseAvPlay: () => mode === "tizen-avplay",
        isLivePlaybackItemType: () => false,
        isLikelyHlsMimeType: () => false,
        isLikelyDashMimeType: () => false,
        getPlatformAvplayEngineName: () => "tizen-avplay"
      });

      attachPlayStreamByUrlHarness(harness, {
        startPlayback: (url, context) => realPlay.call(PlayerController, url, context)
      });

      // Establish active SDR playback in the outgoing engine.
      if (mode === "tizen-avplay") {
        PlayerController.playbackEngine = "tizen-avplay";
        PlayerController.avplayActive = true;
        PlayerController.avplayReady = true;
        PlayerController.avplayUrl = sdrUrl;
        harness.setAvPlayDimensions({ width: 1920, height: 1080 });
        harness.setAvPlayStreamInfo([
          { type: "VIDEO", extra_info: { codec: "H264", hdr_type: "SDR" } }
        ]);
      } else if (mode === "hls.js") {
        PlayerController.playbackEngine = "hls.js";
        PlayerController.avplayActive = false;
        PlayerController.hlsInstance = {
          currentLevel: 0,
          levels: [{ width: 1920, height: 1080, videoCodec: "avc1.640028", videoRange: "SDR" }]
        };
        harness.video.readyState = 4;
      } else {
        PlayerController.playbackEngine = "native-file";
        PlayerController.avplayActive = false;
        harness.video.readyState = 4;
        harness.video.videoWidth = 1920;
        harness.video.videoHeight = 1080;
      }
      harness.video.dispatchEvent("loadedmetadata");
      assert.equal(harness.screen.currentPlaybackIsHdr, false, `${mode}: initial SDR established`);
      assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), false);

      // Start SDR -> HDR switch: playStreamByUrl hands off to real PlayerController.play(), which awaits probeDeferred.
      await harness.screen.playStreamByUrl(hdrUrl, { mountToken: 1 });
      assert.equal(harness.screen.hdrAwaitingStreamStart, "starting");
      assert.ok(
        PlayerController.playbackTeardownPendingToken > 0,
        `${mode}: playbackTeardownPendingToken armed synchronously before teardown`
      );
      assert.equal(teardownRan, false, `${mode}: teardown has not run yet while probe is pending`);
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        false,
        `${mode}: outgoing SDR overlays stay at 100% SDR brightness while probe is pending`
      );

      // Outgoing stream emits late loadedmetadata / canplay / playing BEFORE PlayerController.play() reaches teardown.
      harness.video.dispatchEvent("loadedmetadata");
      harness.video.dispatchEvent("canplay");
      harness.video.dispatchEvent("playing");
      assert.equal(
        harness.screen.hdrAwaitingStreamStart,
        "starting",
        `${mode}: outgoing stream events before teardown must NOT clear hdrAwaitingStreamStart`
      );
      assert.equal(
        harness.screen.currentPlaybackIsHdr,
        undefined,
        `${mode}: must NOT latch outgoing SDR stream before teardown`
      );
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        false,
        `${mode}: stays undimmed while outgoing stream is still SDR`
      );

      // Resolve probe -> real PlayerController.play() runs teardown, clears playbackTeardownPendingToken, and attaches new stream.
      probeDeferred.resolve("video/x-matroska");
      await new Promise((resolve) => setTimeout(resolve, 10));

      assert.equal(teardownRan, true, `${mode}: teardown executed`);
      assert.equal(
        PlayerController.playbackTeardownPendingToken,
        0,
        `${mode}: playbackTeardownPendingToken cleared after teardown`
      );
      assert.equal(
        harness.screen.hdrAwaitingStreamStart,
        false,
        `${mode}: hdrAwaitingStreamStart cleared`
      );
      if (mode === "tizen-avplay") {
        assert.equal(
          harness.screen.currentPlaybackIsHdr,
          true,
          "tizen-avplay: synchronous avplay.prepare() loadedmetadata detected new HDR immediately"
        );
      } else {
        harness.video.readyState = 1;
        harness.video.videoWidth = 3840;
        harness.video.videoHeight = 2160;
        harness.video.dispatchEvent("loadedmetadata");
        assert.equal(harness.screen.currentPlaybackIsHdr, true, `${mode}: new HDR stream detected`);
      }
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        true,
        `${mode}: stayed dimmed end-to-end without flash`
      );

      // Now switch back HDR -> SDR while the outgoing HDR stream is still active in the controller.
      const sdrProbeDeferred = createDeferred();
      PlayerController.resolveRemoteMediaSourceType = () => sdrProbeDeferred.promise;
      if (mode === "hls.js") {
        PlayerController.hlsInstance = {
          currentLevel: 0,
          levels: [{ width: 3840, height: 2160, videoCodec: "hev1.2.4.L153", videoRange: "PQ" }]
        };
      }
      PlayerController.playWithAvPlay = (nextUrl) => {
        PlayerController.playbackEngine = "tizen-avplay";
        PlayerController.avplayActive = true;
        PlayerController.avplayReady = true;
        PlayerController.avplayUrl = nextUrl;
        harness.setAvPlayDimensions({ width: 1920, height: 1080 });
        harness.setAvPlayStreamInfo([
          { type: "VIDEO", extra_info: { codec: "H264", hdr_type: "SDR" } }
        ]);
        harness.video.dispatchEvent("loadedmetadata");
        return true;
      };
      await harness.screen.playStreamByUrl(sdrUrl, { mountToken: 1 });
      assert.equal(harness.screen.hdrAwaitingStreamStart, "starting");
      assert.ok(PlayerController.playbackTeardownPendingToken > 0);
      assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), false);

      // Outgoing HDR stream emits late loadedmetadata / canplay / playing before teardown -> must NOT latch stale HDR!
      harness.video.dispatchEvent("loadedmetadata");
      harness.video.dispatchEvent("canplay");
      harness.video.dispatchEvent("playing");
      assert.equal(
        harness.screen.hdrAwaitingStreamStart,
        "starting",
        `${mode}: HDR -> SDR outgoing events before teardown must NOT clear hdrAwaitingStreamStart`
      );
      assert.equal(
        harness.screen.currentPlaybackIsHdr,
        undefined,
        `${mode}: HDR -> SDR must NOT latch outgoing HDR stream`
      );
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        false,
        `${mode}: HDR -> SDR must stay un-dimmed`
      );

      sdrProbeDeferred.resolve("video/x-matroska");
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(PlayerController.playbackTeardownPendingToken, 0);
      assert.equal(harness.screen.hdrAwaitingStreamStart, false);
      if (mode !== "tizen-avplay") {
        harness.video.readyState = 1;
        harness.video.videoWidth = 1920;
        harness.video.videoHeight = 1080;
        harness.video.dispatchEvent("loadedmetadata");
      }
      assert.equal(harness.screen.currentPlaybackIsHdr, false, `${mode}: new SDR confirmed`);
      assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), false);

      // Verify pre-teardown rejection clears playbackTeardownPendingToken via finally, and stop() clears it too.
      PlayerController.resolveRemoteMediaSourceType = () => Promise.reject(new Error("probe-boom"));
      await assert.rejects(() => realPlay.call(PlayerController, hdrUrl, {}), /probe-boom/);
      assert.equal(
        PlayerController.playbackTeardownPendingToken,
        0,
        `${mode}: pre-teardown error must clear playbackTeardownPendingToken`
      );

      PlayerController.playbackTeardownPendingToken = 99;
      PlayerController.stop = realStop;
      PlayerController.playbackSessionActive = false;
      PlayerController.stop({ flushProgress: false });
      assert.equal(
        PlayerController.playbackTeardownPendingToken,
        0,
        `${mode}: PlayerController.stop() must clear playbackTeardownPendingToken`
      );
    } finally {
      Object.assign(PlayerController, savedControllerFields);
      harness.restore();
    }
  }
});

test("(s) playStreamByUrl guards EngineFS releaseCurrentEngineFsStream awaits and prioritizeWebOsRemoteMkvPlayback switches", async () => {
  const hdrUrl = "https://cdn.example.invalid/movie-hdr.mkv";
  const sdrUrl = "https://cdn.example.invalid/movie-sdr.mkv";

  // (s1) EngineFS HDR -> SDR switch: while releaseCurrentEngineFsStream() awaits after currentStreamIndex updates,
  // updateUiTick() must not mix old video readyState with new SDR candidate metadata to un-dim the still-playing HDR stream,
  // and early mount-token exit must clear hdrAwaitingStreamStart.
  {
    const harness = createPlayerHarness({
      streamFilename: "Movie.2160p.HDR10.HEVC.mkv",
      streamUrl: hdrUrl
    });
    const releaseDeferred = createDeferred();
    try {
      PlayerController.playbackEngine = "native-file";
      PlayerController.avplayActive = false;
      harness.video.readyState = 4;
      harness.video.videoWidth = 3840;
      harness.video.videoHeight = 2160;
      harness.screen.streamCandidates = [
        { id: "hdr-p2p", url: hdrUrl, filename: "Movie.2160p.HDR10.HEVC.mkv" },
        { id: "sdr-http", url: sdrUrl, filename: "Movie.1080p.AVC.mkv" }
      ];
      harness.screen.params = {};
      attachPlayStreamByUrlHarness(harness);
      harness.screen.currentEngineFsStream = {
        infoHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
      };
      harness.screen.isSameEngineFsState = () => false;
      harness.screen.releaseCurrentEngineFsStream = () => releaseDeferred.promise;

      harness.video.dispatchEvent("loadedmetadata");
      assert.equal(harness.screen.currentPlaybackIsHdr, true);
      assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), true);

      const switchPromise = harness.screen.playStreamByUrl(sdrUrl, { mountToken: 1 });
      await Promise.resolve();

      assert.equal(
        harness.screen.currentStreamIndex,
        1,
        "currentStreamIndex already points to new SDR candidate"
      );
      assert.equal(harness.screen.hdrAwaitingStreamStart, "pending-bootstrap");
      // UI tick during async EngineFS release must keep old HDR dimming intact until activePlaybackUrl switches.
      harness.screen.updateUiTick();
      assert.equal(
        harness.screen.currentPlaybackIsHdr,
        true,
        "must not corrupt outgoing HDR state by mixing old readyState with new candidate metadata"
      );
      assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), true);

      // Invalidate mount token during EngineFS release -> early return clears hdrAwaitingStreamStart.
      harness.screen.playerMountToken = 2;
      releaseDeferred.resolve();
      await switchPromise;
      assert.equal(
        harness.screen.hdrAwaitingStreamStart,
        false,
        "early return after releaseCurrentEngineFsStream must clear hdrAwaitingStreamStart"
      );
    } finally {
      harness.restore();
    }
  }

  // (s2) webOS prioritizeWebOsRemoteMkvPlayback === true branch (SDR -> HDR): awaits startPlayback() before bootstrap.
  {
    const harness = createPlayerHarness({
      streamFilename: "Movie.1080p.AVC.mkv",
      streamUrl: sdrUrl
    });
    const startPlaybackDeferred = createDeferred();
    let bootstrapCalled = false;
    try {
      Environment.isTizen = () => false;
      Environment.isWebOS = () => true;
      PlayerController.playbackEngine = "native-file";
      PlayerController.avplayActive = false;
      harness.video.readyState = 4;
      harness.video.videoWidth = 1920;
      harness.video.videoHeight = 1080;
      harness.screen.streamCandidates = [
        { id: "sdr-1", url: sdrUrl, filename: "Movie.1080p.AVC.mkv" },
        { id: "hdr-mkv", url: hdrUrl, filename: "Movie.2160p.HDR10.HEVC.mkv" }
      ];
      harness.screen.params = {};
      attachPlayStreamByUrlHarness(harness, {
        startPlayback: () => {
          PlayerController.playbackTeardownPendingToken = 7;
          return startPlaybackDeferred.promise;
        }
      });
      harness.screen.isCurrentSourceLikelyMkv = () => true;
      harness.screen.waitForInitialEmbeddedTrackBootstrap = () => {
        bootstrapCalled = true;
        return Promise.resolve();
      };

      harness.video.dispatchEvent("loadedmetadata");
      assert.equal(harness.screen.currentPlaybackIsHdr, false);
      assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), false);

      const playPromise = harness.screen.playStreamByUrl(hdrUrl, { mountToken: 1 });
      await Promise.resolve();

      assert.equal(
        bootstrapCalled,
        false,
        "webOS remote MKV awaits startPlayback before bootstrap"
      );
      assert.equal(harness.screen.hdrAwaitingStreamStart, "starting");
      assert.equal(
        harness.uiRoot.classList.contains("player-hdr-dim"),
        false,
        "outgoing SDR stays at 100% SDR brightness during async startPlayback"
      );

      // Outgoing buffering canplay/playing during pre-teardown probe must not clear guard or latch SDR early.
      harness.video.dispatchEvent("canplay");
      harness.video.dispatchEvent("playing");
      assert.equal(harness.screen.hdrAwaitingStreamStart, "starting");
      assert.equal(harness.screen.currentPlaybackIsHdr, undefined);
      assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), false);

      // Simulate teardown completing, startPlayback settling, and new HDR metadata arriving.
      harness.video.readyState = 0;
      harness.video.videoWidth = 0;
      harness.video.videoHeight = 0;
      PlayerController.playbackTeardownPendingToken = 0;
      startPlaybackDeferred.resolve();
      await playPromise;

      assert.equal(harness.screen.hdrAwaitingStreamStart, false);
      harness.video.readyState = 1;
      harness.video.videoWidth = 3840;
      harness.video.videoHeight = 2160;
      harness.video.dispatchEvent("loadedmetadata");
      assert.equal(harness.screen.currentPlaybackIsHdr, true);
      assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), true);
      assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), true);
    } finally {
      harness.restore();
    }
  }
});

test("(t) Option 3 pure-black HDR transition curtain covers mode switch and clears on frame presentation, error, SDR, timeout, and cleanup", () => {
  const css = readFileSync(new URL("../../../../css/components-30.css", import.meta.url), "utf8");
  assert.match(
    css,
    /\.player-hdr-transition-blackout #playerLoadingOverlay\s*\{[\s\S]*?background:\s*#000000\s*!important/
  );
  assert.match(css, /\.player-hdr-transition-blackout #playerControlsOverlay/);

  const harness = createPlayerHarness({
    streamFilename: "Movie.2160p.HDR10.HEVC.mkv"
  });
  const m30 = createPlayerScreenMethods30();
  const m31 = createPlayerScreenMethods31();
  const loadingOverlay = createFakeUiRoot();
  harness.screen.presentStartedPlayback = m30.presentStartedPlayback;
  harness.screen.updateLoadingVisibility = m31.updateLoadingVisibility;
  harness.screen.uiRefs.loadingOverlay = loadingOverlay;
  harness.screen.uiRefs.bufferingSpinner = createFakeUiRoot();
  harness.screen.updateUiTick = () => {};
  harness.screen.maybeShowParentalGuideOverlay = () => {};
  harness.screen.renderSkipIntroButton = () => {};
  harness.screen.renderNextEpisodeCard = () => {};
  harness.screen.isStartupLoadingVisible = () => Boolean(harness.screen.loadingVisible);
  harness.screen.isBufferingSpinnerVisible = () => false;
  harness.screen.isBufferingForPauseOverlay = () => false;
  harness.screen.isStartupGateReleaseReady = () => false;
  harness.screen.hasPresentedPlaybackFrame = false;

  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const timers = [];
  globalThis.setTimeout = (fn, ms) => {
    const id = timers.length + 1;
    timers.push({ id, fn, ms, cleared: false });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    const item = timers.find((t) => t.id === id);
    if (item) item.cleared = true;
  };

  try {
    // 1. t=0 buffering before AVPlay prepares stays undimmed and un-blacked-out.
    PlayerController.avplayActive = false;
    PlayerController.avplayReady = false;
    harness.screen.loadingVisible = true;
    harness.screen.syncHdrPresentation();
    assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), false);
    assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), false);

    // 2. onPrepared / loadedmetadata engages blackout curtain + .player-hdr-dim together before avplay.play().
    PlayerController.avplayActive = true;
    PlayerController.avplayReady = true;
    harness.setAvPlayStreamInfo([
      { type: "VIDEO", extra_info: { codec: "HEVC", hdr_type: "HDR10" } }
    ]);
    harness.video.dispatchEvent("loadedmetadata");
    assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), true);
    assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), true);
    assert.equal(harness.screen.hdrTransitionBlackoutActive, true);

    // 3. presentStartedPlayback() clears blackout once the first video frame is presented.
    harness.screen.hasPresentedPlaybackFrame = true;
    harness.screen.presentStartedPlayback();
    assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), false);
    assert.equal(harness.screen.hdrTransitionBlackoutActive, false);
    assert.equal(loadingOverlay.classList.contains("hidden"), true);

    // 4. Subsequent buffering after first frame must NOT re-arm blackout.
    harness.screen.armHdrTransitionBlackout();
    assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), false);

    // 5. Startup error clears blackout even before frame presentation.
    harness.screen.hasPresentedPlaybackFrame = false;
    harness.screen.armHdrTransitionBlackout();
    assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), true);
    harness.screen.isStartupErrorVisible = () => true;
    harness.screen.updateLoadingVisibility();
    assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), false);

    // 6. Safety timeout and cleanup() both clear blackout cleanly.
    harness.screen.isStartupErrorVisible = () => false;
    const beforeCount = timers.length;
    harness.screen.armHdrTransitionBlackout();
    assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), true);
    const timeoutEntry = timers[beforeCount];
    assert.ok(timeoutEntry && timeoutEntry.ms >= 1000);
    timeoutEntry.fn();
    assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), false);

    harness.screen.armHdrTransitionBlackout();
    assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), true);
    harness.screen.cleanup();
    assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), false);
    assert.equal(harness.screen.hdrTransitionBlackoutActive, false);
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
    harness.restore();
  }
});

test("(u) resume flow engages .player-hdr-dim + 25000ms one-shot curtain on avplayprepared, keeps curtain & dim across seekTo(), and never re-arms on avplaybeforeplay", () => {
  const rafQueue = [];
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancelRaf = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (cb) => {
    rafQueue.push(cb);
    return rafQueue.length;
  };
  globalThis.cancelAnimationFrame = () => {};

  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const timers = [];
  globalThis.setTimeout = (fn, ms) => {
    const id = timers.length + 1;
    timers.push({ id, fn, ms, cleared: false });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    const entry = timers.find((item) => item.id === id);
    if (entry) entry.cleared = true;
  };

  let playCalls = 0;
  let streamInfoCallsDuringSeek = 0;
  const harness = createPlayerHarness({
    streamFilename: "Movie.2160p.DV.HEVC.mkv"
  });
  const m30 = createPlayerScreenMethods30();
  const m31 = createPlayerScreenMethods31();
  const loadingOverlay = createFakeUiRoot();
  harness.screen.presentStartedPlayback = m30.presentStartedPlayback;
  harness.screen.updateLoadingVisibility = m31.updateLoadingVisibility;
  harness.screen.uiRefs.loadingOverlay = loadingOverlay;
  harness.screen.uiRefs.bufferingSpinner = createFakeUiRoot();
  harness.screen.updateUiTick = () => {};
  harness.screen.maybeShowParentalGuideOverlay = () => {};
  harness.screen.renderSkipIntroButton = () => {};
  harness.screen.renderNextEpisodeCard = () => {};
  harness.screen.isStartupLoadingVisible = () => Boolean(harness.screen.loadingVisible);
  harness.screen.isBufferingSpinnerVisible = () => false;
  harness.screen.isBufferingForPauseOverlay = () => false;
  harness.screen.isStartupGateReleaseReady = () => false;
  harness.screen.hasPresentedPlaybackFrame = false;
  harness.screen.loadingVisible = true;
  harness.screen.pendingPlaybackRestore = {
    timeSeconds: 2404,
    paused: false,
    attempts: 0,
    lastAttemptAt: 0
  };
  harness.screen.startupAudioGateActive = true;

  const originalPlayRequestToken = PlayerController.playRequestToken;
  const originalAvPlayTick = PlayerController.startAvPlayTickTimer;
  const originalReapplyRate = PlayerController.reapplyAvPlayPlaybackRate;
  const originalReapplyRect = PlayerController.reapplyTizenAvPlayDisplayRect;
  const originalKeepAwake = PlayerController.syncPlaybackKeepAwake;
  const originalSelectPendingAudio = PlayerController.selectPendingAvPlayAudioTrackBeforeStart;

  try {
    PlayerController.playRequestToken = 77;
    PlayerController.avplayActive = true;
    PlayerController.avplayPreparedHandled = true;
    PlayerController.avplayReady = true;
    PlayerController.isPlaying = false;
    PlayerController.avplaySeekInFlight = false;
    PlayerController.startupAudioGateActive = true;
    PlayerController.startAvPlayTickTimer = () => {};
    PlayerController.reapplyAvPlayPlaybackRate = () => {};
    PlayerController.reapplyTizenAvPlayDisplayRect = () => {};
    PlayerController.syncPlaybackKeepAwake = () => {};
    PlayerController.selectPendingAvPlayAudioTrackBeforeStart = () => false;
    PlayerController.getAvPlay = () => ({
      getCurrentStreamInfo: () => {
        if (PlayerController.avplaySeekInFlight) {
          streamInfoCallsDuringSeek += 1;
        }
        return [{ type: "VIDEO", extra_info: { codec: "HEVC", hdr_type: "HDR10" } }];
      },
      play: () => {
        playCalls += 1;
      }
    });

    // 1. avplayprepared immediately applies .player-hdr-dim and arms the 25000ms one-shot curtain.
    harness.video.dispatchEvent("avplayprepared");
    assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), true);
    assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), true);
    const curtainTimer = timers.find((entry) => entry.ms === 25000 && !entry.cleared);
    assert.ok(curtainTimer, "expected 25000ms blackout safety timer");
    while (rafQueue.length) rafQueue.shift()();

    // 2. seekTo() drops avplayReady = false and emits waiting while avplaySeekInFlight = true:
    // .player-hdr-dim and .player-hdr-transition-blackout stay locked ON and native getCurrentStreamInfo must NOT be called.
    PlayerController.avplaySeekInFlight = true;
    PlayerController.avplayReady = false;
    harness.video.dispatchEvent("waiting");
    harness.screen.syncHdrPresentation({ recheck: true });
    assert.equal(streamInfoCallsDuringSeek, 0);
    assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), true);
    assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), true);

    // 3. Seek settles and startupAudioGate releases: curtain stays up until first frame without re-arming a second timer.
    harness.screen.pendingPlaybackRestore = null;
    harness.screen.startupAudioGateActive = false;
    PlayerController.avplaySeekInFlight = false;
    PlayerController.avplayReady = true;
    PlayerController.startupAudioGateActive = false;
    PlayerController.startPreparedAvPlayPlayback({ syncTracks: true });
    while (rafQueue.length) rafQueue.shift()();
    assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), true);
    assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), true);
    assert.equal(playCalls, 1);

    // 4. First frame presentation clears the blackout curtain and hides loading overlay cleanly.
    harness.screen.hasPresentedPlaybackFrame = true;
    harness.screen.presentStartedPlayback();
    assert.equal(loadingOverlay.classList.contains("hidden"), true);
    assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), false);
    assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), true);
    assert.equal(curtainTimer.cleared, true);
  } finally {
    PlayerController.clearHdrDimPaintPending?.();
    PlayerController.playRequestToken = originalPlayRequestToken;
    PlayerController.startAvPlayTickTimer = originalAvPlayTick;
    PlayerController.reapplyAvPlayPlaybackRate = originalReapplyRate;
    PlayerController.reapplyTizenAvPlayDisplayRect = originalReapplyRect;
    PlayerController.syncPlaybackKeepAwake = originalKeepAwake;
    PlayerController.selectPendingAvPlayAudioTrackBeforeStart = originalSelectPendingAudio;
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCancelRaf;
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
    harness.restore();
  }
});

test("(v) start-from-beginning ignores stale IDLE AVPlay time and null baseline so blackout is never skipped", () => {
  const harness = createPlayerHarness({
    streamFilename: "Movie.2160p.HDR10.HEVC.mkv"
  });
  const m29 = createPlayerScreenMethods29();
  const m30 = createPlayerScreenMethods30();
  const m36 = createPlayerScreenMethods36();
  harness.screen.hasStartupPlaybackAdvanced = m30.hasStartupPlaybackAdvanced;
  harness.screen.markPlaybackPresentedAfterAdvance = m30.markPlaybackPresentedAfterAdvance;
  harness.screen.isBufferingSpinnerVisible = m29.isBufferingSpinnerVisible;
  harness.screen.markPlaybackProgress = m36.markPlaybackProgress;
  harness.screen.startupPlaybackBaselineSeconds = null;
  harness.screen.startupPlaybackHasAdvanced = false;
  harness.screen.hasPresentedPlaybackFrame = false;
  harness.screen.pendingPlaybackRestore = null;
  harness.screen.bufferingSpinnerBaselineSeconds = null;
  harness.screen.bufferingActive = true;
  harness.screen.loadingVisible = false;
  harness.screen.getPlaybackCurrentSeconds = () => PlayerController.getCurrentTimeSeconds();

  let nativeTimeReads = 0;
  try {
    PlayerController.avplayActive = true;
    PlayerController.avplayReady = false;
    PlayerController.avplayPreparedHandled = false;
    PlayerController.isPlaying = false;
    PlayerController.avplayCurrentTimeMs = 0;
    PlayerController.getAvPlay = () => ({
      getCurrentTime: () => {
        nativeTimeReads += 1;
        return 2404000;
      },
      getDuration: () => 0,
      getCurrentStreamInfo: () => []
    });

    // 1. IDLE-state refreshAvPlayTimeline must not poll stale native 40:04 before onPrepared.
    assert.equal(PlayerController.getCurrentTimeSeconds(), 0);
    assert.equal(nativeTimeReads, 0);

    // 2. Even if currentSeconds is non-zero while AVPlay !isPlaying, startup must not advance.
    assert.equal(harness.screen.hasStartupPlaybackAdvanced(2404), false);
    assert.equal(harness.screen.markPlaybackPresentedAfterAdvance(2404), false);
    assert.equal(harness.screen.hasPresentedPlaybackFrame, false);

    // 3. Once AVPlay is playing and native baseline starts as null, the first sample sets baseline
    // rather than treating null as 0 (Number(null) === 0 bug).
    PlayerController.isPlaying = true;
    assert.equal(harness.screen.hasStartupPlaybackAdvanced(10), false);
    assert.equal(harness.screen.startupPlaybackBaselineSeconds, 10);
    assert.equal(harness.screen.hasStartupPlaybackAdvanced(10.05), true);

    // 4. Null bufferingSpinnerBaselineSeconds is also treated as unset rather than 0.
    assert.equal(harness.screen.isBufferingSpinnerVisible(), false);
  } finally {
    harness.restore();
  }
});

test("(w) StreamLinkCacheStore retains HDR metadata across saveReusableStreamLink and cachedStreamLinkCandidate", () => {
  const originalGet = PlayerSettingsStore.get;
  PlayerSettingsStore.get = () => ({
    ...originalGet.call(PlayerSettingsStore),
    streamReuseLastLinkEnabled: true
  });
  const params = {
    itemType: "movie",
    itemId: "tt0181689"
  };
  try {
    const screen = {
      params,
      streamLinkCacheProfileId: "1",
      initialFilenameStreamCandidate: null,
      isActiveMountToken: () => true
    };
    const candidate = {
      id: "tb-hdr-1",
      name: "[TB+] 4K",
      title: "Minority.Report.2002.2160p.UHD.BluRay.HDR10.HEVC.mkv",
      description: "2160p Dolby Vision / HDR10",
      quality: "2160p",
      addonName: "Torrentio",
      url: "https://cdn.example.invalid/stream.mkv",
      streamPresentation: { visualTags: ["4K", "HDR10"] },
      raw: {
        parsed: { hdr: ["HDR10"] }
      }
    };
    assert.equal(
      saveReusableStreamLink(screen, candidate, { url: candidate.url, headers: {} }),
      true
    );
    const cached = StreamLinkCacheStore.getValid(params, 3600_000, "1");
    assert.ok(cached);
    const restored = cachedStreamLinkCandidate(cached);
    assert.equal(restored.title, candidate.title);
    assert.equal(restored.description, candidate.description);
    assert.equal(restored.quality, "2160p");
    assert.deepEqual(restored.streamPresentation?.visualTags, ["4K", "HDR10"]);
    assert.deepEqual(restored.raw?.parsed?.hdr, ["HDR10"]);
    assert.equal(
      badges.readStreamMetadataHdrHint({
        activePlaybackUrl: restored.url,
        initialFilenameStreamCandidate: restored,
        getCurrentStreamCandidate: () => restored
      }),
      true
    );
  } finally {
    StreamLinkCacheStore.remove(params, "1");
    PlayerSettingsStore.get = originalGet;
  }
});

test("(x) unlabeled HEVC stream keeps currentPlaybackIsHdr undefined, arms pre-play curtain + early 150ms probe, and resolves HDR or SDR cleanly", () => {
  const rafQueue = [];
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancelRaf = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (cb) => {
    rafQueue.push(cb);
    return rafQueue.length;
  };
  globalThis.cancelAnimationFrame = () => {};

  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const timers = [];
  globalThis.setTimeout = (fn, ms) => {
    const id = timers.length + 1;
    timers.push({ id, fn, ms, cleared: false });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    const entry = timers.find((item) => item.id === id);
    if (entry) entry.cleared = true;
  };

  const harness = createPlayerHarness({
    streamFilename: "Unlabeled.2160p.mkv",
    streamUrl: "https://cdn.example.invalid/unlabeled"
  });
  const originalPlayRequestToken = PlayerController.playRequestToken;
  const originalAvPlayTick = PlayerController.startAvPlayTickTimer;
  const originalReapplyRate = PlayerController.reapplyAvPlayPlaybackRate;
  const originalReapplyRect = PlayerController.reapplyTizenAvPlayDisplayRect;
  const originalKeepAwake = PlayerController.syncPlaybackKeepAwake;
  const originalSelectPendingAudio = PlayerController.selectPendingAvPlayAudioTrackBeforeStart;
  const originalSyncTrackInfo = PlayerController.syncAvPlayTrackInfo;
  const originalApplyAudio = PlayerController.applyPendingAvPlayAudioTrackSelection;
  const originalApplySub = PlayerController.applyPendingAvPlaySubtitleTrackSelection;

  try {
    let streamInfo = [{ type: "VIDEO", extra_info: { codec: "HEVC" } }];
    PlayerController.playRequestToken = 88;
    PlayerController.avplayActive = true;
    PlayerController.avplayReady = true;
    PlayerController.isPlaying = false;
    PlayerController.avplaySeekInFlight = false;
    PlayerController.startupAudioGateActive = false;
    PlayerController.startAvPlayTickTimer = () => {};
    PlayerController.reapplyAvPlayPlaybackRate = () => {};
    PlayerController.reapplyTizenAvPlayDisplayRect = () => {};
    PlayerController.syncPlaybackKeepAwake = () => {};
    PlayerController.selectPendingAvPlayAudioTrackBeforeStart = () => false;
    PlayerController.applyPendingAvPlayAudioTrackSelection = () => {};
    PlayerController.applyPendingAvPlaySubtitleTrackSelection = () => {};
    PlayerController.syncAvPlayTrackInfo = () => {};
    PlayerController.getAvPlay = () => ({
      getCurrentStreamInfo: () => streamInfo,
      play: () => {}
    });

    // 1. At onPrepared, HEVC without hdr_type keeps currentPlaybackIsHdr undefined
    // and IMMEDIATELY arms blackout curtain + paint barrier before panel HDR switch.
    harness.video.dispatchEvent("loadedmetadata");
    assert.equal(harness.screen.currentPlaybackIsHdr, undefined);
    assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), true);
    assert.equal(harness.screen.hdrTransitionBlackoutPendingConfirmation, true);
    assert.equal(PlayerController.hdrDimPaintPending, true);

    // 2. startPreparedAvPlayPlayback waits for double-rAF paint commit, then calls avplay.play()
    // and schedules the 150ms early avplaytrackschanged probe.
    PlayerController.startPreparedAvPlayPlayback({ syncTracks: true });
    rafQueue.shift()();
    assert.equal(PlayerController.isPlaying, false);
    rafQueue.shift()();
    assert.equal(PlayerController.isPlaying, true);
    const earlyProbeTimer = timers.find((entry) => entry.ms === 150 && !entry.cleared);
    assert.ok(earlyProbeTimer, "expected 150 ms early avplaytrackschanged probe");

    // 3. Subsequent tick before decoder populates hdr_type keeps unconfirmed blackout alive.
    harness.screen.syncHdrPresentation();
    assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), true);

    // 4. Early 150 ms probe reports HDR10 -> .player-hdr-dim engages behind the curtain.
    streamInfo = [{ type: "VIDEO", extra_info: { codec: "HEVC", hdr_type: "HDR10" } }];
    earlyProbeTimer.fn();
    assert.equal(harness.screen.currentPlaybackIsHdr, true);
    assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), true);

    // 5. Conversely, explicit SDR clears blackout and dim immediately.
    streamInfo = [{ type: "VIDEO", extra_info: { codec: "HEVC", hdr_type: "SDR" } }];
    harness.video.dispatchEvent("avplaytrackschanged");
    assert.equal(harness.screen.currentPlaybackIsHdr, false);
    assert.equal(harness.uiRoot.classList.contains("player-hdr-dim"), false);
    assert.equal(harness.uiRoot.classList.contains("player-hdr-transition-blackout"), false);
  } finally {
    PlayerController.clearHdrDimPaintPending?.();
    PlayerController.playRequestToken = originalPlayRequestToken;
    PlayerController.startAvPlayTickTimer = originalAvPlayTick;
    PlayerController.reapplyAvPlayPlaybackRate = originalReapplyRate;
    PlayerController.reapplyTizenAvPlayDisplayRect = originalReapplyRect;
    PlayerController.syncPlaybackKeepAwake = originalKeepAwake;
    PlayerController.selectPendingAvPlayAudioTrackBeforeStart = originalSelectPendingAudio;
    PlayerController.syncAvPlayTrackInfo = originalSyncTrackInfo;
    PlayerController.applyPendingAvPlayAudioTrackSelection = originalApplyAudio;
    PlayerController.applyPendingAvPlaySubtitleTrackSelection = originalApplySub;
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCancelRaf;
    harness.restore();
  }
});

test("(y) initializePlayerMountState and cleanup reset HDR blackout confirmation and one-shot tracking across sessions", () => {
  const harness = createPlayerHarness({
    streamFilename: "Movie.1080p.mkv"
  });
  try {
    harness.screen.streamCandidates = [];
    harness.screen.aspectModes = [];
    harness.screen.hdrTransitionBlackoutPendingConfirmation = true;
    harness.screen.hdrTransitionBlackoutUsedForSourceKey = "source-1";

    harness.screen.cleanup();
    assert.equal(harness.screen.hdrTransitionBlackoutPendingConfirmation, false);
    assert.equal(harness.screen.hdrTransitionBlackoutUsedForSourceKey, "");

    harness.screen.hdrTransitionBlackoutPendingConfirmation = true;
    harness.screen.hdrTransitionBlackoutUsedForSourceKey = "source-2";

    initializePlayerMountState.call(
      harness.screen,
      { itemType: "movie", videoId: "tt999" },
      "https://cdn.example.invalid/new.mkv"
    );
    assert.equal(harness.screen.hdrTransitionBlackoutPendingConfirmation, false);
    assert.equal(harness.screen.hdrTransitionBlackoutUsedForSourceKey, "");
  } finally {
    harness.restore();
  }
});

test("(z) avplaybufferingstart arms .player-hdr-dim + blackout for HDR streams with zero native IPC, skips SDR, holds through seek, and clears on overlay hide", () => {
  const m31 = createPlayerScreenMethods31();

  // 1. HDR-hinted stream: avplaybufferingstart engages dim + blackout with zero native AVPlay stream info reads.
  const hdrHarness = createPlayerHarness({
    streamFilename: "Minority.Report.2002.2160p.BDRemux.DV.HDR.HEVC.mkv"
  });
  const hdrLoadingOverlay = createFakeUiRoot();
  hdrHarness.screen.updateLoadingVisibility = m31.updateLoadingVisibility;
  hdrHarness.screen.uiRefs.loadingOverlay = hdrLoadingOverlay;
  hdrHarness.screen.uiRefs.bufferingSpinner = createFakeUiRoot();
  hdrHarness.screen.updateUiTick = () => {};
  hdrHarness.screen.renderSkipIntroButton = () => {};
  hdrHarness.screen.renderNextEpisodeCard = () => {};
  hdrHarness.screen.isStartupLoadingVisible = () => Boolean(hdrHarness.screen.loadingVisible);
  hdrHarness.screen.isBufferingSpinnerVisible = () => false;
  hdrHarness.screen.isBufferingForPauseOverlay = () => false;
  hdrHarness.screen.isStartupGateReleaseReady = () => false;
  hdrHarness.screen.hasPresentedPlaybackFrame = false;
  hdrHarness.screen.loadingVisible = true;

  let nativeInfoCalls = 0;
  let subtitleApplyCalls = 0;
  const origApplySubtitles = hdrHarness.screen.applySubtitlePresentationSettings;
  hdrHarness.screen.applySubtitlePresentationSettings = function (...args) {
    subtitleApplyCalls += 1;
    return origApplySubtitles.apply(this, args);
  };
  try {
    PlayerController.avplayActive = true;
    PlayerController.avplayInitialBufferingStarted = true;
    PlayerController.avplayReady = false;
    PlayerController.avplayPreparedHandled = false;
    PlayerController.isPlaying = false;
    PlayerController.avplaySeekInFlight = false;
    PlayerController.getAvPlay = () => ({
      getCurrentStreamInfo: () => {
        nativeInfoCalls += 1;
        return [{ type: "VIDEO", extra_info: { fourCC: "video/x-h265" } }];
      },
      getTotalTrackInfo: () => {
        nativeInfoCalls += 1;
        return [{ type: "VIDEO", extra_info: { fourCC: "video/x-h265" } }];
      }
    });

    hdrHarness.video.dispatchEvent("avplaybufferingstart");
    assert.equal(nativeInfoCalls, 0);
    assert.equal(subtitleApplyCalls, 0);
    assert.equal(hdrHarness.uiRoot.classList.contains("player-hdr-dim"), true);
    assert.equal(hdrHarness.uiRoot.classList.contains("player-hdr-transition-blackout"), true);

    // Hold through waiting, canplay, avplayprepared, and avplaySeekInFlight flaps; subtitle refresh runs once confirmed/prepared.
    hdrHarness.video.dispatchEvent("waiting");
    PlayerController.avplayReady = true;
    hdrHarness.video.dispatchEvent("canplay");
    PlayerController.avplayPreparedHandled = true;
    hdrHarness.video.dispatchEvent("avplayprepared");
    assert.ok(subtitleApplyCalls >= 1);
    PlayerController.avplaySeekInFlight = true;
    PlayerController.avplayReady = false;
    hdrHarness.screen.syncHdrPresentation({ recheck: true });
    assert.equal(hdrHarness.uiRoot.classList.contains("player-hdr-dim"), true);
    assert.equal(hdrHarness.uiRoot.classList.contains("player-hdr-transition-blackout"), true);

    // Clearing loadingVisible after hasPresentedPlaybackFrame via updateLoadingVisibility clears blackout cleanly.
    PlayerController.avplaySeekInFlight = false;
    PlayerController.avplayReady = true;
    hdrHarness.screen.hasPresentedPlaybackFrame = true;
    hdrHarness.screen.loadingVisible = false;
    hdrHarness.screen.updateLoadingVisibility();
    assert.equal(hdrLoadingOverlay.classList.contains("playback-ready"), true);
    assert.equal(hdrLoadingOverlay.classList.contains("hidden"), true);
    assert.equal(hdrHarness.uiRoot.classList.contains("player-hdr-transition-blackout"), false);
    assert.equal(hdrHarness.screen.hdrTransitionBlackoutActive, false);
    assert.equal(hdrHarness.uiRoot.classList.contains("player-hdr-dim"), true);
  } finally {
    hdrHarness.restore();
  }

  // 2. SDR stream: avplaybufferingstart must NOT dim or blackout.
  const sdrHarness = createPlayerHarness({
    streamFilename: "Movie.1080p.BluRay.x264.mkv"
  });
  try {
    PlayerController.avplayActive = true;
    PlayerController.avplayInitialBufferingStarted = true;
    PlayerController.avplayReady = false;
    PlayerController.avplayPreparedHandled = false;
    PlayerController.isPlaying = false;
    sdrHarness.video.dispatchEvent("avplaybufferingstart");
    assert.equal(sdrHarness.uiRoot.classList.contains("player-hdr-dim"), false);
    assert.equal(sdrHarness.uiRoot.classList.contains("player-hdr-transition-blackout"), false);
  } finally {
    sdrHarness.restore();
  }
});

test("same-stream AVPlay recovery ignores the outgoing clock until teardown completes", async () => {
  const url = "https://cdn.example.invalid/episode.mkv";
  const harness = createPlayerHarness({ streamUrl: url });
  const { screen } = harness;
  const bootstrap = createDeferred();
  const seeks = [];
  let current = 35.56;
  try {
    PlayerController.avplayActive = true;
    screen.params = {};
    attachPlayStreamByUrlHarness(harness, {
      bootstrapDeferred: bootstrap,
      startPlayback: async () => {
        PlayerController.playbackTeardownPendingToken = 2;
        screen.attemptPendingPlaybackRestore();
        current = 0;
        PlayerController.playbackTeardownPendingToken = 0;
      }
    });
    const restore = createPlayerScreenMethods31();
    Object.assign(screen, {
      attemptPendingPlaybackRestore: restore.attemptPendingPlaybackRestore,
      finalizePendingPlaybackRestore: restore.finalizePendingPlaybackRestore,
      isTizenAvPlaySeekActive: createPlayerScreenMethods30().isTizenAvPlaySeekActive,
      getPlaybackCurrentSeconds: () => current,
      seekPlaybackSeconds(target) {
        seeks.push(target);
        return true;
      }
    });
    const recovery = screen.playStreamByUrl(url, {
      preservePlaybackState: true,
      preservePlaybackRecoveryState: true,
      forceEngine: "tizen-avplay"
    });
    screen.attemptPendingPlaybackRestore();
    assert.equal(screen.pendingPlaybackRestore?.timeSeconds, 35.56);
    bootstrap.resolve();
    await recovery;
    assert.equal(screen.pendingPlaybackRestore?.attempts, 0);
    screen.attemptPendingPlaybackRestore();
    assert.deepEqual(seeks, [35.56]);
    current = 35.56;
    screen.attemptPendingPlaybackRestore();
    assert.equal(screen.pendingPlaybackRestore, null);
  } finally {
    harness.restore();
  }
});

test("live channel recovery reconnects at the live edge without restoring the previous position", async () => {
  const url = "https://cdn.example.invalid/live.m3u8";
  const harness = createPlayerHarness({ streamUrl: url });
  const { screen } = harness;
  const previous = {
    itemType: PlayerController.currentItemType,
    season: PlayerController.currentSeason,
    episode: PlayerController.currentEpisode
  };
  try {
    PlayerController.avplayActive = true;
    PlayerController.currentItemType = "tv";
    PlayerController.currentSeason = null;
    PlayerController.currentEpisode = null;
    attachPlayStreamByUrlHarness(harness);
    screen.hasPresentedPlaybackFrame = true;
    screen.pendingPlaybackRestore = {
      timeSeconds: 120,
      paused: false,
      attempts: 0,
      lastAttemptAt: 0
    };
    await screen.playStreamByUrl(url, {
      preservePlaybackState: true,
      preservePendingRestore: true,
      preservePlaybackRecoveryState: true,
      forceEngine: "tizen-avplay"
    });
    assert.equal(
      screen.pendingPlaybackRestore,
      null,
      "a live recovery must not reuse the previous session timestamp"
    );
  } finally {
    PlayerController.currentItemType = previous.itemType;
    PlayerController.currentSeason = previous.season;
    PlayerController.currentEpisode = previous.episode;
    harness.restore();
  }
});

test("AVPlay connection retry keeps the position if the clock resets during backoff", async (t) => {
  const harness = createPlayerHarness();
  const { screen } = harness;
  let current = 35.56;
  try {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    t.mock.method(console, "warn", () => {});
    PlayerController.avplayActive = true;
    attachPlayStreamByUrlHarness(harness);
    const recovery = createPlayerScreenMethods36();
    Object.assign(screen, {
      hasPresentedPlaybackFrame: true,
      getPlaybackCurrentSeconds: () => current,
      cancelTizenAvPlayConnectionRetryBudgetReset:
        recovery.cancelTizenAvPlayConnectionRetryBudgetReset,
      armPostValidationRecoveryValidation: recovery.armPostValidationRecoveryValidation
    });
    const restart = t.mock.method(screen, "playStreamByUrl");
    assert.equal(recovery.scheduleTizenAvPlayConnectionErrorRetry.call(screen), true);
    current = 0;
    t.mock.timers.tick(1500);
    assert.equal(restart.mock.callCount(), 1);
    await restart.mock.calls[0].result;
    assert.equal(screen.pendingPlaybackRestore?.timeSeconds, 35.56);
  } finally {
    harness.restore();
  }
});

test("a retry snapshot cannot replace a pending resume when the native clock reads zero", async () => {
  const harness = createPlayerHarness();
  const { screen } = harness;
  try {
    PlayerController.avplayActive = true;
    attachPlayStreamByUrlHarness(harness);
    const restore = { progressPercent: 50, paused: true, attempts: 0 };
    screen.pendingPlaybackRestore = restore;
    await screen.playStreamByUrl(screen.activePlaybackUrl, {
      preservePlaybackState: true,
      recoveryPositionSeconds: 35.56,
      forceEngine: "tizen-avplay"
    });
    assert.equal(screen.pendingPlaybackRestore, restore);
  } finally {
    harness.restore();
  }
});

test("a reopened stream clock below one second still resumes at the captured position", async () => {
  const harness = createPlayerHarness();
  const { screen } = harness;
  try {
    PlayerController.avplayActive = true;
    attachPlayStreamByUrlHarness(harness);
    screen.pendingPlaybackRestore = null;
    screen.getPlaybackCurrentSeconds = () => 0.4;
    await screen.playStreamByUrl(screen.activePlaybackUrl, {
      preservePlaybackState: true,
      recoveryPositionSeconds: 35.56,
      forceEngine: "tizen-avplay"
    });
    assert.equal(screen.pendingPlaybackRestore?.timeSeconds, 35.56);
  } finally {
    harness.restore();
  }
});
