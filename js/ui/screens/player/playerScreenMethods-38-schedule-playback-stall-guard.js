import * as internals from "./playerScreenContext.js";

// Android keeps the same player buffering/retrying while the network is slow.
// Reopening a live AVPlay session costs a full 4K reopen and seek, so give the
// native session this extra window before falling back to stream recovery.
// A live channel has no position to lose and falls out of its window meanwhile.
const TIZEN_AVPLAY_ALIVE_STALL_EXTENSION_MS = 60000;
// The local audio conversion service converts the selected DTS/TrueHD track
// on demand and owns its own failure fallback. Restarting the source here
// would tear down and restart that conversion from scratch.
const WEBOS_AUDIO_CONVERSION_STALL_EXTENSION_MS = 30000;
// Android PlayerStallWatchdogPolicy.SAME_STALL_DISTANCE_MS: one rebuild per spot.
const SAME_STALL_DISTANCE_SECONDS = 10;
// How long a position is watched before a full buffer counts as stuck.
const FULL_BUFFER_CONFIRM_MS = 2000;
const FULL_BUFFER_ADVANCE_EPSILON_SECONDS = 0.25;
// A file cut short has no data at its last saved position, so go back a little.
const REJECTED_RESUME_BACKOFF_MS = 5000;

export function createPlayerScreenMethods38() {
  const {
    PlayerController,
    isRecoverableHlsFragmentTimeout,
    isExpiredStreamUrl,
    isTerminalHlsHttpStatus,
    Environment,
    WEBOS_NATIVE_STARTUP_LOADING_EXTENSION_MS,
    WEBOS_HLS_PLAYBACK_RECOVERY_MAX_ATTEMPTS,
    logEngineFsDebug
  } = internals;

  return {
    // Android rebuilds the player in place when the buffer is full and playback
    // still does not move. Live streams have no duration and are left alone.
    canRebuildAfterFullBufferStall(positionSeconds) {
      if (
        !Number.isFinite(positionSeconds) ||
        this.startupAudioGateActive ||
        PlayerController.isLivePlaybackItemType?.() === true ||
        PlayerController.isPlaybackEnded?.() ||
        PlayerController.isWebOsDtsAudioBuffering?.() ||
        // Also false while the duration is unknown.
        !(Number(this.getPlaybackDurationSeconds?.()) - positionSeconds > 1)
      ) {
        return false;
      }
      const last = this.fullBufferRebuild;
      const spot = this.fullBufferStallSpot(positionSeconds);
      return !(last?.url === this.activePlaybackUrl && Math.abs(last.seconds - spot) < SAME_STALL_DISTANCE_SECONDS);
    },
    // Before the resume seek lands, the clock is still at zero.
    fullBufferStallSpot(positionSeconds) {
      return positionSeconds > 1 ? positionSeconds : Number(this.pendingPlaybackRestore?.timeSeconds) || positionSeconds;
    },
    rebuildPlaybackAfterFullBufferStall(positionSeconds) {
      const url = this.activePlaybackUrl;
      this.fullBufferRebuild = { url, seconds: this.fullBufferStallSpot(positionSeconds) };
      console.warn("Playback is stuck with a full buffer; rebuilding the player", {
        url,
        engine: PlayerController.playbackEngine,
        positionSeconds
      });
      const existingRestore = this.pendingPlaybackRestore;
      if (positionSeconds > 1 || !existingRestore) {
        this.pendingPlaybackRestore =
          positionSeconds > 0 ? { timeSeconds: positionSeconds, paused: false, attempts: 0, lastAttemptAt: 0 } : null;
      }
      this.reopenCurrentPlayback();
    },
    // AVPlay refused a position. During playback go back to where the video was.
    // For a resume try once slightly earlier, then from the beginning. Each
    // attempt needs a new native session.
    reopenAfterRejectedSeek({ targetMs, returnMs = null }) {
      const duringPlayback = returnMs !== null;
      const lastRetryMs = Number(this.rejectedResumeRetryMs || 0);
      const alreadyRetried = lastRetryMs > 0 && Math.abs(targetMs - lastRetryMs) < 1000;
      // Close to the beginning there is nothing earlier to try.
      if (!this.activePlaybackUrl || (!duringPlayback && !alreadyRetried && targetMs <= REJECTED_RESUME_BACKOFF_MS)) return;
      const retryMs = duringPlayback ? returnMs : alreadyRetried ? 0 : targetMs - REJECTED_RESUME_BACKOFF_MS;
      this.rejectedResumeRetryMs = duringPlayback ? 0 : retryMs;
      console.warn("Tizen AVPlay rejected the position; reopening the file", { targetMs, retryMs });
      this.pendingPlaybackRestore =
        retryMs > 0 ? { timeSeconds: retryMs / 1000, paused: Boolean(this.paused), attempts: 0, lastAttemptAt: 0 } : null;
      this.clearSeekLoading();
      PlayerController.teardownAvPlay();
      this.reopenCurrentPlayback();
    },
    // Opens the same file again, at the pending restore position if there is one.
    reopenCurrentPlayback() {
      const url = this.activePlaybackUrl;
      const engine = String(PlayerController.playbackEngine || "");
      void this.playStreamByUrl(url, {
        preservePanel: true,
        preservePendingRestore: Boolean(this.pendingPlaybackRestore),
        resetSilentAudioState: false,
        preservePlaybackRecoveryState: this.hasPresentedPlaybackFrame,
        forceEngine: engine && engine !== "none" ? engine : null,
        sourceCandidate: this.getStreamCandidateByUrl(url) || this.getCurrentStreamCandidate()
      });
    },
    schedulePlaybackStallGuard({ timeoutMs: timeoutOverrideMs = null, tizenAvPlayStallExtensions = 0, fullBufferAtSeconds = null } = {}) {
      this.clearPlaybackStallGuard();
      if (this.isExternalFrameMode() || !this.activePlaybackUrl) {
        return;
      }
      const startup = !this.hasPresentedPlaybackFrame;
      const timeoutMs =
        Number.isFinite(Number(timeoutOverrideMs)) && Number(timeoutOverrideMs) > 0
          ? Number(timeoutOverrideMs)
          : this.getPlaybackStallTimeoutMs({ startup });
      const waitStartedAt = Date.now();
      this.playbackStallTimer = setTimeout(async () => {
        this.playbackStallTimer = null;
        // A native player can advance a fraction of a second after "waiting",
        // which ends the buffering state, and then stop without another event.
        if (
          !startup &&
          !this.paused &&
          !this.bufferingActive &&
          Number(PlayerController.getPlaybackReadyState?.() ?? 4) < 3 &&
          Date.now() - Number(this.lastPlaybackProgressAt || Date.now()) > timeoutMs / 2
        ) {
          this.bufferingActive = true;
          this.updateLoadingVisibility();
        }
        if (
          this.isExternalFrameMode() ||
          (!this.loadingVisible && !this.bufferingActive) ||
          // During startup only a pause that PLAY can end counts: PLAY starts this timer again.
          (this.paused && (!startup || this.getPlaybackControlPaused())) ||
          !this.activePlaybackUrl
        ) {
          return;
        }

        // seekTo() can block the page past this timer. AVPlay accepts no other
        // call before it reports back, and the wait starts again after that (#2877).
        if (PlayerController.avplaySeekInFlight === true || Number(PlayerController.avplaySeekSettledAt || 0) > waitStartedAt) {
          this.schedulePlaybackStallGuard();
          return;
        }

        const nativeReadyState =
          typeof PlayerController.getPlaybackReadyState === "function"
            ? Number(PlayerController.getPlaybackReadyState() || 0)
            : Number(PlayerController.video?.readyState || 0);
        // A finished seek marks AVPlay ready even while it is still buffering.
        const readyState = PlayerController.avplayBufferingStartedAt > 0 ? Math.min(nativeReadyState, 1) : nativeReadyState;
        const stuckInFullBuffer = () => {
          const positionSeconds = Number(this.getPlaybackCurrentSeconds?.());
          if (readyState < 3 || !this.canRebuildAfterFullBufferStall(positionSeconds)) return false;
          if (fullBufferAtSeconds === null) {
            this.schedulePlaybackStallGuard({ timeoutMs: FULL_BUFFER_CONFIRM_MS, fullBufferAtSeconds: positionSeconds });
            return true;
          }
          if (Math.abs(positionSeconds - fullBufferAtSeconds) >= FULL_BUFFER_ADVANCE_EPSILON_SECONDS) return false;
          this.rebuildPlaybackAfterFullBufferStall(positionSeconds);
          return true;
        };
        if (startup) {
          if (this.markPlaybackPresentedAfterAdvance()) {
            this.loadingVisible = false;
            this.updateLoadingVisibility();
            this.updateUiTick();
            return;
          }
          if (!Environment.isWebOS() && (readyState >= 3 || (this.currentEngineFsStream && this.isEngineFsStartupReady()))) {
            if (stuckInFullBuffer()) return;
            this.schedulePlaybackStallGuard({ timeoutMs: 1000 });
            return;
          }
        }
        if (readyState >= 3 && !startup) {
          if (stuckInFullBuffer()) return;
          this.loadingVisible = false;
          this.bufferingActive = false;
          this.clearBufferingSpinnerTimer?.();
          this.updateLoadingVisibility();
          this.updateUiTick();
          return;
        }

        if (startup && this.currentEngineFsStream) {
          const stats = await this.fetchCurrentEngineFsStats();
          if (!stats && Environment.isWebOS() && this.scheduleEngineFsStartupRetry({ mediaErrorCode: 0, stats: null })) {
            return;
          }
          if (this.shouldDeferEngineFsStartupStall(stats)) {
            this.engineFsStallExtensions = Number(this.engineFsStallExtensions || 0) + 1;
            logEngineFsDebug("EngineFS startup still buffering; extending stall guard", {
              playbackUrl: this.activePlaybackUrl,
              extension: this.engineFsStallExtensions,
              stats: this.lastEngineFsStallStats
            });
            this.schedulePlaybackStallGuard({ timeoutMs: 12000 });
            return;
          }
        }

        const startupMediaErrorCode = Number(PlayerController.getLastPlaybackErrorCode?.() || 0);
        const networkState = Number(PlayerController.video?.networkState ?? 0);
        const startupHlsError =
          startup && typeof PlayerController.getLastHlsErrorDetail === "function" ? PlayerController.getLastHlsErrorDetail() : "";
        const lastHlsErrorDiagnostic =
          typeof PlayerController.getLastHlsErrorDiagnostic === "function" ? PlayerController.getLastHlsErrorDiagnostic() : null;
        const terminalHlsHttpStatus = Number(lastHlsErrorDiagnostic?.responseCode || 0);
        const terminalHlsHttpFailure = isTerminalHlsHttpStatus(terminalHlsHttpStatus);
        const terminalHlsErrorDetail = terminalHlsHttpFailure ? "HTTP " + terminalHlsHttpStatus : "";
        if (isExpiredStreamUrl(this.activePlaybackUrl)) {
          this.showExpiredStreamError(this.activePlaybackUrl, {
            sourceCandidate: this.getStreamCandidateByUrl(this.activePlaybackUrl) || this.getCurrentStreamCandidate(),
            reason: "stream-url-expired-during-stall"
          });
          return;
        }
        if (Environment.isWebOS() && Boolean(PlayerController.isWebOsDtsAudioBuffering?.())) {
          this.schedulePlaybackStallGuard({ timeoutMs: WEBOS_AUDIO_CONVERSION_STALL_EXTENSION_MS });
          return;
        }
        if (startup) {
          console.warn("[Nuvio playback] startup stall", {
            engine: String(PlayerController.playbackEngine || "unknown"),
            readyState,
            networkState,
            mediaErrorCode: startupMediaErrorCode || null,
            hlsError: startupHlsError || null
          });
        }
        if (
          startup &&
          Environment.isWebOS() &&
          !this.currentEngineFsStream &&
          String(PlayerController.playbackEngine || "") === "native-file" &&
          startupMediaErrorCode === 0 &&
          readyState === 0 &&
          networkState === 2 &&
          !this.webOsNativeStartupLoadingExtended
        ) {
          this.webOsNativeStartupLoadingExtended = true;
          console.info("webOS native playback is still loading; extending the startup stall guard", {
            url: this.activePlaybackUrl,
            timeoutMs: WEBOS_NATIVE_STARTUP_LOADING_EXTENSION_MS
          });
          this.schedulePlaybackStallGuard({
            timeoutMs: WEBOS_NATIVE_STARTUP_LOADING_EXTENSION_MS
          });
          return;
        }

        if (startup && this.retryTizenAvPlayThroughLocalProxy?.()) {
          return;
        }

        const currentPlaybackEngine = String(PlayerController.playbackEngine || "");
        const playbackEngineValidated = !startup && this.isPlaybackEngineValidated();
        let skipAutomaticPlaybackRecovery = false;

        if (playbackEngineValidated) {
          const tizenAvPlayState =
            Environment.isTizen() && currentPlaybackEngine === "tizen-avplay" && typeof PlayerController.getAvPlayState === "function"
              ? String(PlayerController.getAvPlayState() || "").toUpperCase()
              : "";
          if (
            tizenAvPlayState === "PLAYING" &&
            Number(tizenAvPlayStallExtensions || 0) < 1 &&
            PlayerController.isLivePlaybackItemType?.() !== true
          ) {
            console.warn("Tizen AVPlay session is still playing while buffering; deferring stream reopen", {
              url: this.activePlaybackUrl,
              engine: currentPlaybackEngine,
              state: tizenAvPlayState,
              extensionMs: TIZEN_AVPLAY_ALIVE_STALL_EXTENSION_MS
            });
            this.schedulePlaybackStallGuard({
              timeoutMs: TIZEN_AVPLAY_ALIVE_STALL_EXTENSION_MS,
              tizenAvPlayStallExtensions: Number(tizenAvPlayStallExtensions || 0) + 1
            });
            return;
          }
          if (this.recoverValidatedPlaybackOnStall()) {
            return;
          }
          // The current engine has already proven that it can play this source.
          // Do not switch engines after a later rebuffer; let the existing error
          // presentation handle a failed same-engine recovery.
          skipAutomaticPlaybackRecovery = true;
        }

        const recoverableHlsPlaybackStall =
          !startup &&
          !playbackEngineValidated &&
          Environment.isWebOS() &&
          currentPlaybackEngine === "hls.js" &&
          isRecoverableHlsFragmentTimeout(lastHlsErrorDiagnostic);
        const sameEngineHlsRecoveryPending =
          !startup &&
          !playbackEngineValidated &&
          Environment.isWebOS() &&
          currentPlaybackEngine === "hls.js" &&
          (recoverableHlsPlaybackStall || this.playbackRecoveryActive);
        // Match Android's post-first-frame rebuffer behavior: keep the current
        // playback engine for a transient network timeout and bound the retry.
        if (sameEngineHlsRecoveryPending) {
          if (Number(this.playbackRecoveryAttempts || 0) < WEBOS_HLS_PLAYBACK_RECOVERY_MAX_ATTEMPTS) {
            const stalledPlaybackUrl = this.activePlaybackUrl;
            const sourceCandidate = this.getStreamCandidateByUrl(stalledPlaybackUrl) || this.getCurrentStreamCandidate();
            const recoveryAttempt = Number(this.playbackRecoveryAttempts || 0) + 1;
            this.playbackRecoveryAttempts = recoveryAttempt;
            this.playbackRecoveryActive = true;
            console.warn("webOS HLS playback stalled; retrying the current hls.js engine", {
              url: stalledPlaybackUrl,
              engine: currentPlaybackEngine,
              attempt: recoveryAttempt,
              limit: WEBOS_HLS_PLAYBACK_RECOVERY_MAX_ATTEMPTS,
              hlsError: lastHlsErrorDiagnostic?.details || null
            });
            this.resetPlaybackEngineValidation();
            void this.playStreamByUrl(stalledPlaybackUrl, {
              preservePanel: true,
              preservePlaybackState: true,
              resetSilentAudioState: false,
              preservePlaybackRecoveryState: true,
              forceEngine: "hls.js",
              sourceCandidate
            });
            return;
          }
          this.playbackRecoveryActive = false;
          skipAutomaticPlaybackRecovery = true;
        }

        const targetEngine =
          !playbackEngineValidated && !terminalHlsHttpFailure && typeof PlayerController.getAlternativePlaybackEngine === "function"
            ? PlayerController.getAlternativePlaybackEngine(this.activePlaybackUrl)
            : null;
        if (targetEngine && !skipAutomaticPlaybackRecovery) {
          console.warn("Playback stalled; switching player engine", {
            url: this.activePlaybackUrl,
            from: PlayerController.playbackEngine,
            to: targetEngine
          });
          void this.playStreamByUrl(this.activePlaybackUrl, {
            preservePlaybackState: true,
            resetSilentAudioState: false,
            forceEngine: targetEngine
          });
          return;
        }

        if (
          startup &&
          Environment.isWebOS() &&
          !this.currentEngineFsStream &&
          String(PlayerController.playbackEngine || "") === "native-file" &&
          startupMediaErrorCode === 0 &&
          !startupHlsError &&
          readyState >= 3 &&
          (networkState === 1 || networkState === 2) &&
          Number(this.webOsNativeReadyStartupRetries || 0) < 1
        ) {
          this.webOsNativeReadyStartupRetries = Number(this.webOsNativeReadyStartupRetries || 0) + 1;
          const stalledPlaybackUrl = this.activePlaybackUrl;
          const sourceCandidate = this.getStreamCandidateByUrl(stalledPlaybackUrl) || this.getCurrentStreamCandidate();
          console.warn("webOS native playback is ready but has not started; retrying the current source once", {
            engine: PlayerController.playbackEngine,
            readyState,
            networkState
          });
          void this.playStreamByUrl(stalledPlaybackUrl, {
            preservePanel: true,
            preservePlaybackState: true,
            resetSilentAudioState: false,
            preserveStartupRecoveryState: true,
            sourceCandidate
          });
          return;
        }

        if (this.tryServerPlaybackFallback?.()) return;
        this.releaseStartupAudioGate({ resume: false });
        if (startup) {
          this.markPlaybackSourceFailed(this.activePlaybackUrl);
          const mediaErrorCode = startupMediaErrorCode;
          const sourceCandidate = this.getStreamCandidateByUrl(this.activePlaybackUrl) || this.getCurrentStreamCandidate();
          const startupErrorMessage = this.getStartupErrorMessage(mediaErrorCode, terminalHlsErrorDetail, sourceCandidate);
          this.showStartupError(startupErrorMessage, {
            mediaErrorCode,
            detail: terminalHlsErrorDetail,
            streamCandidate: sourceCandidate,
            playbackUrl: this.activePlaybackUrl,
            reason: "startup-stall"
          });
          if (this.currentEngineFsStream) {
            logEngineFsDebug("EngineFS playback stalled during startup; keeping torrent alive until player exit or source change", {
              reason: "playback-stall",
              infoHash: this.currentEngineFsStream.infoHash,
              fileIdx: this.currentEngineFsStream.fileIdx
            });
          }
          return;
        }

        if (Environment.isWebOS() && !skipAutomaticPlaybackRecovery) {
          const stalledPlaybackUrl = this.activePlaybackUrl;
          const sourceCandidate = this.getStreamCandidateByUrl(stalledPlaybackUrl) || this.getCurrentStreamCandidate();
          console.warn("Playback stalled on webOS; restarting the current source", {
            url: stalledPlaybackUrl,
            engine: PlayerController.playbackEngine
          });
          void this.playStreamByUrl(stalledPlaybackUrl, {
            preservePlaybackState: true,
            resetSilentAudioState: false,
            sourceCandidate
          });
          return;
        }

        this.loadingVisible = false;
        this.bufferingActive = false;
        this.clearBufferingSpinnerTimer?.();
        this.paused = true;
        this.dismissPauseOverlay();
        this.updateLoadingVisibility();
        this.updateMediaSessionPlaybackState();
        this.setControlsVisible(true, { focus: false });
        {
          const sourceCandidate = this.getStreamCandidateByUrl(this.activePlaybackUrl) || this.getCurrentStreamCandidate();
          const mediaErrorCode = Number(PlayerController.getLastPlaybackErrorCode?.() || 0);
          this.sourcesError = this.formatPlaybackErrorForSources(
            `${this.mediaErrorMessage(mediaErrorCode, terminalHlsErrorDetail, sourceCandidate)}. Choose another source manually.`,
            {
              mediaErrorCode,
              detail: terminalHlsErrorDetail,
              streamCandidate: sourceCandidate,
              playbackUrl: this.activePlaybackUrl,
              reason: "playback-stall"
            }
          );
        }
        if (this.currentEngineFsStream) {
          logEngineFsDebug("EngineFS playback stalled; keeping torrent alive until player exit or source change", {
            reason: "playback-stall",
            infoHash: this.currentEngineFsStream.infoHash,
            fileIdx: this.currentEngineFsStream.fileIdx
          });
        }
        if (this.currentEngineFsStream) {
          this.renderSourcesPanel();
        } else if (this.streamCandidates.length > 1) {
          this.openSourcesPanel();
        } else {
          this.renderSourcesPanel();
        }
        this.updateUiTick();
      }, timeoutMs);
    }
  };
}
