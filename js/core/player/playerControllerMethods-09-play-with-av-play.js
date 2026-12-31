import * as internals from "./playerController.js";

export function createPlayerControllerMethods09() {
  const { Platform, logTizenAvPlayDebug, isTizenAvPlayDebugEnabled } = internals;

  return {
    // `requestUrl` is the playback the session belongs to when AVPlay opens a
    // local rewrite of it (audio conversion or MKV subtitle filtering).
    playWithAvPlay(url, requestHeaders = {}, _sourceType = null, playToken = null, requestUrl = url, mkvSession = null) {
      if (!this.canUseAvPlay()) {
        return false;
      }
      if (!this.isPlaybackRequestActive(playToken, requestUrl)) {
        return false;
      }

      const avplay = this.getAvPlay();
      if (!avplay) {
        return false;
      }

      this.teardownAvPlay();
      this.tizenMkvSession = mkvSession;
      // A direct retry uses the same token and source. Ignore any late
      // notifications from the discarded local session.
      const isCurrent = () => (!mkvSession || this.tizenMkvSession === mkvSession) && this.isPlaybackRequestActive(playToken, requestUrl);
      const retryDirect = () =>
        mkvSession && !this.avplayPreparedHandled && this.playWithAvPlay(requestUrl, requestHeaders, _sourceType, playToken);

      this.avplayUrl = String(url || "");
      if (/[^ -~]/.test(this.avplayUrl)) {
        // Android's HTTP client percent-encodes these characters itself.
        try {
          this.avplayUrl = new URL(this.avplayUrl).href;
        } catch (_) {
          // Let AVPlay report the malformed URL.
        }
      }
      this.avplayReady = false;
      this.avplayInitialBufferingStarted = false;
      this.avplayEnded = false;
      this.avplayCurrentTimeMs = 0;
      this.avplayTimelinePolledAt = 0;
      this.avplayDurationMs = 0;
      this.avplaySubtitleDiagnosticCallbackPendingAt = 0;
      this.lastPlaybackErrorCode = 0;
      this.playbackEngine = this.getPlatformAvplayEngineName();
      this.emitVideoEvent("waiting", { playbackEngine: this.playbackEngine });

      try {
        avplay.open(this.avplayUrl);
        // Do not expose the AVPlay session to resize/focus callbacks until open
        // has moved the native object out of NONE and into IDLE.
        this.avplayActive = true;
        this.configureAvPlayForSource(requestHeaders);
        this.configureAvPlayBuffering();
      } catch (error) {
        this.lastPlaybackErrorCode = this.mapAvPlayErrorToMediaCode([error?.name, error?.message].filter(Boolean).join(": ") || error);
        this.cancelProxyRedirectObservation?.();
        this.cancelProxyRedirectObservation = null;
        this.teardownAvPlay();
        this.playbackEngine = "none";
        return false;
      }

      try {
        avplay.setListener?.({
          onbufferingstart: () => {
            if (!isCurrent()) {
              return;
            }
            if (!this.avplayBufferingStartedAt) {
              this.avplayBufferingStartedAt = Date.now();
            }
            this.avplayBufferingProgress = null;
            this.avplayReady = false;
            let armedInitialBufferingBlackout = false;
            if (!this.avplayInitialBufferingStarted && !this.avplayPreparedHandled) {
              this.avplayInitialBufferingStarted = true;
              this.emitVideoEvent("avplaybufferingstart", { playbackEngine: this.playbackEngine });
              armedInitialBufferingBlackout = Boolean(this.hdrDimPaintPending);
            }
            if (armedInitialBufferingBlackout) {
              setTimeout(() => {
                if (!isCurrent() || this.avplayReady) {
                  return;
                }
                this.emitVideoEvent("waiting", { playbackEngine: this.playbackEngine });
              }, 50);
            } else {
              this.emitVideoEvent("waiting", { playbackEngine: this.playbackEngine });
            }
          },
          onbufferingprogress: (percent) => {
            if (!isCurrent()) {
              return;
            }
            const numericPercent = Number(percent);
            if (Number.isFinite(numericPercent)) {
              this.avplayBufferingProgress = Math.max(0, Math.min(100, numericPercent));
            }
            // Fired per percent; getState() is a bridge call, so build the
            // log object only when AVPlay diagnostics are on (issue #1208).
            if (typeof isTizenAvPlayDebugEnabled !== "function" || isTizenAvPlayDebugEnabled()) {
              logTizenAvPlayDebug("Tizen AVPlay buffering progress", {
                percent: this.avplayBufferingProgress,
                state: this.getAvPlayState(),
                currentTimeMs: this.avplayCurrentTimeMs
              });
            }
          },
          onbufferingcomplete: () => {
            if (!isCurrent()) {
              return;
            }
            if (this.avplayBufferingStartedAt) {
              this.avplayLastBufferingDurationMs = Math.max(0, Date.now() - this.avplayBufferingStartedAt);
            }
            this.avplayBufferingStartedAt = 0;
            if (this.pendingAvPlayAudioTrackIndex >= 0) {
              this.desiredAvPlayAudioTrackUntil = Date.now() + 5000;
            }
            if (this.avplaySeekInFlight) {
              return;
            }
            // prepareAsync() reports success before some firmware leaves IDLE,
            // so a start-position seek requested from the prepared events is
            // deferred a second time with no later callback to apply it. The
            // player is READY here, which is enough to land the resume seek
            // before the first play().
            const deferredSeekMs = Number(this.avplayDeferredSeekMs || 0);
            if (deferredSeekMs > 0) {
              this.avplayDeferredSeekMs = 0;
              if (this.seekAvPlayTo(deferredSeekMs) || !this.isUsingAvPlay()) {
                return;
              }
              this.avplayDeferredSeekMs = deferredSeekMs;
            }
            this.avplayReady = true;
            this.reapplyAvPlayPlaybackRate();
            this.retryPendingAvPlayStartupAudioTrackSelection();
            this.applyAvPlayExternalSubtitleDelay();
            this.emitVideoEvent("canplay", { playbackEngine: this.playbackEngine });
          },
          oncurrentplaytime: (currentTimeMs) => {
            if (!isCurrent()) {
              return;
            }
            if (this.avplaySeekInFlight) {
              return;
            }
            const value = Number(currentTimeMs || 0);
            if (Number.isFinite(value) && value >= 0) {
              this.avplayCurrentTimeMs = value;
            }
            this.retryPendingAvPlayStartupAudioTrackSelection();
            this.applyAvPlayExternalSubtitleDelay();
            this.emitVideoEvent("timeupdate", { playbackEngine: this.playbackEngine });
          },
          onstreamcompleted: () => {
            if (!isCurrent()) {
              return;
            }
            this.avplayEnded = true;
            this.isPlaying = false;
            this.syncPlaybackKeepAwake();
            this.stopAvPlayTickTimer();
            const lastPositionMs = Number(this.avplayCurrentTimeMs || 0);
            this.refreshAvPlayTimeline();
            // Some firmware resets the native clock before reporting the end.
            this.avplayCurrentTimeMs = Math.max(Number(this.avplayCurrentTimeMs || 0), lastPositionMs);
            const completedDurationMs = Number(this.avplayDurationMs || 0);
            if (Number.isFinite(completedDurationMs) && completedDurationMs > 0 && !this.isAvPlayEndedEarly()) {
              this.avplayCurrentTimeMs = Math.max(Number(this.avplayCurrentTimeMs || 0), completedDurationMs);
            }
            this.emitVideoEvent("ended", { playbackEngine: this.playbackEngine });
            this.avplayReady = false;
            this.avplayPlaybackStarted = false;
            this.avplayPreparedHandled = false;
            this.cancelProxyRedirectObservation?.();
            this.cancelProxyRedirectObservation = null;
            // Close the native session on completion so the TV leaves HDR while
            // post-play is shown; the final frame is not retained without
            // setVideoStillMode().
            this.closeNativeAvPlaySession(avplay, { clearListener: false });
          },
          onsubtitlechange: (duration, subtitles, type, attributes) => {
            // A cue sent during a seek is stale or belongs to the text track
            // selected only for that seek.
            if (this.avplaySeekInFlight || !isCurrent()) {
              return;
            }
            const diagnosticSelectionAt = Number(this.avplaySubtitleDiagnosticCallbackPendingAt || 0);
            if (diagnosticSelectionAt > 0) {
              this.avplaySubtitleDiagnosticCallbackPendingAt = 0;
              const captureStartedAt = Number(globalThis.__NUVIO_DEBUG_TIZEN_AVPLAY_STARTED_AT__ || 0);
              if (globalThis.__NUVIO_DEBUG_TIZEN_AVPLAY__ === true && diagnosticSelectionAt >= captureStartedAt) {
                const subtitlePayload = String(subtitles || "");
                logTizenAvPlayDebug("Tizen AVPlay subtitle callback received", {
                  elapsedSinceSelectionMs: Math.max(0, Date.now() - diagnosticSelectionAt),
                  durationMs: Number(duration || 0) || 0,
                  type: String(type ?? ""),
                  attributeCount: Array.isArray(attributes) ? attributes.length : attributes == null ? 0 : 1,
                  hasPayload: subtitlePayload.length > 0,
                  payloadLength: subtitlePayload.length,
                  current: this.getAvPlaySubtitleDiagnosticSnapshot(),
                  selectedTrackIndex: Number(this.selectedAvPlaySubtitleTrackIndex),
                  outputDisabled: Boolean(this.avplaySubtitlesSilent),
                  renderMode: this.avplaySubtitleRenderMode,
                  nativeRendering: Boolean(this.avplayNativeSubtitleRendering)
                });
              }
            }
            this.emitVideoEvent("avplaysubtitlechange", {
              playbackEngine: this.playbackEngine,
              diagnosticSelectionAt,
              duration,
              subtitles,
              type,
              attributes
            });
          },
          onerror: (errorValue) => {
            if (!isCurrent()) {
              return;
            }
            if (retryDirect()) return;
            const avplayErrorDetail = this.getLastAvPlayErrorDiagnostic();
            const avplaySnapshot = this.getAvPlayDiagnosticSnapshot();
            this.clearAvPlaySeekTimeout();
            if (this.avplaySeekInFlight) {
              this.avplaySeekInFlight = false;
              this.avplayPauseAfterSeek = false;
              this.avplaySeekRequestToken = Number(this.avplaySeekRequestToken || 0) + 1;
            }
            this.avplayReady = false;
            this.avplayStartAfterHdrDimPaint = null;
            this.isPlaying = false;
            this.syncPlaybackKeepAwake();
            this.avplayBufferingStartedAt = 0;
            this.lastPlaybackErrorCode = this.mapAvPlayErrorToMediaCode(errorValue);
            this.stopAvPlayTickTimer();
            // A startup error can precede a successful play on Samsung
            // firmware (see startPreparedAvPlayPlayback); closing there would
            // destroy the session the startup flow is still waiting for.
            if (this.avplayPlaybackStarted) {
              this.avplayPlaybackStarted = false;
              this.avplayPreparedHandled = false;
              this.cancelProxyRedirectObservation?.();
              this.cancelProxyRedirectObservation = null;
              this.closeNativeAvPlaySession(avplay, { clearListener: false });
            }
            this.emitVideoEvent("error", {
              playbackEngine: this.playbackEngine,
              mediaErrorCode: this.lastPlaybackErrorCode,
              avplayError: String(errorValue || ""),
              avplayErrorDetail,
              avplaySnapshot
            });
          },
          onerrormsg: (errorType, errorMessage) => {
            if (!isCurrent()) {
              return;
            }
            const detail = this.normalizeAvPlayErrorDiagnostic(errorType, errorMessage);
            this.avplayLastErrorDiagnostic = detail;
            if (Platform.isTizen() && detail) {
              console.warn("[Nuvio AVPlay error detail]", detail);
            }
          }
        });
      } catch (_) {
        // Ignore listener setup failures; prepareAsync/play may still work.
      }

      // Samsung recommends installing the listener while AVPlay is IDLE before
      // configuring the display and starting prepareAsync.
      this.setAvPlayDisplayRect();

      // Some firmware reaches READY without ever calling prepareAsync's success
      // callback (Tizen 6 logs show state READY, time 0 and no playback start),
      // so the state is polled once prepareAsync has been issued and the same
      // handler runs from whichever arrives first.
      this.avplayPreparedHandled = false;
      // AVPlay is a single native session: when the native URL is still the one
      // being prepared, a superseded play token must not drop the only signal
      // that the file is ready, or nothing ever starts.
      const belongsToNativeSession = () =>
        !mkvSession && Boolean(this.avplayActive) && String(this.avplayUrl || "") === String(url || "").trim();
      const onPrepared = () => {
        if (!this.isUsingAvPlay() || (!isCurrent() && !belongsToNativeSession())) {
          return;
        }
        if (this.avplayPreparedHandled) {
          return;
        }
        this.avplayPreparedHandled = true;
        this.avplayReady = true;
        this.avplayEnded = false;
        // The handlers below can release the startup gate, which starts playback.
        // On slow TVs they run for seconds, and the sound would play behind the
        // loading screen, so the start waits until they are done (#472).
        this.avplayPreparedHandlersRunning = true;
        try {
          this.emitVideoEvent("avplayprepared", { playbackEngine: this.playbackEngine });
          this.reapplyTizenAvPlayDisplayRect();
          this.refreshAvPlayTimeline();
          this.syncAvPlayTrackInfo({ force: true });
          this.emitVideoEvent("loadedmetadata", { playbackEngine: this.playbackEngine });
          this.emitVideoEvent("loadeddata", { playbackEngine: this.playbackEngine });
          this.emitVideoEvent("canplay", { playbackEngine: this.playbackEngine });
          this.emitAvPlayTracksChanged();
        } finally {
          this.avplayPreparedHandlersRunning = false;
        }
        // Apply a seek that was requested while prepareAsync() was running
        // (normally the resume position). AVPlay is READY now, where seekTo()
        // is valid; the playback start below waits for it to settle.
        const deferredSeekMs = Number(this.avplayDeferredSeekMs || 0);
        this.avplayDeferredSeekMs = 0;
        if (deferredSeekMs > 0 && !this.avplaySeekInFlight) {
          this.seekAvPlayTo(deferredSeekMs);
        }
        if (this.startupAudioGateActive) {
          return;
        }
        this.startPreparedAvPlayPlayback({ syncTracks: true });
        this.reapplyTizenAvPlayDisplayRect(250);
      };

      const onPrepareError = (errorValue) => {
        if (!isCurrent()) {
          return;
        }
        if (retryDirect()) return;
        const avplayErrorDetail = this.getLastAvPlayErrorDiagnostic();
        const avplaySnapshot = this.getAvPlayDiagnosticSnapshot();
        this.lastPlaybackErrorCode = this.mapAvPlayErrorToMediaCode(errorValue);
        this.isPlaying = false;
        this.syncPlaybackKeepAwake();
        this.cancelProxyRedirectObservation?.();
        this.cancelProxyRedirectObservation = null;
        this.teardownAvPlay();
        this.playbackEngine = "none";
        this.emitVideoEvent("error", {
          playbackEngine: this.getPlatformAvplayEngineName(),
          mediaErrorCode: this.lastPlaybackErrorCode,
          avplayError: String(errorValue || ""),
          avplayErrorDetail,
          avplaySnapshot
        });
      };

      const pollPreparedState = ({ deadline = Date.now() + 20000 } = {}) => {
        this.clearAvPlayPreparedPoll();
        const tick = () => {
          if (this.avplayPreparedHandled || !this.isUsingAvPlay()) {
            return;
          }
          if (!isCurrent() && !belongsToNativeSession()) {
            return;
          }
          if (String(this.getAvPlayState?.() || "").toUpperCase() === "READY") {
            onPrepared();
            return;
          }
          if (Date.now() >= deadline) {
            return;
          }
          this.avplayPreparedPollTimer = setTimeout(tick, 400);
        };
        this.avplayPreparedPollTimer = setTimeout(tick, 400);
      };

      try {
        if (typeof avplay.prepareAsync === "function") {
          avplay.prepareAsync(onPrepared, onPrepareError);
          if (!mkvSession || this.tizenMkvSession === mkvSession) pollPreparedState();
        } else if (typeof avplay.prepare === "function") {
          avplay.prepare();
          onPrepared();
        } else {
          onPrepareError("prepare_not_supported");
        }
      } catch (error) {
        onPrepareError([error?.name, error?.message].filter(Boolean).join(": ") || error);
      }

      return true;
    },
    getCurrentTimeSeconds() {
      if (this.isUsingAvPlay()) {
        this.refreshAvPlayTimeline();
        return Math.max(0, Number(this.avplayCurrentTimeMs || 0) / 1000);
      }
      return Math.max(0, Number(this.video?.currentTime || 0));
    },
    getDurationSeconds() {
      let durationSeconds = 0;
      if (this.isUsingAvPlay()) {
        this.refreshAvPlayTimeline();
        durationSeconds = Number(this.avplayDurationMs || 0) / 1000;
      } else {
        durationSeconds = Number(this.video?.duration || 0);
      }
      if (Number.isFinite(durationSeconds) && durationSeconds > Number(this.lastKnownDurationSeconds || 0)) {
        this.lastKnownDurationSeconds = durationSeconds;
      }
      return Math.max(0, Number(this.lastKnownDurationSeconds || 0));
    },
    getBufferedTimeSeconds() {
      // AVPlay reports buffering-operation progress, not a buffered media
      // timestamp. Returning no value prevents the UI from presenting that
      // percentage as playable time.
      if (this.isUsingAvPlay()) {
        return null;
      }

      try {
        const video = this.video;
        const durationSeconds = Number(video?.duration || 0);
        const currentSeconds = Number(video?.currentTime || 0);
        const ranges = video?.buffered;
        if (
          !ranges ||
          !Number.isFinite(durationSeconds) ||
          durationSeconds <= 0 ||
          !Number.isFinite(currentSeconds) ||
          currentSeconds < 0
        ) {
          return null;
        }

        const rangeCount = Number(ranges.length || 0);
        if (!Number.isFinite(rangeCount) || rangeCount <= 0) {
          return null;
        }
        for (let index = 0; index < rangeCount; index += 1) {
          const startSeconds = Number(ranges.start(index));
          const endSeconds = Number(ranges.end(index));
          if (
            Number.isFinite(startSeconds) &&
            Number.isFinite(endSeconds) &&
            startSeconds >= 0 &&
            endSeconds >= startSeconds &&
            startSeconds <= currentSeconds &&
            endSeconds >= currentSeconds
          ) {
            return Math.max(0, Math.min(endSeconds, durationSeconds));
          }
        }
      } catch (_) {
        // TimeRanges can change while it is being read on older TV engines.
      }

      return null;
    }
  };
}
