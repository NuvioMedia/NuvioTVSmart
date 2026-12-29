import * as internals from "./playerScreenContext.js";
import { LastPlaybackStore } from "../../../data/local/lastPlaybackStore.js";

export function createPlayerScreenMethods34() {
  const {
    PlayerController,
    shouldAllowNativePlaybackDuringStartupAudioGate,
    isExpiredStreamUrl,
    Environment,
    WEBOS_REMOTE_MKV_AUDIO_GATE_MAX_WAIT_MS,
    claimEngineFsPlayback
  } = internals;

  return {
    async playStreamByUrl(
      streamUrl,
      {
        preservePanel = false,
        resetSilentAudioState = true,
        preservePlaybackState = false,
        recoveryPositionSeconds = 0,
        preservePendingRestore = false,
        preserveStartupRecoveryState = false,
        preservePlaybackRecoveryState = false,
        preserveTizenAvPlayConnectionRetryState = false,
        forceEngine = null,
        sourceCandidate: explicitSourceCandidate = null,
        mountToken = null
      } = {}
    ) {
      if (!this.isActiveMountToken(mountToken)) {
        return;
      }
      const webOsAddonSubtitleRestoreRequestId = Number(this.webOsAddonSubtitleRestoreRequestId || 0) + 1;
      this.webOsAddonSubtitleRestoreRequestId = webOsAddonSubtitleRestoreRequestId;
      this.pendingWebOsAddonSubtitleRestore = null;
      if (!preserveTizenAvPlayConnectionRetryState) {
        if (this.tizenAvPlayConnectionRetryTimer) {
          clearTimeout(this.tizenAvPlayConnectionRetryTimer);
        }
        if (this.tizenAvPlayConnectionRetryBudgetResetTimer) {
          clearTimeout(this.tizenAvPlayConnectionRetryBudgetResetTimer);
        }
        this.tizenAvPlayConnectionRetryTimer = null;
        this.tizenAvPlayConnectionRetryBudgetResetTimer = null;
        this.tizenAvPlayConnectionRetryAttempts = 0;
      }
      if (this.isExternalFrameMode()) {
        return;
      }
      if (!streamUrl) {
        return;
      }

      const normalizedStreamUrl = String(streamUrl || "").trim();
      const previousSourceCandidate = this.getCurrentStreamCandidate();
      const sourceCandidate =
        explicitSourceCandidate || this.getStreamCandidateByUrl(normalizedStreamUrl) || this.getCurrentStreamCandidate();
      const preserveWebOsTrackSelections = this.shouldPreserveWebOsTrackSelections(
        previousSourceCandidate,
        sourceCandidate,
        normalizedStreamUrl,
        forceEngine
      );
      if (isExpiredStreamUrl(normalizedStreamUrl)) {
        this.showExpiredStreamError(normalizedStreamUrl, {
          sourceCandidate,
          reason: "stream-url-expired"
        });
        return;
      }
      const selectedAddonSubtitleId = String(this.selectedAddonSubtitleId || "").trim();
      if (preserveWebOsTrackSelections && selectedAddonSubtitleId) {
        this.subtitleSelectionToken = Number(this.subtitleSelectionToken || 0) + 1;
        this.pendingWebOsAddonSubtitleRestore = {
          requestId: webOsAddonSubtitleRestoreRequestId,
          subtitleId: selectedAddonSubtitleId,
          subtitleSelectionToken: Number(this.subtitleSelectionToken || 0),
          playbackUrl: normalizedStreamUrl,
          mountToken,
          previousControllerPlayRequestToken: Number(PlayerController.playRequestToken || 0),
          previousNativeMediaIdLookupToken: Number(PlayerController.nativeMediaIdLookupToken || 0),
          previousSubtitleLoadToken: Number(this.subtitleLoadToken || 0),
          nativeMetadataReady: false,
          expectedControllerPlayRequestToken: 0
        };
      }

      const awaitingStreamStartToken = Number(this.hdrAwaitingStreamStartToken || 0) + 1;
      this.hdrAwaitingStreamStartToken = awaitingStreamStartToken;
      this.hdrAwaitingStreamStart = "pending-bootstrap";
      let streamStartHandedOff = false;
      const clearAwaitingStreamStart = () => {
        if (this.hdrAwaitingStreamStartToken === awaitingStreamStartToken) {
          this.hdrAwaitingStreamStart = false;
        }
      };
      try {
        const selectedIndex = this.streamCandidates.findIndex((entry) => entry.url === normalizedStreamUrl);
        if (selectedIndex >= 0) {
          this.currentStreamIndex = selectedIndex;
        }
        const sourceContext = this.getPlaybackSourceContext(sourceCandidate);
        if (sourceContext) {
          this.activePlaybackSourceContext = sourceContext;
        }
        const nextEngineFsState = this.getEngineFsStateForStream(sourceCandidate);
        const prioritizeWebOsRemoteMkvPlayback =
          Environment.isWebOS() && !nextEngineFsState && this.isCurrentSourceLikelyMkv(streamUrl, sourceCandidate);
        const allowNativePlaybackDuringStartupAudioGate = shouldAllowNativePlaybackDuringStartupAudioGate({
          isHlsPlayback: this.isCurrentSourceLikelyHls(streamUrl, sourceCandidate),
          isPrioritizedWebOsRemoteMkvPlayback: prioritizeWebOsRemoteMkvPlayback
        });
        const sameEngineFsState = this.isSameEngineFsState(this.currentEngineFsStream, nextEngineFsState);
        if (this.currentEngineFsStream && !this.isSameEngineFsState(this.currentEngineFsStream, nextEngineFsState)) {
          const removePreviousTorrent =
            !nextEngineFsState ||
            String(this.currentEngineFsStream.infoHash || "").toLowerCase() !== String(nextEngineFsState.infoHash || "").toLowerCase();
          await this.releaseCurrentEngineFsStream("source-change", {
            removeTorrent: removePreviousTorrent
          });
          if (!this.isActiveMountToken(mountToken)) {
            return;
          }
        }
        if (!sameEngineFsState) {
          if (this.engineFsStartupRetryTimer) {
            clearTimeout(this.engineFsStartupRetryTimer);
            this.engineFsStartupRetryTimer = null;
          }
          this.engineFsStartupErrorRetries = 0;
          this.lastEngineFsStartupErrorStats = null;
        }

        const preservePresentedPlaybackFrame = Boolean(preservePlaybackRecoveryState && this.hasPresentedPlaybackFrame);
        if (!preservePresentedPlaybackFrame) {
          this.resetPlaybackEngineValidation();
        }
        if (!preservePlaybackRecoveryState) {
          this.playbackRecoveryActive = false;
          this.playbackRecoveryAttempts = 0;
        }
        this.playbackRecoveryActive = preservePresentedPlaybackFrame;
        this.hasPresentedPlaybackFrame = preservePresentedPlaybackFrame;
        this.webOsNativeStartupLoadingExtended = false;
        if (!preserveStartupRecoveryState) {
          this.webOsNativeReadyStartupRetries = 0;
        }
        this.startupPlaybackBaselineSeconds = null;
        this.startupPlaybackHasAdvanced = false;
        this.bufferingActive = false;
        this.bufferingSpinnerBaselineSeconds = null;
        this.clearStartupError();
        this.loadingVisible = true;
        this.updateLoadingVisibility();
        this.clearBufferingSpinnerTimer();
        if (nextEngineFsState) {
          this.releaseStartupAudioGate({ resume: false });
        } else {
          this.enableStartupAudioGate({
            allowNativePlayback: allowNativePlaybackDuringStartupAudioGate,
            maxWaitMs: prioritizeWebOsRemoteMkvPlayback ? WEBOS_REMOTE_MKV_AUDIO_GATE_MAX_WAIT_MS : 0
          });
        }
        this.cancelSeekPreview({ commit: false });
        // Live channels always reconnect at the live edge: a timestamp from the
        // previous session is outside the new live window and seeking to it
        // replays old scenes or stalls the reopened native player.
        const isLivePlaybackItem = PlayerController.isLivePlaybackItemType?.() === true;
        if (isLivePlaybackItem) {
          this.pendingPlaybackRestore = null;
        } else if (preservePlaybackState) {
          const currentSeconds = this.getPlaybackCurrentSeconds();
          const hasUsefulCurrentPosition = Number.isFinite(currentSeconds) && currentSeconds > 1;
          // A clock below one second is the start of the reopened stream, not a
          // resume target: keep the position captured before the retry delay.
          const restoreTimeSeconds = hasUsefulCurrentPosition ? currentSeconds : recoveryPositionSeconds;
          const video = PlayerController.video;
          const usingAvPlay = typeof PlayerController.isUsingAvPlay === "function" ? PlayerController.isUsingAvPlay() : false;
          const hasExistingResumeRestore = Boolean(
            this.pendingPlaybackRestore &&
            (Number(this.pendingPlaybackRestore.timeSeconds || 0) > 1 || Number(this.pendingPlaybackRestore.progressPercent || 0) > 0)
          );
          // Without a position there is nothing to go back to. The startup gate keeps a direct file paused
          // until the restore is gone, and a paused video sends no events that could finish it. Like
          // Android, another source always starts playing; only a reload of the same one stays paused.
          const nothingToRestore = !hasExistingResumeRestore && !(Number.isFinite(restoreTimeSeconds) && restoreTimeSeconds > 0);
          if (nothingToRestore && (!this.paused || this.activePlaybackUrl !== streamUrl)) {
            this.pendingPlaybackRestore = null;
          } else if (!(hasExistingResumeRestore && !hasUsefulCurrentPosition)) {
            this.pendingPlaybackRestore = {
              timeSeconds: Number.isFinite(restoreTimeSeconds) ? restoreTimeSeconds : 0,
              paused: Boolean(this.paused || (!usingAvPlay && video?.paused)),
              attempts: 0,
              lastAttemptAt: 0
            };
          }
        } else if (!(preservePendingRestore && this.pendingPlaybackRestore)) {
          this.pendingPlaybackRestore = null;
        }
        this.markPlaybackProgress();
        this.clearPlaybackStallGuard();
        this.clearSubtitleCueStyleBindings();
        this.clearEmbeddedSubtitleCueRefreshTimers();
        if (resetSilentAudioState) {
          this.silentAudioFallbackAttempts.clear();
          this.silentAudioFallbackCount = 0;
        }

        if (!preservePanel) {
          this.closeSourcesPanel();
        }

        this.clearSubtitleDelayOverlayTimer();
        this.subtitleDialogVisible = false;
        this.subtitleDelayOverlayVisible = false;
        this.subtitleTimingDialogVisible = false;
        this.resetSubtitleAutoSyncState();
        this.resetAutomaticSubtitleSyncState({ resetStartupKey: true });
        this.audioDialogVisible = false;
        this.speedDialogVisible = false;
        if (!preserveWebOsTrackSelections) {
          this.selectedAddonSubtitleId = null;
          this.selectedSubtitleTrackIndex = -1;
          this.selectedEmbeddedSubtitleTrackIndex = -1;
          this.selectedManifestSubtitleTrackId = null;
          this.startupSubtitlePreferenceApplied = false;
          this.startupSubtitlePreferenceApplying = false;
          this.userSubtitleTrackSelected = false;
          this.startupAudioPreferenceApplied = false;
          this.startupAudioPreferenceApplying = false;
          this.startupAudioFallbackApplied = false;
          this.userAudioTrackSelected = false;
          this.tizenLateAudioPreferenceAttempted = false;
          this.webOsLateAudioPreferenceAttempted = false;
          this.startupAudioTrackSetSignature = "";
          this.builtInSubtitleCount = 0;
          this.embeddedSubtitleTracks = [];
          this.embeddedAudioTracks = [];
          this.selectedEmbeddedAudioTrackIndex = -1;
          PlayerController.clearWebOsTrackSelections?.();
        }
        this.clearStartupAudioPreferenceRetry();
        if (!preserveWebOsTrackSelections && typeof PlayerController.cancelWebOsAudioTrackSelection === "function") {
          PlayerController.cancelWebOsAudioTrackSelection();
        }
        this.pendingWebOsAudioSelection = null;
        this.failedAutomaticAudioFallbackEntryId = "";
        this.startupTrackPreferenceReady = false;
        this.clearBitmapSubtitleOverlay({ dispose: true });
        this.destroyAssSubtitleRenderer();
        this.clearSubtitleCueStyleBindings();
        this.clearMountedExternalSubtitleTracks();
        this.trackDiscoveryInProgress = true;
        this.clearTrackDiscoveryTimer();
        this.trackDiscoveryStartedAt = 0;
        this.trackDiscoveryDeadline = 0;
        const previousPlaybackUrl = this.activePlaybackUrl;
        this.activePlaybackUrl = streamUrl;
        this.syncHdrPresentation?.();
        if (!preservePresentedPlaybackFrame) {
          this.scheduleSourceStartupTimeout?.();
        }
        if (previousPlaybackUrl !== streamUrl) {
          this.hasRetriedCurrentStreamAfter416 = false;
          this.resetLivePlaybackState?.();
          this.skipIntervals = [];
          this.activeSkipInterval = null;
          this.skipIntervalDismissed = false;
          this.skipIntroAutoHidden = false;
          this.skipIntroCountdownProgress = 0;
          this.skipIntroSuppressedKey = "";
          this.skipIntroSuppressedUntil = 0;
          this.stopSkipIntroCountdownAnimation?.();
          this.chapterSkipIntervalsLoaded = false;
          this.chapterSkipIntervalsRetryAt = 0;
          this.chapterProbeTimeouts = 0;
          this.playerChapters = [];
          this.closeChaptersPanel?.({ restoreFocus: false });
          this.chaptersRequestToken = Number(this.chaptersRequestToken || 0) + 1;
          this.skipIntroApiIntervals = [];
          this.skipIntroChapterIntervals = [];
          void this.fetchSkipIntervals();
        }
        this.currentEngineFsStream = nextEngineFsState || null;
        if (this.currentEngineFsStream) {
          this.engineFsPlaybackToken = claimEngineFsPlayback(this.currentEngineFsStream);
          this.startEngineFsKeepAlive(this.currentEngineFsStream);
        } else {
          this.engineFsPlaybackToken = "";
          this.stopEngineFsKeepAlive();
          this.prefetchTizenEmbeddedAudioTracks(streamUrl, sourceCandidate);
        }
        this.embeddedTrackRequestPromise = null;
        this.embeddedTrackRequestUrl = "";
        if (!preserveWebOsTrackSelections) {
          this.lastEmbeddedTrackProbeUrl = "";
        }
        this.lastEmbeddedTrackRetryAt = 0;
        this.lastTrackWarmupAt = Date.now();
        const playbackContext = {
          ...this.buildPlaybackContext(sourceCandidate),
          forceEngine,
          preserveTrackSelections: preserveWebOsTrackSelections,
          forceLocalProxy: this.tizenLocalProxyRequiredUrl === normalizedStreamUrl
        };
        LastPlaybackStore.remember({
          url: /^https?:\/\//i.test(normalizedStreamUrl) ? normalizedStreamUrl : String(nextEngineFsState?.playbackUrl || ""),
          headers: playbackContext.requestHeaders
        });
        const startPlayback = (url, context, options) => {
          if (this.hdrAwaitingStreamStartToken === awaitingStreamStartToken) {
            this.hdrAwaitingStreamStart = "starting";
          }
          streamStartHandedOff = true;
          let playbackPromise;
          try {
            playbackPromise = this.startPlayerControllerPlayback(url, context, options);
          } catch (error) {
            clearAwaitingStreamStart();
            throw error;
          }
          const pendingRestore = this.pendingWebOsAddonSubtitleRestore;
          const controllerPlayRequestToken = Number(PlayerController.playRequestToken || 0);
          if (
            pendingRestore?.requestId === webOsAddonSubtitleRestoreRequestId &&
            controllerPlayRequestToken > pendingRestore.previousControllerPlayRequestToken
          ) {
            pendingRestore.expectedControllerPlayRequestToken = controllerPlayRequestToken;
          }
          Promise.resolve(playbackPromise).then(clearAwaitingStreamStart, clearAwaitingStreamStart);
          return playbackPromise;
        };
        if (prioritizeWebOsRemoteMkvPlayback) {
          if (!preserveWebOsTrackSelections) {
            playbackContext.prepareNativeSource = () => this.prepareDirectAudioConversion?.();
          }
          // Claim the remote media request before the companion service probes the
          // same URL. Some providers rate-limit simultaneous Range requests.
          await startPlayback(this.activePlaybackUrl, playbackContext, {
            mountToken,
            sourceCandidate
          });
          if (!this.isActiveMountToken(mountToken)) {
            return;
          }
        }
        this.loadSubtitles();
        this.startTrackDiscoveryWindow({
          durationMs: prioritizeWebOsRemoteMkvPlayback ? WEBOS_REMOTE_MKV_AUDIO_GATE_MAX_WAIT_MS : 7000
        });
        if (this.currentEngineFsStream || prioritizeWebOsRemoteMkvPlayback) {
          this.initialEmbeddedTrackBootstrapPromise = null;
        } else {
          const embeddedSubtitleWarmupPromise = this.loadEmbeddedSubtitleTracks();
          this.initialEmbeddedTrackBootstrapPromise = embeddedSubtitleWarmupPromise;
          embeddedSubtitleWarmupPromise.finally(() => {
            if (this.initialEmbeddedTrackBootstrapPromise === embeddedSubtitleWarmupPromise) {
              this.initialEmbeddedTrackBootstrapPromise = null;
            }
          });
          await this.waitForInitialEmbeddedTrackBootstrap();
          if (!this.isActiveMountToken(mountToken)) {
            return;
          }
        }
        this.updateModalBackdrop();
        this.renderSubtitleDialog();
        this.renderAudioDialog();
        this.renderSpeedDialog();
        const loadTrackDataAfterPlayback = (playbackUrl) => {
          if (!this.isActiveMountToken(mountToken) || this.activePlaybackUrl !== playbackUrl) {
            return;
          }
          this.loadManifestTrackDataForCurrentStream(playbackUrl);
        };
        if (!prioritizeWebOsRemoteMkvPlayback) {
          // Let the player own the first manifest request. Some live providers
          // allow a single connection and reject the extra probe at startup.
          const playbackUrl = this.activePlaybackUrl;
          const playbackPromise = startPlayback(playbackUrl, playbackContext, {
            mountToken,
            sourceCandidate
          });
          void playbackPromise.then(
            () => {
              // The startup watchdog was armed before the route was known; a
              // direct AVPlay start that can still fall back gets the short one.
              if (this.activePlaybackUrl === playbackUrl && this.loadingVisible && this.canRetryTizenAvPlayThroughLocalProxy?.()) {
                this.schedulePlaybackStallGuard();
              }
              loadTrackDataAfterPlayback(playbackUrl);
            },
            () => loadTrackDataAfterPlayback(playbackUrl)
          );
        } else {
          loadTrackDataAfterPlayback(this.activePlaybackUrl);
        }
        this.paused = false;
        this.refreshTrackDialogs();
        this.updateUiTick();
        this.setControlsVisible(true, { focus: false });
        this.schedulePlaybackStallGuard();
      } finally {
        if (!streamStartHandedOff) {
          clearAwaitingStreamStart();
        }
      }
    }
  };
}
