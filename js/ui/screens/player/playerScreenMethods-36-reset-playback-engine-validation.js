import * as internals from "./playerScreenContext.js";
import { VegaTorrentService } from "../../../core/p2p/vegaTorrentService.js";
import { toCurrentCncVerseHlsUrl } from "./legacyCncVerseHlsUrl.js";

// Android TV lets Media3 DefaultLoadErrorHandlingPolicy(6) retry 6 times with
// 1s..5s backoff, then runs attemptAutoRetry (2 x 1.5s) before failing. Samsung
// AVPlay tears down the native session on the first transport error without
// loader retries, so each retry reopens it on that bounded schedule.
const TIZEN_AVPLAY_CONNECTION_RETRY_DELAYS_MS = [1000, 2000, 3000, 4000, 5000, 5000, 1500, 1500];
const TIZEN_AVPLAY_CONNECTION_RETRY_MAX_ATTEMPTS = TIZEN_AVPLAY_CONNECTION_RETRY_DELAYS_MS.length;
const TIZEN_AVPLAY_CONNECTION_RETRY_STABLE_RESET_DELAY_MS = 5000;
// A healthy direct AVPlay session does not rebuffer repeatedly. Three stalls
// inside this window on the same validated URL mean the native session is in
// a drain/refill loop and needs the local proxy transport instead of another
// direct reopen.
const TIZEN_AVPLAY_REBUFFER_LOOP_WINDOW_MS = 180000;
const TIZEN_AVPLAY_REBUFFER_LOOP_MIN_STALLS = 3;

export function createPlayerScreenMethods36() {
  const {
    PlayerController,
    Environment,
    requestWebOsCompanionService,
    STARTUP_PLAYBACK_ADVANCE_EPSILON_SECONDS,
    PLAYBACK_ENGINE_VALIDATION_WINDOW_MS,
    PLAYBACK_ENGINE_VALIDATION_MAX_PROGRESS_GAP_SECONDS,
    POST_VALIDATION_SAME_ENGINE_RECOVERY_MAX_ATTEMPTS,
    logEngineFsDebug
  } = internals;

  return {
    resetPlaybackEngineValidation() {
      this.playbackEngineValidationEngine = "";
      this.playbackEngineValidationStartedAt = 0;
      this.playbackEngineValidationStartSeconds = null;
      this.playbackEngineValidationLastSeconds = null;
      this.playbackEngineValidationProgressSeconds = 0;
      this.playbackEngineValidated = false;
      this.postValidationRecoveryValidationActive = false;
      this.postValidationSameEngineRecoveryAttempts = 0;
    },
    retryCurrentStreamFromStartAfter416() {
      if (this.hasRetriedCurrentStreamAfter416) {
        return false;
      }
      const retryUrl = String(this.activePlaybackUrl || "").trim();
      const currentEngine = String(PlayerController.playbackEngine || "").trim();
      if (!retryUrl || !currentEngine || currentEngine === "none") {
        return false;
      }

      // Android retries a 416 once from position 0 and clears the resume
      // position: the requested range is outside the currently available
      // window, so replaying the same seek would fail again.
      this.hasRetriedCurrentStreamAfter416 = true;
      this.pendingPlaybackRestore = null;
      this.lastPlaybackErrorAt = 0;
      this.loadingVisible = true;
      this.paused = false;
      this.sourcesError = null;
      this.updateLoadingVisibility();

      const sourceCandidate = this.getStreamCandidateByUrl(retryUrl) || this.getCurrentStreamCandidate();
      const currentBridgeUrl = toCurrentCncVerseHlsUrl(retryUrl);
      if (currentBridgeUrl) {
        const bridgeCandidate = sourceCandidate ? { ...sourceCandidate, url: currentBridgeUrl } : null;
        if (Array.isArray(this.streamCandidates)) {
          this.streamCandidates = this.streamCandidates.map((entry) =>
            entry?.url === retryUrl ? { ...entry, url: currentBridgeUrl } : entry
          );
        }
        console.warn("Playback request returned HTTP 416; retrying the current source through the current bridge route once", {
          from: retryUrl,
          to: currentBridgeUrl,
          engine: currentEngine
        });
        void this.playStreamByUrl(currentBridgeUrl, {
          preservePanel: true,
          resetSilentAudioState: false,
          forceEngine: currentEngine,
          sourceCandidate: bridgeCandidate
        });
        return true;
      }

      console.warn("Playback request returned HTTP 416; retrying the current source from the start once", {
        url: retryUrl,
        engine: currentEngine
      });
      void this.playStreamByUrl(retryUrl, {
        preservePanel: true,
        resetSilentAudioState: false,
        forceEngine: currentEngine,
        sourceCandidate
      });
      return true;
    },
    resetPostValidationRecoveryValidationWindow() {
      if (!this.postValidationRecoveryValidationActive) {
        return;
      }
      this.playbackEngineValidationStartedAt = 0;
      this.playbackEngineValidationStartSeconds = null;
      this.playbackEngineValidationLastSeconds = null;
      this.playbackEngineValidationProgressSeconds = 0;
    },
    armPostValidationRecoveryValidation() {
      if (!this.playbackEngineValidated) {
        return;
      }
      this.postValidationRecoveryValidationActive = true;
      this.resetPostValidationRecoveryValidationWindow();
    },
    beginPlaybackEngineValidation() {
      if (!this.hasPresentedPlaybackFrame || (this.playbackEngineValidated && !this.postValidationRecoveryValidationActive)) {
        return;
      }
      const currentEngine = String(PlayerController.playbackEngine || "").trim();
      if (!currentEngine || !this.activePlaybackUrl) {
        return;
      }
      const currentSeconds = Number(this.getPlaybackCurrentSeconds());
      if (!Number.isFinite(currentSeconds) || currentSeconds < 0) {
        return;
      }
      if (this.playbackEngineValidationEngine !== currentEngine) {
        this.playbackEngineValidationEngine = currentEngine;
        this.playbackEngineValidationStartedAt = Date.now();
        this.playbackEngineValidationStartSeconds = currentSeconds;
        this.playbackEngineValidationLastSeconds = currentSeconds;
        this.playbackEngineValidationProgressSeconds = 0;
        this.postValidationSameEngineRecoveryAttempts = 0;
      } else if (!Number(this.playbackEngineValidationStartedAt || 0)) {
        this.playbackEngineValidationStartedAt = Date.now();
        this.playbackEngineValidationStartSeconds = currentSeconds;
        this.playbackEngineValidationLastSeconds = currentSeconds;
        this.playbackEngineValidationProgressSeconds = 0;
      }
    },
    recordPlaybackEngineValidationProgress(currentSeconds = this.getPlaybackCurrentSeconds()) {
      if (!this.hasPresentedPlaybackFrame || (this.playbackEngineValidated && !this.postValidationRecoveryValidationActive)) {
        return;
      }
      const current = Number(currentSeconds);
      if (!Number.isFinite(current) || current < 0) {
        return;
      }
      this.beginPlaybackEngineValidation();
      if (!this.playbackEngineValidationEngine) {
        return;
      }
      const last = Number(this.playbackEngineValidationLastSeconds);
      if (!Number.isFinite(last)) {
        this.playbackEngineValidationLastSeconds = current;
        return;
      }
      const delta = current - last;
      if (delta < -STARTUP_PLAYBACK_ADVANCE_EPSILON_SECONDS || delta > PLAYBACK_ENGINE_VALIDATION_MAX_PROGRESS_GAP_SECONDS) {
        this.playbackEngineValidationStartedAt = Date.now();
        this.playbackEngineValidationStartSeconds = current;
        this.playbackEngineValidationProgressSeconds = 0;
      } else if (delta > STARTUP_PLAYBACK_ADVANCE_EPSILON_SECONDS) {
        this.playbackEngineValidationProgressSeconds += delta;
      }
      this.playbackEngineValidationLastSeconds = current;
    },
    updatePlaybackEngineValidation() {
      this.beginPlaybackEngineValidation();
      const engineAlreadyValidated = Boolean(this.playbackEngineValidated);
      if (this.playbackEngineValidated && !this.postValidationRecoveryValidationActive) {
        return true;
      }
      const currentEngine = String(PlayerController.playbackEngine || "").trim();
      const validationEngine = String(this.playbackEngineValidationEngine || "").trim();
      const startedAt = Number(this.playbackEngineValidationStartedAt || 0);
      if (!currentEngine || currentEngine !== validationEngine || !startedAt) {
        return engineAlreadyValidated;
      }
      if (Date.now() - startedAt < PLAYBACK_ENGINE_VALIDATION_WINDOW_MS) {
        return engineAlreadyValidated;
      }
      if (Number(this.playbackEngineValidationProgressSeconds || 0) < PLAYBACK_ENGINE_VALIDATION_WINDOW_MS / 1000) {
        return engineAlreadyValidated;
      }
      if (Number(this.lastPlaybackProgressAt || 0) < startedAt) {
        return engineAlreadyValidated;
      }
      if (this.playbackEngineValidated) {
        this.postValidationRecoveryValidationActive = false;
        this.postValidationSameEngineRecoveryAttempts = 0;
      } else {
        this.playbackEngineValidated = true;
      }
      this.tizenAvPlayConnectionRetryAttempts = 0;
      return true;
    },
    isPlaybackEngineValidated() {
      return this.updatePlaybackEngineValidation();
    },
    recoverValidatedPlaybackOnStall() {
      if (!this.isPlaybackEngineValidated()) {
        return false;
      }
      const stalledPlaybackUrl = String(this.activePlaybackUrl || "").trim();
      const currentEngine = String(PlayerController.playbackEngine || "").trim();
      if (!stalledPlaybackUrl || !currentEngine || currentEngine === "none") {
        return false;
      }
      if (
        Environment?.isTizen?.() &&
        currentEngine === "tizen-avplay" &&
        PlayerController.isLivePlaybackItemType?.() !== true &&
        this.retryTizenAvPlayThroughLocalProxy?.({
          allowAfterFirstFrame: true,
          reason: "validated-stall"
        })
      ) {
        return true;
      }
      if (Environment?.isTizen?.() && currentEngine !== "tizen-avplay" && PlayerController.isLivePlaybackItemType?.() !== true) {
        // hls.js cannot recover from some mid-playback stalls (for example a
        // forward seek on Tizen); AVPlay plays the same HLS source natively.
        const avplayEngine =
          typeof PlayerController.getPlatformAvplayEngineName === "function"
            ? PlayerController.getPlatformAvplayEngineName()
            : "tizen-avplay";
        const targetEngine =
          currentEngine !== avplayEngine && typeof PlayerController.getAlternativePlaybackEngine === "function"
            ? PlayerController.getAlternativePlaybackEngine(stalledPlaybackUrl)
            : null;
        if (targetEngine) {
          const sourceCandidate = this.getStreamCandidateByUrl(stalledPlaybackUrl) || this.getCurrentStreamCandidate();
          console.warn("Playback stalled after engine validation; switching player engine", {
            url: stalledPlaybackUrl,
            from: currentEngine,
            to: targetEngine
          });
          this.armPostValidationRecoveryValidation();
          void this.playStreamByUrl(stalledPlaybackUrl, {
            preservePanel: true,
            preservePlaybackState: true,
            resetSilentAudioState: false,
            preservePlaybackRecoveryState: true,
            forceEngine: targetEngine,
            sourceCandidate
          });
          return true;
        }
      }
      if (Number(this.postValidationSameEngineRecoveryAttempts || 0) >= POST_VALIDATION_SAME_ENGINE_RECOVERY_MAX_ATTEMPTS) {
        return false;
      }

      const sourceCandidate = this.getStreamCandidateByUrl(stalledPlaybackUrl) || this.getCurrentStreamCandidate();
      this.postValidationSameEngineRecoveryAttempts = Number(this.postValidationSameEngineRecoveryAttempts || 0) + 1;
      console.warn("Playback stalled after engine validation; retrying the same engine", {
        url: stalledPlaybackUrl,
        engine: currentEngine,
        attempt: this.postValidationSameEngineRecoveryAttempts,
        limit: POST_VALIDATION_SAME_ENGINE_RECOVERY_MAX_ATTEMPTS
      });
      this.armPostValidationRecoveryValidation();
      void this.playStreamByUrl(stalledPlaybackUrl, {
        preservePanel: true,
        preservePlaybackState: true,
        resetSilentAudioState: false,
        preservePlaybackRecoveryState: true,
        forceEngine: currentEngine,
        sourceCandidate
      });
      return true;
    },
    // Android's ExoPlayer plays any HTTP server; Samsung AVPlay stalls when a
    // server (e.g. an add-on proxy) sends lowercase Content-Range and the MP4
    // index is at the end. The local proxy rewrites the response headers, so
    // a direct AVPlay start that gets stuck is retried through it once.
    canRetryTizenAvPlayThroughLocalProxy({ allowAfterFirstFrame = false } = {}) {
      const url = String(this.activePlaybackUrl || "").trim();
      const route = PlayerController.lastTizenAvPlayRoute;
      return Boolean(
        url &&
        route?.url === url &&
        !route.viaLocalProxy &&
        /^https?:\/\//i.test(url) &&
        (allowAfterFirstFrame || !this.hasPresentedPlaybackFrame) &&
        !this.currentEngineFsStream &&
        // The converted file already comes from the local service: reopening it
        // only throws away the conversion (#2103).
        !PlayerController.isPlayingTizenConvertedAudio?.() &&
        this.tizenLocalProxyRequiredUrl !== url
      );
    },
    maybeRecoverTizenAvPlayRebufferLoop() {
      if (
        !Environment?.isTizen?.() ||
        !this.hasPresentedPlaybackFrame ||
        this.paused ||
        this.seekLoading ||
        this.bufferingActive ||
        this.currentEngineFsStream ||
        String(PlayerController.playbackEngine || "").trim() !== "tizen-avplay" ||
        PlayerController.isLivePlaybackItemType?.() === true ||
        !this.isPlaybackEngineValidated() ||
        !this.canRetryTizenAvPlayThroughLocalProxy({ allowAfterFirstFrame: true })
      ) {
        return false;
      }
      const retryUrl = String(this.activePlaybackUrl || "").trim();
      const now = Date.now();
      if (this.tizenAvPlayRebufferLoopUrl !== retryUrl) {
        this.tizenAvPlayRebufferLoopUrl = retryUrl;
        this.tizenAvPlayRebufferLoopAt = [];
      }
      const recentStalls = (Array.isArray(this.tizenAvPlayRebufferLoopAt) ? this.tizenAvPlayRebufferLoopAt : []).filter(
        (stalledAt) => now - Number(stalledAt || 0) <= TIZEN_AVPLAY_REBUFFER_LOOP_WINDOW_MS
      );
      recentStalls.push(now);
      this.tizenAvPlayRebufferLoopAt = recentStalls;
      if (recentStalls.length < TIZEN_AVPLAY_REBUFFER_LOOP_MIN_STALLS) {
        return false;
      }
      return this.retryTizenAvPlayThroughLocalProxy({
        allowAfterFirstFrame: true,
        reason: "rebuffer-loop"
      });
    },
    retryTizenAvPlayThroughLocalProxy({ allowAfterFirstFrame = false, reason = "startup" } = {}) {
      if (!this.canRetryTizenAvPlayThroughLocalProxy({ allowAfterFirstFrame })) {
        return false;
      }
      const retryUrl = String(this.activePlaybackUrl || "").trim();
      const preservePresentedPlayback = Boolean(allowAfterFirstFrame && this.hasPresentedPlaybackFrame);
      this.tizenLocalProxyRequiredUrl = retryUrl;
      this.tizenAvPlayRebufferLoopAt = [];
      this.lastPlaybackErrorAt = 0;
      this.loadingVisible = true;
      this.paused = false;
      this.sourcesError = null;
      this.updateLoadingVisibility();
      console.warn(
        preservePresentedPlayback
          ? "Tizen AVPlay direct playback stalled repeatedly; retrying through the local proxy"
          : "Tizen AVPlay could not start the source directly; retrying through the local proxy",
        {
          url: retryUrl,
          reason
        }
      );
      if (preservePresentedPlayback) {
        this.armPostValidationRecoveryValidation?.();
      }
      void this.playStreamByUrl(retryUrl, {
        preservePanel: true,
        preservePlaybackState: true,
        preservePlaybackRecoveryState: preservePresentedPlayback,
        resetSilentAudioState: false,
        preservePendingRestore: Boolean(this.pendingPlaybackRestore),
        forceEngine: PlayerController.getPlatformAvplayEngineName(),
        sourceCandidate: this.getStreamCandidateByUrl(retryUrl) || this.getCurrentStreamCandidate()
      });
      return true;
    },
    scheduleTizenAvPlayConnectionErrorRetry({ engine = "" } = {}) {
      this.cancelTizenAvPlayConnectionRetryBudgetReset();
      const retryUrl = String(this.activePlaybackUrl || "").trim();
      const liveEngine = String(PlayerController.playbackEngine || "").trim();
      const requestedEngine = String(engine || "").trim();
      const currentEngine = liveEngine && liveEngine !== "none" ? liveEngine : requestedEngine;
      const currentAttempt = Number(this.tizenAvPlayConnectionRetryAttempts || 0);
      if (this.tizenAvPlayConnectionRetryTimer) {
        return true;
      }
      if (
        !retryUrl ||
        currentEngine !== "tizen-avplay" ||
        !this.hasPresentedPlaybackFrame ||
        this.currentEngineFsStream ||
        currentAttempt >= TIZEN_AVPLAY_CONNECTION_RETRY_MAX_ATTEMPTS
      ) {
        return false;
      }

      const sourceCandidate = this.getStreamCandidateByUrl(retryUrl) || this.getCurrentStreamCandidate();
      // Samsung can reset the native clock to zero during the retry delay or after onPrepareError.
      const livePositionSeconds = Number(this.getPlaybackCurrentSeconds?.() || 0);
      const pendingRestoreSeconds = Number(this.pendingPlaybackRestore?.timeSeconds || 0);
      const recoveryPositionSeconds =
        Number.isFinite(livePositionSeconds) && livePositionSeconds > 0
          ? livePositionSeconds
          : Number.isFinite(pendingRestoreSeconds) && pendingRestoreSeconds > 0
            ? pendingRestoreSeconds
            : 0;
      const attempt = currentAttempt + 1;
      const retryDelayMs =
        TIZEN_AVPLAY_CONNECTION_RETRY_DELAYS_MS[currentAttempt] ??
        TIZEN_AVPLAY_CONNECTION_RETRY_DELAYS_MS[TIZEN_AVPLAY_CONNECTION_RETRY_DELAYS_MS.length - 1];
      this.tizenAvPlayConnectionRetryAttempts = attempt;
      this.armPostValidationRecoveryValidation();
      this.clearPlaybackStallGuard();
      this.loadingVisible = true;
      this.bufferingActive = true;
      this.sourcesError = null;
      this.updateLoadingVisibility();
      this.updateMediaSessionPlaybackState();

      const mountToken = Number(this.playerMountToken || 0);
      console.warn("Tizen AVPlay connection failed; retrying the same stream", {
        engine: currentEngine,
        attempt,
        limit: TIZEN_AVPLAY_CONNECTION_RETRY_MAX_ATTEMPTS,
        delayMs: retryDelayMs
      });
      this.tizenAvPlayConnectionRetryTimer = setTimeout(() => {
        this.tizenAvPlayConnectionRetryTimer = null;
        const activeEngine = String(PlayerController.playbackEngine || "").trim();
        if (
          !this.isActiveMountToken(mountToken) ||
          String(this.activePlaybackUrl || "").trim() !== retryUrl ||
          this.currentEngineFsStream ||
          (activeEngine && activeEngine !== "none" && activeEngine !== currentEngine)
        ) {
          return;
        }
        void this.playStreamByUrl(retryUrl, {
          preservePanel: true,
          preservePlaybackState: true,
          resetSilentAudioState: false,
          preservePlaybackRecoveryState: true,
          preserveTizenAvPlayConnectionRetryState: true,
          recoveryPositionSeconds,
          forceEngine: currentEngine,
          sourceCandidate,
          mountToken
        });
      }, retryDelayMs);
      return true;
    },
    scheduleTizenAvPlayConnectionRetryBudgetReset() {
      const retryUrl = String(this.activePlaybackUrl || "").trim();
      const currentEngine = String(PlayerController.playbackEngine || "").trim();
      if (
        !this.tizenAvPlayConnectionRetryAttempts ||
        this.tizenAvPlayConnectionRetryBudgetResetTimer ||
        !retryUrl ||
        currentEngine !== "tizen-avplay" ||
        !this.hasPresentedPlaybackFrame ||
        this.currentEngineFsStream ||
        this.paused
      ) {
        return false;
      }

      const mountToken = Number(this.playerMountToken || 0);
      this.tizenAvPlayConnectionRetryBudgetResetTimer = setTimeout(() => {
        this.tizenAvPlayConnectionRetryBudgetResetTimer = null;
        if (
          !this.isActiveMountToken(mountToken) ||
          String(this.activePlaybackUrl || "").trim() !== retryUrl ||
          String(PlayerController.playbackEngine || "").trim() !== currentEngine ||
          !this.hasPresentedPlaybackFrame ||
          this.currentEngineFsStream ||
          this.paused ||
          !PlayerController.isPlaying
        ) {
          return;
        }
        this.tizenAvPlayConnectionRetryAttempts = 0;
      }, TIZEN_AVPLAY_CONNECTION_RETRY_STABLE_RESET_DELAY_MS);
      return true;
    },
    cancelTizenAvPlayConnectionRetryBudgetReset() {
      if (this.tizenAvPlayConnectionRetryBudgetResetTimer) {
        clearTimeout(this.tizenAvPlayConnectionRetryBudgetResetTimer);
        this.tizenAvPlayConnectionRetryBudgetResetTimer = null;
      }
    },
    markPlaybackProgress() {
      const currentSeconds = this.getPlaybackCurrentSeconds();
      const rawBufferingBaseline = this.bufferingSpinnerBaselineSeconds;
      const bufferingBaselineSeconds = rawBufferingBaseline == null ? NaN : Number(rawBufferingBaseline);
      const bufferingRecovered =
        this.bufferingActive &&
        Number.isFinite(currentSeconds) &&
        Number.isFinite(bufferingBaselineSeconds) &&
        currentSeconds > bufferingBaselineSeconds + STARTUP_PLAYBACK_ADVANCE_EPSILON_SECONDS;
      if (bufferingRecovered) {
        this.bufferingActive = false;
        this.clearBufferingSpinnerTimer();
      }
      if (typeof PlayerController.recordProgressSnapshot === "function") {
        PlayerController.recordProgressSnapshot(
          Math.floor(currentSeconds * 1000),
          Math.floor(this.getPlaybackDurationSeconds() * 1000),
          typeof PlayerController.createProgressContext === "function" ? PlayerController.createProgressContext() : null
        );
      }
      if (this.seekLoading) {
        this.completeSeekLoadingIfReady();
      }
      this.bufferingSpinnerBaselineSeconds = currentSeconds;
      this.lastPlaybackProgressAt = Date.now();
      this.beginPlaybackEngineValidation();
      this.recordPlaybackEngineValidationProgress(currentSeconds);
      this.updatePlaybackEngineValidation();
      this.engineFsStallExtensions = 0;
      this.lastEngineFsStallStats = null;
      if (bufferingRecovered) {
        this.updateLoadingVisibility();
      }
      this.scheduleBufferingSpinnerRefresh();
      // Audio startup can finish after the last playing event. Reconsider the
      // initial advisory on actual progress rather than waiting for a later seek.
      if (!this.parentalGuideShown && !this.isBufferingForPauseOverlay()) {
        this.maybeShowParentalGuideOverlay();
      }
    },
    getCurrentEngineFsStatsUrl() {
      const state = this.currentEngineFsStream || null;
      const playbackUrl = String(state?.playbackUrl || this.activePlaybackUrl || "").trim();
      const infoHash = String(state?.infoHash || "")
        .trim()
        .toLowerCase();
      const fileIdx = Number(state?.fileIdx);
      if (!playbackUrl || !/^[0-9a-f]{40}$/.test(infoHash) || !Number.isFinite(fileIdx) || fileIdx < 0) {
        return "";
      }
      try {
        const parsed = new URL(playbackUrl);
        return `${parsed.origin}/${encodeURIComponent(infoHash)}/${String(fileIdx)}/stats.json`;
      } catch (_) {
        return "";
      }
    },
    async fetchCurrentEngineFsStats({ timeoutMs = 3500 } = {}) {
      if (VegaTorrentService.isAvailable()) {
        return this.currentEngineFsStream ? VegaTorrentService.stats().catch(() => null) : null;
      }
      const statsUrl = this.getCurrentEngineFsStatsUrl();
      if (!statsUrl) {
        return null;
      }
      const controller = typeof AbortController === "function" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), Math.max(250, Number(timeoutMs || 3500))) : 0;
      try {
        const response = await fetch(statsUrl, {
          cache: "no-cache",
          signal: controller?.signal
        });
        if (!response || !response.ok) {
          return null;
        }
        return await response.json().catch(() => null);
      } catch (error) {
        if (this.currentEngineFsStream) {
          logEngineFsDebug("EngineFS stats unavailable; requesting runtime recovery", {
            statsUrl,
            error: String(error?.message || error || "")
          });
          try {
            await requestWebOsCompanionService({ method: "status", parameters: {} });
          } catch (_) {
            // Recovery is best-effort; retry logic will decide the next step.
          }
        }
        return null;
      } finally {
        if (timer) {
          clearTimeout(timer);
        }
      }
    },
    getEngineFsStallSnapshot(stats = null) {
      if (!stats || typeof stats !== "object") {
        return null;
      }
      const readNumber = (keys = [], fallback = 0) => {
        for (const key of keys) {
          const parsed = Number(stats[key]);
          if (Number.isFinite(parsed)) {
            return parsed;
          }
        }
        return fallback;
      };
      const readOptionalNumber = (keys = []) => {
        for (const key of keys) {
          if (stats[key] == null) {
            continue;
          }
          const parsed = Number(stats[key]);
          if (Number.isFinite(parsed)) {
            return parsed;
          }
        }
        return null;
      };
      const progress = readNumber(["streamProgress", "progress"], -1);
      const downloaded = readNumber(["downloaded", "downloadedBytes"], -1);
      const downloadSpeed = readNumber(["downloadSpeed", "speed"], 0);
      const uploadSpeed = readNumber(["uploadSpeed"], 0);
      const peers = readNumber(["peerCount", "peers"], 0);
      const unique = readNumber(["uniquePeerCount", "unique"], 0);
      const connectionTries = readNumber(["connectionTries", "tries"], 0);
      const seeds = readOptionalNumber(["seedCount", "seeds", "seeders"]);
      return {
        progress,
        downloaded,
        downloadSpeed,
        uploadSpeed,
        peers,
        unique,
        connectionTries,
        seeds,
        peerSearchRunning: Boolean(stats.peerSearchRunning ?? stats.peerSearch),
        swarmPaused: stats.swarmPaused === true,
        streamName: String(stats.streamName || "")
      };
    }
  };
}
