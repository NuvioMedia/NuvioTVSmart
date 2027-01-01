import * as internals from "./playerScreenContext.js";

export function createPlayerScreenMethods30() {
  const {
    PlayerController,
    TrackingScrobbleService,
    recordDistinctPluginPlay,
    canReleasePlayingNativeStartupAudioGate,
    Environment,
    STARTUP_PLAYBACK_ADVANCE_EPSILON_SECONDS,
    BUFFERING_SPINNER_STALL_MS,
    PLAYER_SPEEDS
  } = internals;
  // Seek watchdog for Tizen AVPlay: re-checks a pending seek on a fixed cadence,
  // retries the native seek once if playback has not resumed, and always gives
  // the controls back instead of leaving the spinner up indefinitely.
  const SEEK_LOADING_WATCHDOG_INTERVAL_MS = 4000;
  const SEEK_LOADING_WATCHDOG_RETRY_AFTER_MS = 12000;
  const SEEK_LOADING_WATCHDOG_GIVE_UP_MS = 40000;
  // Short-lived post-seek clock poll on Tizen AVPlay: the steady-state tick
  // runs every 1000 ms, so polling every 150 ms for a bounded window once a
  // seek settles lets the spinner clear as soon as playback resumes without
  // increasing steady-state native bridge IPC.
  const SEEK_LOADING_PROGRESS_POLL_MS = 150;
  const SEEK_LOADING_FAST_POLL_WINDOW_MS = 3000;
  // Preserve an unchanged baseline timestamp only across coarse 1-2 s firmware
  // clock steps; refresh after a longer freeze so late seek jumps cannot pass
  // the plausible-advance check.
  const SEEK_LOADING_COARSE_CLOCK_HOLD_MS = 2500;

  return {
    scheduleBufferingSpinnerRefresh(delayMs = BUFFERING_SPINNER_STALL_MS) {
      this.clearBufferingSpinnerTimer();
      if (
        (!this.loadingVisible && !this.bufferingActive) ||
        !this.hasPresentedPlaybackFrame ||
        this.isExternalFrameMode() ||
        this.isStartupErrorVisible()
      ) {
        return;
      }
      this.bufferingSpinnerTimer = setTimeout(
        () => {
          this.bufferingSpinnerTimer = null;
          if (
            (!this.loadingVisible && !this.bufferingActive) ||
            !this.hasPresentedPlaybackFrame ||
            this.isExternalFrameMode() ||
            this.isStartupErrorVisible()
          ) {
            return;
          }
          this.updateLoadingVisibility();
        },
        Math.max(0, Number(delayMs || 0))
      );
    },
    enableStartupAudioGate({ allowNativePlayback = false, maxWaitMs = 0 } = {}) {
      this.startupAudioGateActive = true;
      this.startupAudioGateAllowsNativePlayback = Boolean(allowNativePlayback);
      const boundedWaitMs = Math.max(0, Number(maxWaitMs || 0));
      this.startupAudioGateDeadline = boundedWaitMs > 0 ? Date.now() + boundedWaitMs : 0;
      PlayerController.setStartupAudioGate?.(true, {
        pauseNativePlayback: !allowNativePlayback
      });
    },
    releaseStartupAudioGate({ resume = true } = {}) {
      if (!this.startupAudioGateActive) {
        return;
      }
      this.startupAudioGateActive = false;
      this.startupAudioGateAllowsNativePlayback = false;
      this.startupAudioGateDeadline = 0;
      // Once playback leaves the startup gate, later webOS track-list churn must
      // not reopen automatic language matching. A Luna selectTrack request during
      // normal playback can interrupt the native decoder on some LG TVs.
      this.startupAudioFallbackApplied = false;
      this.startupAudioTrackSetSignature = "";
      // A user pause during the loading overlay must survive the gate release;
      // otherwise the heartbeat's release tick starts the film again.
      PlayerController.setStartupAudioGate?.(false, { resume: resume && !this.paused });
      if (this.loadingVisible === false && !this.isStartupErrorVisible?.() && !this.isExternalFrameMode?.()) {
        // The loading screen was already hidden (for example by a rebuffer
        // after the first frame), so no presentStartedPlayback tick will clear it.
        PlayerController.setStartupPresentationAudioMuted?.(false);
      }
    },
    syncStartupGateAndParentalGuide() {
      // Track discovery can finish after the loading overlay is gone, so the
      // loading-completion loop is no longer there to release the gate.
      if (this.startupAudioGateActive && this.isStartupGateReleaseReady()) {
        this.releaseStartupAudioGate();
      }
      if (!this.parentalGuideShown) {
        this.maybeShowParentalGuideOverlay();
      }
    },
    isPlaybackStartupSettled() {
      if (!this.hasPresentedPlaybackFrame || this.pendingPlaybackRestore || this.startupAudioGateActive) {
        return false;
      }
      return true;
    },
    hasStartupPlaybackAdvanced(currentSeconds = this.getPlaybackCurrentSeconds()) {
      if (this.startupPlaybackHasAdvanced) {
        return true;
      }
      if (this.pendingPlaybackRestore) {
        this.startupPlaybackBaselineSeconds = null;
        return false;
      }
      if (typeof PlayerController.isUsingAvPlay === "function" && PlayerController.isUsingAvPlay() && !PlayerController.isPlaying) {
        this.startupPlaybackBaselineSeconds = null;
        return false;
      }
      const current = Number(currentSeconds);
      if (!Number.isFinite(current) || current < 0) {
        return false;
      }
      const rawBaseline = this.startupPlaybackBaselineSeconds;
      const baseline = rawBaseline == null ? NaN : Number(rawBaseline);
      if (!Number.isFinite(baseline)) {
        this.startupPlaybackBaselineSeconds = current;
        return false;
      }
      if (current < baseline - 0.25) {
        this.startupPlaybackBaselineSeconds = current;
        return false;
      }
      if (current - baseline >= STARTUP_PLAYBACK_ADVANCE_EPSILON_SECONDS) {
        this.startupPlaybackHasAdvanced = true;
        return true;
      }
      return false;
    },
    markPlaybackPresentedAfterAdvance(currentSeconds = this.getPlaybackCurrentSeconds()) {
      if (this.hasPresentedPlaybackFrame) {
        return true;
      }
      if (!this.hasStartupPlaybackAdvanced(currentSeconds)) {
        return false;
      }
      this.hasPresentedPlaybackFrame = true;
      // Android clears the dismissal on each stream's first frame.
      this.resetNextEpisodeCardDismissal();
      const currentStream = this.getCurrentStreamCandidate?.() || null;
      // Only a confirmed first frame counts as a plugin provider play, with the
      // group+identity dedupe Android uses.
      recordDistinctPluginPlay(
        currentStream?.behaviorHints?.bingeGroup || currentStream?.raw?.behaviorHints?.bingeGroup || "",
        currentStream?.infoHash || currentStream?.clientResolve?.infoHash || currentStream?.raw?.infoHash || this.activePlaybackUrl || ""
      );
      // engineFs defers the playing handler until its first verified frame.
      if (this.currentEngineFsStream && TrackingScrobbleService.isEnabled()) TrackingScrobbleService.start(this.buildScrobbleContext());
      this.beginPlaybackEngineValidation();
      this.warmBitmapSubtitleSharedResources();
      if (!this.startupTrackPreferenceReady) {
        // Some P2P / engineFs startups expose tracks before the first real frame
        // is presented. Re-run the startup track pass once playback is actually live.
        this.startupTrackPreferenceReady = true;
        this.refreshTrackDialogs();
      }
      this.setLoadingLogoFillTarget(1, { immediate: true });
      if (this.isStartupGateReleaseReady()) {
        this.releaseStartupAudioGate();
      }
      this.clearPlaybackStallGuard();
      return true;
    },
    isStartupLogoDismissReady() {
      return Boolean(
        this.hasPresentedPlaybackFrame && this.startupPlaybackHasAdvanced && !this.pendingPlaybackRestore && !this.startupAudioGateActive
      );
    },
    presentStartedPlayback() {
      const overlay = this.uiRefs?.loadingOverlay;
      overlay?.classList.add("playback-ready");
      this.loadingVisible = false;
      this.updateLoadingVisibility();
      this.clearHdrTransitionBlackout?.();
      PlayerController.setStartupPresentationAudioMuted?.(false);
      setTimeout(() => overlay?.classList.remove("playback-ready"), 250);
      this.updateUiTick();
      setTimeout(() => this.maybeShowParentalGuideOverlay(), 80);
    },
    isStartupGateReleaseReady() {
      if (!this.startupAudioGateActive) {
        return false;
      }
      // Like a pending webOS selection, a Tizen DTS/TrueHD conversion keeps the
      // gate (and the logo) until the converted track is ready to play.
      const pendingAudioSelection = Boolean(this.pendingWebOsAudioSelection || PlayerController.isTizenDtsAudioPreparing?.());
      const readyState =
        typeof PlayerController.getPlaybackReadyState === "function"
          ? Number(PlayerController.getPlaybackReadyState() || 0)
          : Number(PlayerController.video?.readyState || 0);
      const gateDeadlineExpired =
        Number(this.startupAudioGateDeadline || 0) > 0 && Date.now() >= Number(this.startupAudioGateDeadline || 0);
      if (
        canReleasePlayingNativeStartupAudioGate({
          allowNativePlayback: this.startupAudioGateAllowsNativePlayback,
          hasPresentedPlaybackFrame: this.hasPresentedPlaybackFrame,
          pendingAudioSelection,
          readyState
        })
      ) {
        if (!this.startupAudioPreferenceApplied) {
          // A native frame can arrive before webOS publishes audio languages.
          // Keep the bounded startup match alive until discovery settles or the
          // gate deadline expires; fallback would otherwise latch the default.
          if (
            Environment.isWebOS() &&
            Number(this.startupAudioGateDeadline || 0) > 0 &&
            !gateDeadlineExpired &&
            this.isAudioPreferenceDiscoveryPending()
          ) {
            return false;
          }
          this.applyStartupAudioFallback();
        }
        return Boolean(this.startupAudioPreferenceApplied) && !pendingAudioSelection;
      }
      if (gateDeadlineExpired && !pendingAudioSelection) {
        if (!this.startupAudioPreferenceApplied) {
          this.applyStartupAudioFallback();
        }
        return Boolean(this.startupAudioPreferenceApplied) && Number.isFinite(readyState) && readyState >= 2;
      }
      if (this.pendingPlaybackRestore) {
        // Tizen AVPlay queues the startup play() after the resume seek callback
        // (startPreparedAvPlayPlayback), so the restore must not hold the gate:
        // a firmware whose clock only moves during playback, or a source that
        // cannot seek, would keep the gate closed forever and playback would
        // never start. Every other engine keeps waiting for the seek.
        if (!this.isTizenAvPlaySeekActive()) {
          return false;
        }
      }
      const audioPreferenceSettled =
        !pendingAudioSelection &&
        (Boolean(this.startupAudioPreferenceApplied) ||
          (!Environment.isWebOS() && !this.startupAudioPreferenceApplying && !this.hasAudioTracksAvailable()));
      return audioPreferenceSettled && Number.isFinite(readyState) && readyState >= 3;
    },
    scheduleLoadingCompletionCheck(delayMs = 250, { force = false } = {}) {
      this.clearLoadingCompletionTimer();
      if (!this.loadingVisible || this.isExternalFrameMode()) {
        return;
      }
      this.loadingCompletionTimer = setTimeout(
        () => {
          this.loadingCompletionTimer = null;
          if (!this.loadingVisible || this.isExternalFrameMode()) {
            return;
          }
          if (this.isStartupGateReleaseReady()) {
            this.releaseStartupAudioGate();
            this.scheduleLoadingCompletionCheck(120, { force: true });
            return;
          }
          const fillProgress = Number(this.loadingLogoFillProgress || 0);
          if (fillProgress >= 1 && !this.isPlaybackStartupSettled()) {
            this.markPlaybackPresentedAfterAdvance();
            if (this.isStartupLogoDismissReady()) {
              this.presentStartedPlayback();
              return;
            }
            this.updateUiTick();
            this.scheduleLoadingCompletionCheck(180, { force: true });
            return;
          }
          if (!force && !this.isPlaybackStartupSettled()) {
            this.scheduleLoadingCompletionCheck(250);
            return;
          }
          if (this.loadingProgress != null && fillProgress < 1) {
            this.loadingProgress = 1;
            this.setLoadingLogoFillTarget(1);
            this.scheduleLoadingCompletionCheck(180, { force: true });
            return;
          }
          if (!this.markPlaybackPresentedAfterAdvance()) {
            this.scheduleLoadingCompletionCheck(120, { force: true });
            return;
          }
          const currentFillProgress = Number(this.loadingLogoFillProgress || 0);
          const currentFillTarget = Number(this.loadingLogoFillTarget || 0);
          if (currentFillTarget >= 1 && currentFillProgress < 0.995) {
            this.scheduleLoadingCompletionCheck(120, { force: true });
            return;
          }
          this.presentStartedPlayback();
        },
        Math.max(0, Number(delayMs || 0))
      );
    },
    clearControlsAutoHide() {
      if (this.controlsHideTimer) {
        clearTimeout(this.controlsHideTimer);
        this.controlsHideTimer = null;
      }
    },
    resetControlsAutoHide() {
      this.clearControlsAutoHide();
      if (!this.controlsVisible || this.paused || this.isDialogOpen() || this.seekOverlayVisible) {
        return;
      }
      this.controlsHideTimer = setTimeout(() => {
        this.setControlsVisible(false);
      }, 4200);
    },
    getPlaybackCurrentSeconds() {
      if (typeof PlayerController.getCurrentTimeSeconds === "function") {
        return Number(PlayerController.getCurrentTimeSeconds() || 0);
      }
      return Number(PlayerController.video?.currentTime || 0);
    },
    getPlaybackDisplayCurrentSeconds() {
      const current = this.getPlaybackCurrentSeconds();
      const conversion = PlayerController.webOsDtsAudioState;
      if (conversion?.cancelReload && conversion.reloadPresentation?.position > 0) {
        return conversion.reloadPresentation.position;
      }
      const requested = Number(this.pendingPlaybackRestore?.timeSeconds || 0);
      if (requested > 0 && current < requested - 0.75) return requested;
      return current;
    },
    getPlaybackDisplayDurationSeconds() {
      const duration = this.getPlaybackDurationSeconds();
      if (duration > 0 && Number.isFinite(duration)) return duration;
      return Number(PlayerController.webOsDtsAudioState?.reloadPresentation?.duration || this.pendingPlaybackRestore?.durationSeconds || 0);
    },
    getPlaybackDurationSeconds() {
      if (typeof PlayerController.getDurationSeconds === "function") {
        return Number(PlayerController.getDurationSeconds() || 0);
      }
      return Number(PlayerController.video?.duration || 0);
    },
    getPlaybackBufferedSeconds() {
      if (typeof PlayerController.getBufferedTimeSeconds !== "function") {
        return null;
      }
      const bufferedSeconds = PlayerController.getBufferedTimeSeconds();
      return bufferedSeconds == null ? null : Number(bufferedSeconds);
    },
    getPlaybackSpeed() {
      if (typeof PlayerController.getPlaybackRate === "function") {
        return Number(PlayerController.getPlaybackRate() || 1);
      }
      return Number(PlayerController.video?.playbackRate || 1);
    },
    getPlaybackSpeedOptions() {
      if (typeof PlayerController.getSupportedPlaybackRates === "function") {
        const speeds = PlayerController.getSupportedPlaybackRates();
        if (Array.isArray(speeds) && speeds.length) {
          return speeds;
        }
      }
      return PLAYER_SPEEDS;
    },
    hasKnownPlaybackDuration() {
      const durationSeconds = Number(this.getPlaybackDurationSeconds() || 0);
      return Number.isFinite(durationSeconds) && durationSeconds > 0;
    },
    isPlaybackFrameReady() {
      const readyState =
        typeof PlayerController.getPlaybackReadyState === "function"
          ? Number(PlayerController.getPlaybackReadyState() || 0)
          : Number(PlayerController.video?.readyState || 0);
      return Number.isFinite(readyState) && readyState >= 2;
    },
    clearSeekLoading({ hideBuffering = false } = {}) {
      if (!this.seekLoading && this.seekLoadingBaselineSeconds == null && this.seekLoadingTargetSeconds == null) {
        this.clearSeekLoadingProgressPoll();
        return false;
      }
      this.seekLoading = false;
      this.bufferingActive = false;
      this.seekLoadingBaselineSeconds = null;
      this.seekLoadingTargetSeconds = null;
      this.seekLoadingSettled = false;
      this.seekLoadingProgressSeconds = null;
      this.seekLoadingProgressAt = 0;
      this.stopSeekLoadingWatchdog();
      if (hideBuffering && this.hasPresentedPlaybackFrame) {
        this.loadingVisible = false;
      }
      this.clearBufferingSpinnerTimer();
      this.updateLoadingVisibility();
      return true;
    },
    clearSeekLoadingProgressPoll() {
      if (this.seekLoadingProgressPollTimer) {
        clearTimeout(this.seekLoadingProgressPollTimer);
        this.seekLoadingProgressPollTimer = null;
      }
      this.seekLoadingFastPollStartedAt = 0;
    },
    scheduleSeekLoadingProgressPoll(now = Date.now()) {
      if (!this.seekLoading || !this.isTizenAvPlaySeekActive() || this.seekLoadingProgressPollTimer) {
        return;
      }
      if (!this.seekLoadingFastPollStartedAt) {
        this.seekLoadingFastPollStartedAt = now;
      }
      if (this.isPlaybackFrameReady() && now - Number(this.seekLoadingFastPollStartedAt || 0) >= SEEK_LOADING_FAST_POLL_WINDOW_MS) {
        return;
      }
      this.seekLoadingProgressPollTimer = setTimeout(() => {
        this.seekLoadingProgressPollTimer = null;
        if (!this.seekLoading || !this.isTizenAvPlaySeekActive()) {
          this.seekLoadingFastPollStartedAt = 0;
          return;
        }
        if (this.completeSeekLoadingIfReady()) {
          this.requestUiTick?.();
        }
      }, SEEK_LOADING_PROGRESS_POLL_MS);
    },
    isTizenAvPlaySeekActive() {
      return Boolean(Environment.isTizen() && typeof PlayerController.isUsingAvPlay === "function" && PlayerController.isUsingAvPlay());
    },
    hasSeekLoadingSettled() {
      if (this.seekLoadingSettled) {
        return true;
      }
      // AVPlay only emits "seeked" for successful seeks. A failed native seek
      // still ends the native operation, so treat any seek that completed after
      // this UI seek started as settled instead of waiting forever.
      if (!this.isTizenAvPlaySeekActive() || PlayerController.avplaySeekInFlight) {
        return false;
      }
      const settledAt = Number(PlayerController.avplaySeekSettledAt || 0);
      const startedAt = Number(this.seekLoadingStartedAt || 0);
      return settledAt > 0 && startedAt > 0 && settledAt >= startedAt;
    },
    completeSeekLoadingIfReady() {
      if (!this.seekLoading || this.pendingPlaybackRestore || this.isStartupLoadingVisible()) {
        this.clearSeekLoadingProgressPoll();
        return false;
      }
      const paused = this.getPlaybackControlPaused();
      const ended = PlayerController.isPlaybackEnded?.() || PlayerController.video?.ended;
      const buffering = !this.isPlaybackFrameReady();
      if (
        !this.hasSeekLoadingSettled() ||
        PlayerController.avplaySeekInFlight ||
        PlayerController.video?.seeking ||
        (buffering && (paused || ended || !this.isTizenAvPlaySeekActive()))
      ) {
        this.seekLoadingProgressSeconds = null;
        this.seekLoadingProgressAt = 0;
        this.clearSeekLoadingProgressPoll();
        return false;
      }
      const current = Number(this.getPlaybackCurrentSeconds());
      if (!Number.isFinite(current)) {
        this.clearSeekLoadingProgressPoll();
        return false;
      }
      if (!paused && !ended) {
        const now = Date.now();
        if (buffering !== this.seekLoadingSampledBuffering) {
          this.seekLoadingSampledBuffering = buffering;
          this.seekLoadingProgressSeconds = null;
        }
        const previous = this.seekLoadingProgressSeconds;
        const previousAt = Number(this.seekLoadingProgressAt || 0);
        if (previous == null || previousAt <= 0) {
          this.seekLoadingBufferingAdvances = 0;
          this.seekLoadingProgressSeconds = current;
          this.seekLoadingProgressAt = now;
          this.clearSeekLoadingProgressPoll();
          this.scheduleSeekLoadingProgressPoll(now);
          return false;
        }
        // The seek itself changes currentTime; only subsequent forward clock
        // movement proves that playback has resumed at the new position.
        // Compare the movement with the wall-clock time between samples rather
        // than a fixed one-second window: Tizen AVPlay reports time from a
        // 1000 ms tick and on some firmware in whole-second steps, so a fixed
        // "< 1 s" bound rejected every normal sample and the spinner never
        // cleared after a seek.
        const advancedSeconds = current - previous;
        const elapsedSeconds = Math.max(0, (now - previousAt) / 1000);
        const maxPlausibleAdvanceSeconds = Math.max(1.5, elapsedSeconds * 3 + 0.5);
        if (advancedSeconds <= 0.01) {
          // Re-baseline on a backward keyframe snap or after an extended freeze,
          // while preserving the baseline timestamp across short coarse ticks.
          if (advancedSeconds < -0.01 || now - previousAt >= SEEK_LOADING_COARSE_CLOCK_HOLD_MS) {
            this.seekLoadingBufferingAdvances = 0;
            this.seekLoadingProgressSeconds = current;
            this.seekLoadingProgressAt = now;
          }
          this.scheduleSeekLoadingProgressPoll(now);
          return false;
        }
        // Tizen 4 reports the end of buffering up to seconds after the picture
        // moves again (#2462), so the clock decides there too. A single step can
        // be the snap to a keyframe: only a second one proves playback.
        const needsSecondAdvance = buffering && !this.seekLoadingBufferingAdvances;
        if (advancedSeconds > maxPlausibleAdvanceSeconds || needsSecondAdvance) {
          this.seekLoadingBufferingAdvances = advancedSeconds > maxPlausibleAdvanceSeconds ? 0 : 1;
          this.seekLoadingProgressSeconds = current;
          this.seekLoadingProgressAt = now;
          this.scheduleSeekLoadingProgressPoll(now);
          return false;
        }
      }
      return this.clearSeekLoading({ hideBuffering: true });
    },
    startSeekLoadingWatchdog() {
      if (this.seekLoadingWatchdogTimer) {
        clearTimeout(this.seekLoadingWatchdogTimer);
        this.seekLoadingWatchdogTimer = null;
      }
      if (!this.seekLoading || !this.isTizenAvPlaySeekActive()) {
        this.clearSeekLoadingProgressPoll();
        return;
      }
      // Keep a fast poll that was already armed by a synchronous seek settle
      // (e.g. jumpForward/jumpBackward fallback); clear any stale poll for a
      // new in-flight seek.
      if (!this.hasSeekLoadingSettled()) {
        this.clearSeekLoadingProgressPoll();
      }
      this.seekLoadingWatchdogChecks = 0;
      this.seekLoadingWatchdogLastSeconds = null;
      this.seekLoadingWatchdogRetried = false;
      this.seekLoadingWatchdogTimer = setTimeout(() => this.runSeekLoadingWatchdog(), SEEK_LOADING_WATCHDOG_INTERVAL_MS);
    },
    stopSeekLoadingWatchdog() {
      if (this.seekLoadingWatchdogTimer) {
        clearTimeout(this.seekLoadingWatchdogTimer);
        this.seekLoadingWatchdogTimer = null;
      }
      this.clearSeekLoadingProgressPoll();
    },
    getSeekLoadingWatchdogSnapshot() {
      const current = Number(this.getPlaybackCurrentSeconds());
      const settled = this.hasSeekLoadingSettled();
      // AVPlay only starts to buffer the target once the seek has settled, which
      // can take most of these limits by itself on Tizen 4 (#2940).
      const waitingSince = Math.max(
        Number(this.seekLoadingStartedAt || 0),
        settled ? Number(PlayerController.avplaySeekSettledAt || 0) : 0
      );
      return {
        checks: Number(this.seekLoadingWatchdogChecks || 0),
        elapsedMs: Math.max(0, Date.now() - (waitingSince || Date.now())),
        targetSeconds: Number(this.seekLoadingTargetSeconds),
        currentSeconds: Number.isFinite(current) ? Math.round(current * 100) / 100 : null,
        settled,
        inFlight: Boolean(PlayerController.avplaySeekInFlight),
        frameReady: this.isPlaybackFrameReady(),
        paused: Boolean(this.getPlaybackControlPaused()),
        state: typeof PlayerController.getAvPlayState === "function" ? PlayerController.getAvPlayState() : "",
        lastSeek: PlayerController.avplayLastSeekOutcome ? { ...PlayerController.avplayLastSeekOutcome } : null,
        retried: Boolean(this.seekLoadingWatchdogRetried)
      };
    },
    runSeekLoadingWatchdog() {
      this.seekLoadingWatchdogTimer = null;
      if (!this.seekLoading || !this.isTizenAvPlaySeekActive()) {
        return;
      }
      this.seekLoadingWatchdogChecks = Number(this.seekLoadingWatchdogChecks || 0) + 1;
      const snapshot = this.getSeekLoadingWatchdogSnapshot();
      const previousSeconds = this.seekLoadingWatchdogLastSeconds;
      this.seekLoadingWatchdogLastSeconds = snapshot.currentSeconds;
      const advanced =
        Number.isFinite(previousSeconds) && Number.isFinite(snapshot.currentSeconds) && snapshot.currentSeconds > previousSeconds + 0.25;
      if (globalThis.__NUVIO_DEBUG_TIZEN_AVPLAY__ === true) {
        console.info("Tizen AVPlay seek watchdog check", { ...snapshot, advanced });
      }
      const reschedule = () => {
        this.seekLoadingWatchdogTimer = setTimeout(() => this.runSeekLoadingWatchdog(), SEEK_LOADING_WATCHDOG_INTERVAL_MS);
      };

      // The native seek owns its own timeout; only intervene after it returns.
      if (snapshot.inFlight) {
        reschedule();
        return;
      }

      if (snapshot.settled && (advanced || snapshot.paused)) {
        if (globalThis.__NUVIO_DEBUG_TIZEN_AVPLAY__ === true) {
          console.info("Tizen AVPlay seek watchdog cleared the seek spinner", { ...snapshot, advanced });
        }
        this.clearSeekLoading({ hideBuffering: true });
        return;
      }

      if (snapshot.elapsedMs >= SEEK_LOADING_WATCHDOG_GIVE_UP_MS) {
        // Never leave the spinner up indefinitely: hand the controls back so
        // the user can retry, pick another source or leave the player.
        console.warn("Tizen AVPlay seek did not resume playback; clearing the seek spinner", snapshot);
        this.clearSeekLoading({ hideBuffering: true });
        return;
      }

      if (
        snapshot.settled &&
        !advanced &&
        !this.seekLoadingWatchdogRetried &&
        // Converted audio can take longer than this to prepare and buffer; a second
        // seek would start it over. Its own stall check covers a real failure (#2103).
        !PlayerController.isTizenDtsAudioBuffering?.() &&
        snapshot.elapsedMs >= SEEK_LOADING_WATCHDOG_RETRY_AFTER_MS &&
        Number.isFinite(snapshot.targetSeconds) &&
        typeof PlayerController.seekToSeconds === "function"
      ) {
        this.seekLoadingWatchdogRetried = true;
        console.warn("Tizen AVPlay seek stalled after settling; retrying the seek once", snapshot);
        PlayerController.seekToSeconds(snapshot.targetSeconds);
      }
      reschedule();
    },
    isEngineFsStartupReady() {
      if (!this.currentEngineFsStream) {
        return true;
      }
      const currentSeconds = Number(this.getPlaybackCurrentSeconds() || 0);
      return this.isPlaybackFrameReady() || (this.hasKnownPlaybackDuration() && Number.isFinite(currentSeconds) && currentSeconds > 0.2);
    },
    clearSkipIntroSeekSuppression() {
      this.skipIntroSuppressedKey = "";
      this.skipIntroSuppressedUntil = 0;
    }
  };
}
