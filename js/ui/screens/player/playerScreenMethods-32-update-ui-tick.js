import { syncPlayerPlaybackBadges } from "./playerPlaybackBadges.js";
import { syncHtmlSubtitleClearance } from "./subtitleOverlayClearance.js";
import { buildPlayerSlowTickStateKey, shouldRunPlayerSlowTick } from "./playerUiTickCadence.js";
import { MediaServerScrobbleService } from "../../../data/mediaserver/mediaServerScrobbleService.js";
import * as internals from "./playerScreenContext.js";

// Playback progress arrives from several sources at once (native timeupdate at
// ~4 Hz, the AVPlay time callback plus its 1 s poll, the screen heartbeat and
// progress events). Each used to run a full UI tick. Coalesce them to one tick
// per interval; the heartbeat still guarantees a tick every second. Issue #1208.
const UI_TICK_MIN_INTERVAL_MS = 250;
// Debounce delay before committing FF/RW / quick-seek previews that do not
// commit on keyup. The initial press waits past standard ~500-600 ms TV / CEC
// key-repeat delays so holding or multi-tapping coalesces into one seek; once
// repeat events are firing, releasing commits much faster.
const SEEK_PREVIEW_COMMIT_DELAY_MS = 650;
const SEEK_PREVIEW_REPEAT_COMMIT_DELAY_MS = 250;
// Safety bound for commit-on-release seek previews (Left/Right): if a TV
// remote drops keyup or focus leaves the progress zone without a release
// event, expire the unscheduled preview so the progress bar cannot freeze or
// seek backward on a later Pause/Play.
const SEEK_PREVIEW_RELEASE_STALE_MS = 2000;

function uiTickNow() {
  return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
}

export function createPlayerScreenMethods32() {
  const {
    renderPlayerImageBadgeChip,
    getTrackLanguageLabel,
    PlayerController,
    PlayerSettingsStore,
    deltaMsForKeyRepeat,
    calculateRemainingPlaybackMilliseconds,
    t,
    formatTime,
    formatClock,
    formatEndsAt,
    clamp
  } = internals;

  return {
    requestUiTick() {
      const now = uiTickNow();
      const elapsed = now - Number(this.lastUiTickAt || 0);
      if (!this.lastUiTickAt || elapsed >= UI_TICK_MIN_INTERVAL_MS) {
        this.updateUiTick();
        return;
      }
      if (this.uiTickPendingTimer != null) {
        return;
      }
      // Trailing edge: the newest position is never dropped, only delayed.
      this.uiTickPendingTimer = setTimeout(
        () => {
          this.uiTickPendingTimer = null;
          this.updateUiTick();
        },
        Math.max(0, UI_TICK_MIN_INTERVAL_MS - elapsed)
      );
    },
    cancelPendingUiTick() {
      if (this.uiTickPendingTimer != null) {
        clearTimeout(this.uiTickPendingTimer);
        this.uiTickPendingTimer = null;
      }
    },
    updateUiTick() {
      const tickNow = uiTickNow();
      this.lastUiTickAt = tickNow;
      this.cancelPendingUiTick?.();
      const slowTickStateKey = buildPlayerSlowTickStateKey(this);
      const runSlowTick = shouldRunPlayerSlowTick({
        now: tickNow,
        lastSlowTickAt: this.lastSlowUiTickAt,
        stateKey: slowTickStateKey,
        lastStateKey: this.lastSlowUiTickStateKey
      });
      if (runSlowTick) {
        this.lastSlowUiTickAt = tickNow;
        this.lastSlowUiTickStateKey = slowTickStateKey;
      }
      const playerSettings = runSlowTick ? PlayerSettingsStore.getSnapshot() : null;
      if (this.playerRouteActive) MediaServerScrobbleService.update(this.buildScrobbleContext());
      if (this.isExternalFrameMode()) {
        return;
      }
      this.syncHdrPresentation?.();
      this.syncChaptersPanelHighlight?.();
      this.syncStartupGateAndParentalGuide?.();
      if (
        runSlowTick &&
        (playerSettings.skipIntroEnabled || playerSettings.chaptersEnabled === true) &&
        !this.chapterSkipIntervalsLoaded &&
        !this.chaptersFetchInFlight &&
        this.hasPresentedPlaybackFrame &&
        Number(this.getPlaybackDurationSeconds() || 0) > 0 &&
        Date.now() >= Number(this.chapterSkipIntervalsRetryAt || 0)
      ) {
        this.chapterSkipIntervalsRetryAt = Date.now() + 5000;
        void this.refreshChapterSkipIntervals?.();
      }
      if (runSlowTick) {
        syncPlayerPlaybackBadges(this, PlayerController, renderPlayerImageBadgeChip, getTrackLanguageLabel);
      }
      const isLivePlayback = this.isLivePlayback();
      const watchedMs = this.liveWatchClock.update(
        isLivePlayback,
        PlayerController.isPlaying && !this.paused && !this.isBufferingForPauseOverlay()
      );
      this.uiRefs?.progressShell?.classList.toggle("hidden", isLivePlayback);
      if (isLivePlayback && this.seekPreviewSeconds != null) this.cancelSeekPreview();
      if (isLivePlayback && this.controlFocusZone === "progress") this.focusFirstControl();
      this.expireStaleSeekPreviewIfNeeded();
      if (runSlowTick) {
        this.ensureNextEpisodeStreamsPrefetch();
        this.shouldShowNextEpisodeCard();
        void this.refreshLoadingOverlayProgress();
      }
      const current = this.getPlaybackCurrentSeconds();
      this.updateActiveSkipInterval(current);
      this.updateSkipIntroCountdown(Date.now());
      const displayCurrent = this.getPlaybackDisplayCurrentSeconds();
      const duration = this.getPlaybackDisplayDurationSeconds();
      if (runSlowTick) {
        this.evaluatePostPlayRecommendation();
      }
      const uiRefs = this.uiRefs || {};
      const uiState = this.lastUiTickState || (this.lastUiTickState = {});
      const progressBuffered = uiRefs.progressBuffered;
      if (progressBuffered) {
        const bufferedSeconds = this.getPlaybackBufferedSeconds();
        const bufferedVisible = Number.isFinite(bufferedSeconds) && duration > 0 && bufferedSeconds > current + 0.25;
        const bufferedProgress = bufferedVisible ? clamp(bufferedSeconds / duration, 0, 1) : 0;
        const nextBufferedWidth = `${Math.round(bufferedProgress * 10000) / 100}%`;
        if (uiState.bufferedWidth !== nextBufferedWidth) {
          progressBuffered.style.width = nextBufferedWidth;
          uiState.bufferedWidth = nextBufferedWidth;
        }
        if (uiState.bufferedVisible !== bufferedVisible) {
          progressBuffered.classList.toggle("is-visible", bufferedVisible);
          uiState.bufferedVisible = bufferedVisible;
        }
      }
      this.renderProgressPosition();
      this.syncSkipIntroButtonProgress();
      this.renderSkipIntroButton();
      this.syncPlayerOverlayLayoutState();
      this.renderBitmapSubtitleAtCurrentTime();
      if (runSlowTick) {
        this.maybeAutoplayNextEpisode();
      }

      const clock = uiRefs.clock;
      if (clock) {
        const now = new Date();
        const nextClockMinuteKey = `${now.getHours()}:${now.getMinutes()}`;
        if (uiState.clockMinuteKey !== nextClockMinuteKey) {
          const nextClockText = formatClock(now, this.webOsClockLocaleInfo);
          clock.textContent = nextClockText;
          uiState.clockText = nextClockText;
          uiState.clockMinuteKey = nextClockMinuteKey;
        }
      }

      const endsAt = uiRefs.endsAt;
      if (endsAt) {
        const playbackSpeed = this.getPlaybackSpeed();
        // Keep this clock based on the full media duration. Outro intervals are
        // handled independently by skip/autoplay, as they are on Android TV.
        // Android derives this from the timeline position, which is the preview target while seeking.
        const endsAtPosition = this.seekPreviewSeconds != null ? Number(this.seekPreviewSeconds) : displayCurrent;
        const remainingMs = isLivePlayback ? null : calculateRemainingPlaybackMilliseconds(endsAtPosition, duration, playbackSpeed);
        const nextEndsAtMinuteBucket = remainingMs == null ? -1 : Math.floor((Date.now() + remainingMs) / 60000);
        endsAt.classList.toggle("hidden", isLivePlayback);
        if (uiState.endsAtMinuteBucket !== nextEndsAtMinuteBucket) {
          const nextEndsAtText = isLivePlayback
            ? ""
            : t("player_ends_at", [formatEndsAt(endsAtPosition, duration, this.webOsClockLocaleInfo, playbackSpeed)], "Ends at %1$s");
          endsAt.textContent = nextEndsAtText;
          uiState.endsAtText = nextEndsAtText;
          uiState.endsAtMinuteBucket = nextEndsAtMinuteBucket;
        }
      }

      if (this.pauseOverlayVisible) {
        const overlayClock = this.uiRefs?.pauseOverlay?.querySelector(".player-pause-overlay-clock");
        if (overlayClock && overlayClock.textContent !== uiState.clockText) {
          overlayClock.textContent = uiState.clockText || "--:--";
        }
        const overlayEndsAt = this.uiRefs?.pauseOverlay?.querySelector(".player-pause-overlay-ends-at");
        if (overlayEndsAt && overlayEndsAt.textContent !== uiState.endsAtText) {
          overlayEndsAt.textContent = uiState.endsAtText || t("player_ends_at", ["--:--"], "Ends at %1$s");
        }
      }

      const timeLabel = uiRefs.timeLabel;
      if (timeLabel && isLivePlayback) {
        const nextTimeLabel = t("player_live_watched", [formatTime(watchedMs / 1000)], "LIVE  %1$s");
        if (uiState.timeLabelText !== nextTimeLabel) {
          timeLabel.textContent = nextTimeLabel;
          uiState.timeLabelText = nextTimeLabel;
        }
      }

      this.syncPauseOverlayState();
      if (runSlowTick) {
        this.renderNextEpisodeCard();
      }
      syncHtmlSubtitleClearance(this);

      if (this.seekOverlayVisible && this.seekPreviewSeconds == null) {
        this.renderSeekOverlay();
      }
    },
    renderProgressPosition() {
      // Android shows a pending preview seek wherever the timeline is drawn
      // (pendingPreviewSeekPosition ?: position) and redraws it on every step.
      // The UI tick runs once a second, so a held seek must redraw here too or
      // the bar and time trail the preview.
      if (this.isLivePlayback()) {
        return;
      }
      const uiRefs = this.uiRefs || {};
      const uiState = this.lastUiTickState || (this.lastUiTickState = {});
      const duration = this.getPlaybackDisplayDurationSeconds();
      const position = this.seekPreviewSeconds != null ? Number(this.seekPreviewSeconds) : this.getPlaybackDisplayCurrentSeconds();
      const progress = duration > 0 ? clamp(position / duration, 0, 1) : 0;
      this.renderPlayerChapterMarks?.();
      this.syncPlayerChapterTitle?.(position);
      const progressFill = uiRefs.progressFill;
      if (progressFill) {
        const nextWidth = `${Math.round(progress * 10000) / 100}%`;
        if (uiState.progressWidth !== nextWidth) {
          progressFill.style.width = nextWidth;
          uiState.progressWidth = nextWidth;
        }
      }
      const timeLabel = uiRefs.timeLabel;
      if (timeLabel) {
        const nextTimeLabel = `${formatTime(position)} / ${formatTime(duration)}`;
        if (uiState.timeLabelText !== nextTimeLabel) {
          timeLabel.textContent = nextTimeLabel;
          if (uiRefs.progressShell) {
            uiRefs.progressShell.setAttribute("aria-valuemax", String(Math.max(0, duration)));
            uiRefs.progressShell.setAttribute("aria-valuenow", String(clamp(position, 0, Math.max(0, duration))));
            uiRefs.progressShell.setAttribute("aria-valuetext", nextTimeLabel);
          }
          uiState.timeLabelText = nextTimeLabel;
        }
      }
    },
    renderSeekOverlay() {
      this.renderProgressPosition();
      const overlay = this.uiRefs?.seekOverlay;
      const directionNode = this.uiRefs?.seekDirection;
      const previewNode = this.uiRefs?.seekPreview;
      const fillNode = this.uiRefs?.seekFill;
      if (!overlay || !directionNode || !previewNode || !fillNode) {
        return;
      }

      const duration = this.getPlaybackDisplayDurationSeconds();
      const currentPreview = this.seekPreviewSeconds != null ? Number(this.seekPreviewSeconds) : this.getPlaybackDisplayCurrentSeconds();

      const shouldShowOverlay = this.seekOverlayVisible && !this.controlsVisible && !this.isLivePlayback();
      overlay.classList.toggle("hidden", !shouldShowOverlay);
      const uiState = this.lastUiTickState || (this.lastUiTickState = {});
      const nextPreviewText = `${formatTime(currentPreview)} / ${formatTime(duration)}`;
      const nextDirectionText = this.seekPreviewDirection < 0 ? "<<" : this.seekPreviewDirection > 0 ? ">>" : "";
      if (uiState.seekPreviewText !== nextPreviewText) {
        previewNode.textContent = nextPreviewText;
        uiState.seekPreviewText = nextPreviewText;
      }
      if (uiState.seekDirectionText !== nextDirectionText) {
        directionNode.textContent = nextDirectionText;
        uiState.seekDirectionText = nextDirectionText;
      }

      syncHtmlSubtitleClearance(this);
      const percent = duration > 0 ? clamp(currentPreview / duration, 0, 1) : 0;
      const nextSeekWidth = `${Math.round(percent * 10000) / 100}%`;
      if (uiState.seekWidth !== nextSeekWidth) {
        fillNode.style.width = nextSeekWidth;
        uiState.seekWidth = nextSeekWidth;
      }
    },
    beginSeekPreview(direction, isRepeat = false, commitOnRelease = false) {
      if (!this.isSeekBarAvailable()) {
        return;
      }
      const currentTime = this.getPlaybackCurrentSeconds();
      if (Number.isNaN(currentTime)) {
        return;
      }

      if (direction !== this.seekPreviewDirection || !isRepeat) {
        this.seekRepeatCount = 0;
      }
      this.seekPreviewDirection = direction;
      this.seekRepeatCount += 1;

      const deltaSeconds = deltaMsForKeyRepeat(this.seekRepeatCount - 1, direction > 0) / 1000;
      const duration = this.getPlaybackDurationSeconds();
      const base = this.seekPreviewSeconds == null ? currentTime : Number(this.seekPreviewSeconds);
      let next = base + deltaSeconds;
      if (duration > 0) {
        next = clamp(next, 0, duration);
      } else {
        next = Math.max(0, next);
      }

      this.seekPreviewSeconds = next;
      this.seekPreviewCommitOnRelease = Boolean(commitOnRelease);
      this.seekPreviewLastInputAt = Date.now();
      this.seekOverlayVisible = !this.controlsVisible;
      this.renderSeekOverlay();

      if (this.seekOverlayTimer) {
        clearTimeout(this.seekOverlayTimer);
        this.seekOverlayTimer = null;
      }

      if (commitOnRelease) {
        clearTimeout(this.seekCommitTimer);
        this.seekCommitTimer = null;
      } else {
        this.scheduleSeekPreviewCommit(isRepeat ? SEEK_PREVIEW_REPEAT_COMMIT_DELAY_MS : SEEK_PREVIEW_COMMIT_DELAY_MS);
      }
    },
    expireStaleSeekPreviewIfNeeded(now = Date.now()) {
      if (this.seekPreviewSeconds == null || this.seekCommitTimer != null || !this.seekPreviewCommitOnRelease) {
        return false;
      }
      const leftProgressZone = Boolean(this.controlsVisible && this.controlFocusZone !== "progress");
      const lastInputAt = Number(this.seekPreviewLastInputAt || 0);
      const releaseTimedOut = lastInputAt > 0 && now - lastInputAt >= SEEK_PREVIEW_RELEASE_STALE_MS;
      if (!leftProgressZone && !releaseTimedOut) {
        return false;
      }
      this.cancelSeekPreview({ commit: false });
      return true;
    },
    scheduleSeekPreviewCommit(delayMs = SEEK_PREVIEW_COMMIT_DELAY_MS) {
      this.seekPreviewCommitOnRelease = false;
      if (this.seekCommitTimer) {
        clearTimeout(this.seekCommitTimer);
      }
      const numericDelayMs = delayMs === null || delayMs === "" || typeof delayMs === "boolean" ? Number.NaN : Number(delayMs);
      const normalizedDelayMs = Number.isFinite(numericDelayMs) && numericDelayMs >= 0 ? numericDelayMs : SEEK_PREVIEW_COMMIT_DELAY_MS;
      this.seekCommitTimer = setTimeout(() => {
        this.seekCommitTimer = null;
        this.commitSeekPreview();
      }, normalizedDelayMs);
    },
    commitSeekPreview() {
      if (this.expireStaleSeekPreviewIfNeeded()) {
        return;
      }
      this.seekPreviewCommitOnRelease = false;
      this.seekPreviewLastInputAt = 0;
      if (this.isLivePlayback()) {
        this.cancelSeekPreview();
        return;
      }
      if (!PlayerController.video) {
        this.cancelSeekPreview({ commit: false });
        return;
      }

      // AVPlay cannot accept a second seek until the previous one settles.
      // Keep the preview target instead of dropping a released-key command.
      if (this.seekPreviewSeconds != null && PlayerController.avplaySeekInFlight) {
        clearTimeout(this.seekCommitTimer);
        this.seekCommitTimer = setTimeout(() => {
          this.seekCommitTimer = null;
          this.commitSeekPreview();
        }, 100);
        return;
      }

      if (this.seekPreviewSeconds != null) {
        const requestedMs = Math.round(Number(this.seekPreviewSeconds) * 1000);
        const targetMs = this.partyUserSeekTarget ? this.partyUserSeekTarget(requestedMs) : requestedMs;
        if (targetMs != null) {
          this.suppressControlsForHiddenSeek();
          this.seekPlaybackSeconds(targetMs / 1000);
          this.publishPartyPlayback?.({ positionMs: targetMs });
        }
      }

      if (this.stickyProgressFocus && this.controlsVisible) {
        this.focusProgressBar();
        this.scheduleProgressBarRefocus();
      }

      this.seekPreviewSeconds = null;
      this.seekPreviewCommitOnRelease = false;
      this.seekPreviewLastInputAt = 0;
      this.seekRepeatCount = 0;
      if (this.seekCommitTimer) {
        clearTimeout(this.seekCommitTimer);
        this.seekCommitTimer = null;
      }

      this.seekOverlayVisible = !this.controlsVisible;
      this.renderSeekOverlay();

      if (this.seekOverlayTimer) {
        clearTimeout(this.seekOverlayTimer);
      }
      this.seekOverlayTimer = setTimeout(() => {
        this.seekOverlayVisible = false;
        this.seekPreviewDirection = 0;
        this.renderSeekOverlay();
        if (this.autoHideControlsAfterSeek && this.controlsVisible) {
          this.autoHideControlsAfterSeek = false;
          this.stickyProgressFocus = false;
          this.setControlsVisible(false);
          return;
        }
        if (this.stickyProgressFocus && this.controlsVisible) {
          this.focusProgressBar();
          this.scheduleProgressBarRefocus();
        }
        this.resetControlsAutoHide();
      }, 700);
    },
    cancelSeekPreview({ commit = false } = {}) {
      if (commit) {
        this.commitSeekPreview();
        return;
      }

      if (this.seekCommitTimer) {
        clearTimeout(this.seekCommitTimer);
        this.seekCommitTimer = null;
      }
      if (this.seekOverlayTimer) {
        clearTimeout(this.seekOverlayTimer);
        this.seekOverlayTimer = null;
      }

      this.seekPreviewSeconds = null;
      this.seekPreviewCommitOnRelease = false;
      this.seekPreviewLastInputAt = 0;
      this.seekPreviewDirection = 0;
      this.seekRepeatCount = 0;
      this.seekOverlayVisible = false;
      this.autoHideControlsAfterSeek = false;
      this.seekOverlaySuppressControlsUntil = 0;
      this.renderSeekOverlay();
    },
    togglePause({ focusControls = true } = {}) {
      this.expireStaleSeekPreviewIfNeeded();
      const preserveProgressFocus = this.controlFocusZone === "progress";
      if (this.isExternalFrameMode()) {
        return;
      }
      if (this.isPartyControlLocked?.()) {
        this.toggleOwnPlayback();
        this.renderControlButtons();
        return;
      }
      const wasPaused = this.getPlaybackControlPaused();
      this.togglePauseLocally({ focusControls, preserveProgressFocus });
      this.publishPartyPlayback?.({ paused: !wasPaused });
    },
    togglePauseLocally({ focusControls = true, preserveProgressFocus = false } = {}) {
      if (this.getPlaybackControlPaused()) {
        this.dismissPauseOverlay();
        const resumed = PlayerController.resume();
        if (resumed === false) {
          // Before the first frame the startup timers recover a dead session, so PLAY ends the pause.
          this.paused = Boolean(this.hasPresentedPlaybackFrame) && !this.tizenAvPlayConnectionRetryTimer;
          this.updateMediaSessionPlaybackState();
          this.setControlsVisible(true, { focus: focusControls && !preserveProgressFocus });
          if (preserveProgressFocus) {
            this.controlFocusZone = "progress";
          }
          this.renderControlButtons();
          this.restartStartupWaitOnPlay?.();
          return;
        }
        this.paused = false;
        // A pause during the resume seek can leave the restore unconfirmed.
        // Re-issue it now instead of resuming from the native position (0).
        if (this.pendingPlaybackRestore) {
          this.pendingPlaybackRestore.lastAttemptAt = Math.max(Date.now(), Number(PlayerController.avplaySeekSettledAt || 0) + 1);
          if (!PlayerController.avplaySeekInFlight) {
            this.attemptPendingPlaybackRestore?.({ force: true });
          }
        }
        this.updateMediaSessionPlaybackState();
        this.setControlsVisible(true, { focus: false });
        if (preserveProgressFocus) {
          this.controlFocusZone = "progress";
        }
        this.renderControlButtons();
        this.restartStartupWaitOnPlay?.();
        return;
      }

      PlayerController.pause();
      this.paused = true;
      this.updateMediaSessionPlaybackState();
      if (!focusControls && !preserveProgressFocus) {
        this.controlFocusZone = "";
      }
      this.setControlsVisible(true, { focus: focusControls && !preserveProgressFocus });
      if (preserveProgressFocus) {
        this.controlFocusZone = "progress";
      }
      this.renderControlButtons();
      this.schedulePauseOverlay();
    }
  };
}
