import * as internals from "./playerScreenContext.js";

// Samsung AVPlay can freeze on a single frame while it keeps reporting PLAYING
// and stops advancing getCurrentTime(). No buffering/error callback fires, so
// the existing stall guard is never armed and the UI stays frozen until the
// viewer seeks past the frame. Watch the playback clock and skip ahead once it
// has not moved for long enough to rule out a brief decoder hiccup.
const TIZEN_AVPLAY_FROZEN_FRAME_STALL_MS = 6000;
const TIZEN_AVPLAY_FROZEN_FRAME_SAMPLE_INTERVAL_MS = 500;
const TIZEN_AVPLAY_FROZEN_FRAME_PROGRESS_EPSILON_SECONDS = 0.25;
const TIZEN_AVPLAY_FROZEN_FRAME_SKIP_SECONDS = 10;
const TIZEN_AVPLAY_FROZEN_FRAME_MAX_RECOVERIES = 3;
const TIZEN_AVPLAY_FROZEN_FRAME_RECOVERY_WINDOW_MS = 60000;

export function createPlayerScreenMethods78() {
  const { PlayerController, Environment } = internals;

  return {
    resetTizenAvPlayFrozenFrameWatch({ positionSeconds = null, now = Date.now() } = {}) {
      const position = Number(positionSeconds);
      const hasPosition = positionSeconds !== null && Number.isFinite(position);
      this.tizenAvPlayFrozenFrameAnchorSeconds = hasPosition ? position : null;
      this.tizenAvPlayFrozenFrameAnchorAt = hasPosition ? now : 0;
    },
    checkTizenAvPlayFrozenFrame(currentSeconds = null) {
      const engine = String(PlayerController?.playbackEngine || "").trim();
      const isTizenAvPlay = Environment?.isTizen?.() === true && engine === "tizen-avplay";
      if (!isTizenAvPlay) {
        this.resetTizenAvPlayFrozenFrameWatch();
        return false;
      }
      const position = Number(currentSeconds);
      const canWatch = Boolean(
        this.hasPresentedPlaybackFrame &&
        !this.paused &&
        !this.seekLoading &&
        !this.bufferingActive &&
        !this.loadingVisible &&
        !this.sourcesPanelVisible &&
        !this.pendingPlaybackRestore &&
        !this.startupAudioGateActive &&
        !PlayerController.isTizenDtsAudioBuffering?.() &&
        !this.isStartupErrorVisible?.() &&
        !this.isExternalFrameMode?.() &&
        !this.isLivePlayback?.() &&
        Number.isFinite(position) &&
        position > 0
      );
      if (!canWatch) {
        this.resetTizenAvPlayFrozenFrameWatch();
        return false;
      }

      const now = Date.now();
      if (now - Number(this.tizenAvPlayFrozenFrameCheckedAt || 0) < TIZEN_AVPLAY_FROZEN_FRAME_SAMPLE_INTERVAL_MS) {
        return false;
      }
      this.tizenAvPlayFrozenFrameCheckedAt = now;

      const avplayState = String(PlayerController.getAvPlayState?.() || "")
        .trim()
        .toUpperCase();
      if (avplayState !== "PLAYING" || !PlayerController.isPlaying) {
        this.resetTizenAvPlayFrozenFrameWatch({ positionSeconds: position, now });
        return false;
      }

      const anchor = this.tizenAvPlayFrozenFrameAnchorSeconds;
      const anchorAt = Number(this.tizenAvPlayFrozenFrameAnchorAt || 0);
      const hasAnchor = anchor !== null && anchor !== undefined && Number.isFinite(Number(anchor)) && anchorAt > 0;
      if (
        !hasAnchor ||
        position < Number(anchor) - 0.5 ||
        position >= Number(anchor) + TIZEN_AVPLAY_FROZEN_FRAME_PROGRESS_EPSILON_SECONDS
      ) {
        this.tizenAvPlayFrozenFrameAnchorSeconds = position;
        this.tizenAvPlayFrozenFrameAnchorAt = now;
        return false;
      }
      if (now - anchorAt < TIZEN_AVPLAY_FROZEN_FRAME_STALL_MS) {
        return false;
      }
      return this.recoverTizenAvPlayFrozenFrame({ positionSeconds: position, now });
    },
    recoverTizenAvPlayFrozenFrame({ positionSeconds = 0, now = Date.now() } = {}) {
      const url = String(this.activePlaybackUrl || "").trim();
      const position = Number(positionSeconds);
      this.resetTizenAvPlayFrozenFrameWatch({ positionSeconds: position, now });
      if (this.tizenAvPlayFrozenFrameRecoveryUrl !== url) {
        this.tizenAvPlayFrozenFrameRecoveryUrl = url;
        this.tizenAvPlayFrozenFrameRecoveryAt = [];
      }
      const windowStart = now - TIZEN_AVPLAY_FROZEN_FRAME_RECOVERY_WINDOW_MS;
      const recentRecoveries = (Array.isArray(this.tizenAvPlayFrozenFrameRecoveryAt) ? this.tizenAvPlayFrozenFrameRecoveryAt : []).filter(
        (recoveredAt) => Number(recoveredAt) > windowStart
      );
      this.tizenAvPlayFrozenFrameRecoveryAt = recentRecoveries;

      const durationSeconds = Number(this.getPlaybackDurationSeconds?.() || 0);
      const targetSeconds = Math.max(0, position + TIZEN_AVPLAY_FROZEN_FRAME_SKIP_SECONDS);
      const canSkipAhead = !Number.isFinite(durationSeconds) || durationSeconds <= 0 || targetSeconds < durationSeconds - 1;
      let didSeek = false;
      let reason = "skip-ahead";
      if (recentRecoveries.length >= TIZEN_AVPLAY_FROZEN_FRAME_MAX_RECOVERIES || !canSkipAhead) {
        reason = "limit-reached";
      } else {
        recentRecoveries.push(now);
        this.tizenAvPlayFrozenFrameRecoveryAt = recentRecoveries;
        // Log before issuing the seek: on a wedged decoder the native seekTo
        // bridge call can block until the native session settles, so this is
        // the only point where the detection timestamp is accurate.
        console.warn("Tizen AVPlay picture frozen while playing; skipping ahead to recover", {
          url,
          positionSeconds: Math.round(position * 100) / 100,
          targetSeconds: Math.round(targetSeconds * 100) / 100,
          attempt: recentRecoveries.length,
          limit: TIZEN_AVPLAY_FROZEN_FRAME_MAX_RECOVERIES
        });
        didSeek = Boolean(this.seekPlaybackSeconds?.(targetSeconds));
        if (!didSeek) {
          reason = "seek-unavailable";
        }
      }

      if (!didSeek) {
        console.warn("Tizen AVPlay picture stayed frozen while playing; automatic recovery stopped", {
          url,
          positionSeconds: Math.round(position * 100) / 100,
          recoveriesInWindow: recentRecoveries.length,
          reason
        });
        this.presentTizenAvPlayFrozenFrameFailure?.({ positionSeconds: position, url });
        return false;
      }

      return true;
    },
    presentTizenAvPlayFrozenFrameFailure({ positionSeconds = 0, url = "" } = {}) {
      const playbackUrl = String(url || this.activePlaybackUrl || "").trim();
      const sourceCandidate = this.getStreamCandidateByUrl?.(playbackUrl) || this.getCurrentStreamCandidate?.();
      this.markPlaybackSourceFailed?.(playbackUrl);
      this.clearPlaybackStallGuard?.();
      this.releaseStartupAudioGate?.({ resume: false });
      PlayerController.pause?.();
      if (PlayerController.isPlaying === true) {
        try {
          // A wedged AVPlay session can reject pause while still reporting
          // PLAYING. Close it before leaving playback so the pause-overlay
          // sync cannot flip the UI back to playing and re-arm the watchdog.
          PlayerController.teardownAvPlay?.();
          PlayerController.isPlaying = false;
          PlayerController.syncPlaybackKeepAwake?.();
        } catch (_) {
          // The sources panel still lets the viewer pick another source.
        }
      }
      this.loadingVisible = false;
      this.bufferingActive = false;
      this.paused = true;
      this.dismissPauseOverlay?.();
      this.updateLoadingVisibility?.();
      this.updateMediaSessionPlaybackState?.();
      this.setControlsVisible?.(true, { focus: false });
      const message = `${this.mediaErrorMessage?.(0, "", sourceCandidate) || "Playback error"}. Choose another source manually.`;
      console.warn("Tizen AVPlay picture stayed frozen; leaving playback for manual source selection", {
        url: playbackUrl,
        positionSeconds: Math.round(Number(positionSeconds || 0) * 100) / 100
      });
      if (typeof this.openSourcesPanel === "function") {
        this.openSourcesPanel();
      } else {
        this.sourcesPanelVisible = true;
      }
      // openSourcesPanel() can start a source reload, which clears the previous
      // sourcesError. Publish the frozen-frame explanation afterwards so the
      // viewer still sees why playback stopped.
      this.sourcesError =
        this.formatPlaybackErrorForSources?.(message, {
          mediaErrorCode: 0,
          detail: "",
          streamCandidate: sourceCandidate,
          playbackUrl,
          reason: "frozen-frame"
        }) || message;
      this.renderSourcesPanel?.();
      this.updateUiTick?.();
    }
  };
}
