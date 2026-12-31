import * as internals from "./playerController.js";
import { WATCH_PROGRESS_COMPLETED_THRESHOLD } from "../../domain/model/watchProgress.js";
import { getAvPlayCallTrace } from "./engines/avplayCallTrace.js";

// Upper bound for the paint wait below, for a page that gets no frames.
const SEEK_PAINT_FALLBACK_MS = 250;

// The second frame callback runs once the first frame has been drawn.
function afterNextPaint(run) {
  if (typeof requestAnimationFrame !== "function") return run();
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(fallback);
    run();
  };
  const fallback = setTimeout(finish, SEEK_PAINT_FALLBACK_MS);
  requestAnimationFrame(() => requestAnimationFrame(finish));
  return true;
}

export function createPlayerControllerMethods10() {
  const { AVPLAY_SEEK_TIMEOUT_MS, logTizenAvPlayDebug, Platform } = internals;

  return {
    seekAvPlayTo(targetMs, { emitEvents = true } = {}) {
      if (this.prepareTizenDtsAudioSeek?.(targetMs)) {
        return true;
      }
      if (!this.isUsingAvPlay() || this.avplaySeekInFlight) {
        return false;
      }

      const avplay = this.getAvPlay();
      if (!avplay) {
        return false;
      }

      const normalizedTargetMs = Math.max(0, Math.floor(Number(targetMs) || 0));
      let nativeState = "";
      try {
        nativeState = String(avplay.getState?.() || "").toUpperCase();
      } catch (_) {
        nativeState = "";
      }
      if (nativeState === "NONE" || nativeState === "IDLE") {
        // prepareAsync() keeps AVPlay in IDLE, and Samsung forbids any other
        // AVPlay call until its callback fires. A seekTo() issued here (for
        // example the resume-position restore) "succeeds" without moving and
        // leaves the native player rejecting every later seek with
        // PLAYER_ERROR_INVALID_STATE. Defer it until the player is READY.
        this.avplayDeferredSeekMs = normalizedTargetMs;
        logTizenAvPlayDebug("Tizen AVPlay seek deferred until prepared", {
          targetMs: normalizedTargetMs,
          state: nativeState
        });
        return true;
      }
      const seekToken = Number(this.avplaySeekRequestToken || 0) + 1;
      const shouldRestartTick = Boolean(this.avplayTickTimer || this.isPlaying);
      const seekStartedAt = Date.now();
      let settled = false;
      let previousCurrentMs = Number(this.avplayCurrentTimeMs || 0);
      try {
        previousCurrentMs = Number(avplay.getCurrentTime?.() ?? previousCurrentMs);
      } catch (_) {
        // Keep the cached position when the native getter is unavailable.
      }
      logTizenAvPlayDebug("Tizen AVPlay seek requested", {
        targetMs: normalizedTargetMs,
        fromMs: Number.isFinite(previousCurrentMs) ? previousCurrentMs : null,
        state: this.getAvPlayState(),
        api: typeof avplay.seekTo === "function" ? "seekTo" : "jump"
      });
      this.selectFirstAvPlayTextTrackBeforeSeek();
      this.avplaySeekRequestToken = seekToken;
      this.avplaySeekInFlight = true;
      this.stopAvPlayTickTimer();

      if (emitEvents) {
        this.avplayReady = false;
        this.emitVideoEvent("waiting", { playbackEngine: this.playbackEngine });
        this.emitVideoEvent("seeking", { playbackEngine: this.playbackEngine });
      }
      this.avplayCurrentTimeMs = normalizedTargetMs;
      this.avplayTimelinePolledAt = 0;
      if (emitEvents) {
        this.emitVideoEvent("timeupdate", { playbackEngine: this.playbackEngine });
      }

      const settle = (success, errorValue = null) => {
        if (settled) {
          return;
        }
        settled = true;
        if (seekToken !== Number(this.avplaySeekRequestToken || 0) || !this.isUsingAvPlay()) {
          return;
        }
        this.clearAvPlaySeekTimeout();

        this.avplaySeekInFlight = false;
        // A prepared Tizen DTS/TrueHD seek window can now release its pinned
        // units so the conversion worker has the cache budget to continue.
        this.releaseTizenDtsAudioSeek?.();
        const pauseAfterSeek = Boolean(this.avplayPauseAfterSeek);
        this.avplayPauseAfterSeek = false;
        // Apply the display rect that was held back while seekTo() was
        // pending (for example the post-play mini window).
        if (this.avplayDisplayRectDeferred) {
          this.avplayDisplayRectDeferred = false;
          this.reapplyTizenAvPlayDisplayRect();
        }
        // Record every completed native seek, including failed ones. Failed
        // seeks do not emit "seeked", so the player UI uses this marker to stop
        // waiting for a seek that Samsung has already finished.
        this.avplaySeekSettledAt = Date.now();
        this.avplayLastSeekOutcome = {
          success: Boolean(success),
          targetMs: normalizedTargetMs,
          elapsedMs: Math.max(0, this.avplaySeekSettledAt - seekStartedAt)
        };
        this.refreshAvPlayTimeline();
        logTizenAvPlayDebug("Tizen AVPlay seek settled", {
          success: Boolean(success),
          targetMs: normalizedTargetMs,
          currentMs: Number(this.avplayCurrentTimeMs || 0),
          elapsedMs: this.avplayLastSeekOutcome.elapsedMs,
          state: this.getAvPlayState()
        });
        // After a rejected position, the next seek that follows an audio track
        // switch freezes the app, and a video that was already playing stays
        // still (#2593). Let the screen reopen the file instead.
        if (
          !success &&
          (emitEvents || !this.avplayPlaybackStarted) &&
          /INVALID_?VALUES/i.test(`${errorValue?.name || ""} ${errorValue?.message || ""} ${errorValue || ""}`)
        ) {
          this.emitVideoEvent("avplayseekrejected", {
            targetMs: normalizedTargetMs,
            // Where the video was, when this was a seek during playback.
            returnMs: this.avplayPlaybackStarted ? previousCurrentMs : null
          });
          if (!this.isUsingAvPlay()) return;
        }
        this.avplayReady = true;
        this.reapplyAvPlayPlaybackRate();
        // Subtitles first: the audio calls sync the tracks and would adopt the
        // text track that was selected only for the seek.
        this.applyPendingAvPlaySubtitleTrackSelection();
        this.retryPendingAvPlayStartupAudioTrackSelection();
        this.applyPendingAvPlayAudioTrackSelection();
        this.applyAvPlayExternalSubtitleDelay();
        if (shouldRestartTick && !pauseAfterSeek) {
          this.startAvPlayTickTimer();
        }
        if (!success) {
          logTizenAvPlayDebug("Tizen AVPlay seek failed", {
            targetMs: normalizedTargetMs,
            error: errorValue?.message || String(errorValue || "")
          });
          if (!this.avplaySeekTraceDumped) {
            // One dump per playback: the native call sequence that led to the
            // first failed seek (later failures repeat the same picture).
            this.avplaySeekTraceDumped = true;
            logTizenAvPlayDebug("Tizen AVPlay seek trace before failure", {
              calls: getAvPlayCallTrace()
            });
          }
        }
        if (emitEvents) {
          if (success) {
            this.emitVideoEvent("seeked", { playbackEngine: this.playbackEngine });
          }
          this.emitVideoEvent("canplay", { playbackEngine: this.playbackEngine });
        }
        // play() was requested while this seek was in flight (startup resume):
        // start playback only now that Samsung has completed the seek.
        const pendingStart = this.avplayStartAfterSeek;
        if (pauseAfterSeek) {
          // The user paused while the seek was pending. Pause now that the
          // native player accepts calls again and drop any queued start.
          this.avplayStartAfterSeek = null;
          this.isPlaying = false;
          this.syncPlaybackKeepAwake();
          try {
            avplay.pause?.();
          } catch (_) {
            // Ignore pause failures right after a native seek.
          }
        } else if (pendingStart && !this.avplaySeekInFlight) {
          this.avplayStartAfterSeek = null;
          logTizenAvPlayDebug("Tizen AVPlay seek settled; starting delayed playback", {
            targetMs: normalizedTargetMs
          });
          this.startPreparedAvPlayPlayback(pendingStart);
        }
      };

      const isInvalidStateError = (errorValue) =>
        /INVALID_?STATE/i.test(
          `${errorValue?.name || ""} ${errorValue?.message || ""} ${typeof errorValue === "string" ? errorValue : ""}`
        );

      // Some Samsung firmware rejects seekTo() with PLAYER_ERROR_INVALID_STATE
      // while PLAYING. The relative jump APIs use a different native path, so
      // try them once before giving up on the seek.
      const tryJumpFallback = (originalError) => {
        if (settled || seekToken !== Number(this.avplaySeekRequestToken || 0) || !this.isUsingAvPlay()) {
          return false;
        }
        let currentMs = 0;
        try {
          currentMs = Number(avplay.getCurrentTime?.() || 0);
        } catch (_) {
          return false;
        }
        const deltaMs = normalizedTargetMs - currentMs;
        const method = deltaMs > 0 ? "jumpForward" : deltaMs < 0 ? "jumpBackward" : "";
        if (!method) {
          settle(true);
          return true;
        }
        if (typeof avplay[method] !== "function") {
          return false;
        }
        logTizenAvPlayDebug(`Tizen AVPlay seek retrying with ${method}`, {
          targetMs: normalizedTargetMs,
          fromMs: currentMs,
          deltaMs,
          seekToError: originalError?.message || String(originalError || "")
        });
        try {
          avplay[method](
            Math.abs(deltaMs),
            () => settle(true),
            (errorValue) => settle(false, errorValue)
          );
          armSeekTimeout();
        } catch (error) {
          settle(false, error);
        }
        return true;
      };

      const onSeekTimeout = () => {
        if (settled) {
          return;
        }
        settled = true;
        if (seekToken !== Number(this.avplaySeekRequestToken || 0) || !this.isUsingAvPlay()) {
          return;
        }
        this.clearAvPlaySeekTimeout();
        this.avplaySeekSettledAt = Date.now();
        this.avplayLastSeekOutcome = {
          success: false,
          targetMs: normalizedTargetMs,
          elapsedMs: Math.max(0, this.avplaySeekSettledAt - seekStartedAt),
          timedOut: true
        };

        const failedPlaybackEngine = this.playbackEngine;
        const timeoutError = "PLAYER_ERROR_SEEK_FAILED (timeout)";
        logTizenAvPlayDebug("Tizen AVPlay seek timed out; tearing down player", {
          targetMs: normalizedTargetMs,
          timeoutMs: AVPLAY_SEEK_TIMEOUT_MS
        });
        this.cancelProgressSyncAfterSeek();
        this.teardownAvPlay();
        this.playbackEngine = "none";
        this.isPlaying = false;
        this.syncPlaybackKeepAwake();
        this.lastPlaybackErrorCode = this.mapAvPlayErrorToMediaCode("timeout");
        this.emitVideoEvent("error", {
          playbackEngine: failedPlaybackEngine,
          mediaErrorCode: this.lastPlaybackErrorCode,
          avplayError: timeoutError,
          seekTimeout: true,
          targetMs: normalizedTargetMs
        });
      };
      // A native call can block the page for over a minute on Tizen 4 and queue
      // its callback behind due timers, so only count from when it returns (#2877).
      const armSeekTimeout = () => {
        if (settled || seekToken !== Number(this.avplaySeekRequestToken || 0) || !this.isUsingAvPlay()) return;
        this.clearAvPlaySeekTimeout();
        this.avplaySeekTimeoutTimer = setTimeout(onSeekTimeout, AVPLAY_SEEK_TIMEOUT_MS);
      };

      const startNativeSeek = () => {
        try {
          if (typeof avplay.seekTo === "function") {
            // Samsung documents seekTo as asynchronous: no other AVPlay API may
            // be called until one of these callbacks has completed the seek.
            avplay.seekTo(
              normalizedTargetMs,
              () => settle(true),
              (errorValue) => {
                if (isInvalidStateError(errorValue) && tryJumpFallback(errorValue)) {
                  return;
                }
                settle(false, errorValue);
              }
            );
            armSeekTimeout();
          } else {
            const currentMs = Number(avplay.getCurrentTime?.() || 0);
            if (normalizedTargetMs > currentMs && typeof avplay.jumpForward === "function") {
              avplay.jumpForward(normalizedTargetMs - currentMs);
              settle(true);
            } else if (normalizedTargetMs < currentMs && typeof avplay.jumpBackward === "function") {
              avplay.jumpBackward(currentMs - normalizedTargetMs);
              settle(true);
            } else if (normalizedTargetMs === currentMs) {
              settle(true);
            } else {
              settle(false, "seek_not_supported");
              return false;
            }
          }
          return true;
        } catch (error) {
          settle(false, error);
          return false;
        }
      };
      // seekTo() blocks the page until the target has data: 1 to 12 s on a
      // Tizen 4 TV. Let the seek spinner reach the screen first (#2462).
      if (emitEvents && this.avplayPlaybackStarted) {
        return afterNextPaint(() => {
          if (seekToken !== Number(this.avplaySeekRequestToken || 0) || !this.isUsingAvPlay()) return false;
          return startNativeSeek();
        });
      }
      return startNativeSeek();
    },
    seekToSeconds(targetSeconds, { exact = false, paused = this.video?.paused } = {}) {
      const seconds = Number(targetSeconds || 0);
      if (!Number.isFinite(seconds) || seconds < 0) {
        return false;
      }

      if (!this.isUsingAvPlay()) {
        if (!this.video) {
          return false;
        }
        if (exact && Platform.isWebOS() && this.playbackEngine === "native-file" && !this.webOsDtsAudioState) {
          // A previous party seek is still decoding to its exact target (2.5-8 s
          // on this pipeline). Restarting here cancels it and the party chases the
          // keyframe forever (measured: a new seek every ~5 s, never converging).
          if (typeof this.isWebOsExactSeekInFlight === "function" && this.isWebOsExactSeekInFlight()) {
            return false;
          }
          return this.seekWebOsExactly(seconds, { paused });
        }
        this.cancelWebOsExactSeek();
        this.video.currentTime = seconds;
        this.scheduleProgressSyncAfterSeek();
        return true;
      }

      const didSeek = this.seekAvPlayTo(Math.max(0, Math.floor(seconds * 1000)));
      if (didSeek) {
        this.scheduleProgressSyncAfterSeek();
      }
      return didSeek;
    },
    isPlaybackEnded() {
      if (this.isLivePlaybackItemType()) {
        return false;
      }
      if (this.isUsingAvPlay()) {
        return Boolean(this.avplayEnded);
      }
      return Boolean(this.video?.ended);
    },
    // AVPlay reports completion when the data runs out, even far before the
    // duration in the file header. Android only ends once the clock gets there.
    // A zero position is a reset native clock, not evidence of an early end.
    isAvPlayEndedEarly() {
      const positionMs = Number(this.avplayCurrentTimeMs || 0);
      return (
        this.isUsingAvPlay() &&
        this.isPlaybackEnded() &&
        positionMs > 0 &&
        positionMs < Number(this.avplayDurationMs || 0) * WATCH_PROGRESS_COMPLETED_THRESHOLD
      );
    },
    getPlaybackReadyState() {
      if (this.isUsingAvPlay()) {
        return this.avplayReady ? 4 : 1;
      }
      return Number(this.video?.readyState || 0);
    },
    getLastPlaybackErrorCode() {
      return Number(this.lastPlaybackErrorCode || 0);
    },
    sanitizePlaybackDiagnosticText(value, maxLength = 240) {
      const text = String(value ?? "")
        .replace(/https?:\/\/[^\s"'<>]+/gi, "[redacted-url]")
        .replace(/((?:clear_?key|clearkey|api_password|authorization|cookie|token)=)[^&\s]+/gi, "$1[redacted]")
        .replace(/((?:clear_?key|clearkey|api_password|authorization|cookie|token)\s*:\s*)(?:"[^"]*"|'[^']*'|[^,;\s}]+)/gi, "$1[redacted]")
        .trim();
      if (!text) {
        return "";
      }
      return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
    },
    normalizeAvPlayErrorDiagnostic(errorType = "", errorMessage = "") {
      const detail = {};
      const normalizedErrorType = this.sanitizePlaybackDiagnosticText(errorType, 120);
      if (normalizedErrorType) {
        detail.errorType = normalizedErrorType;
      }

      const parsed = this.parseAvPlayExtraInfo(errorMessage);
      const allowedFields = {
        error_code: "errorCode",
        codec: "codec",
        audio_codec: "audioCodec",
        video_codec: "videoCodec",
        demux: "demux",
        resolution: "resolution",
        fps: "fps",
        bitrate: "bitrate",
        width: "width",
        height: "height",
        channels: "channels",
        sample_rate: "sampleRate",
        downloadspeed: "downloadSpeed",
        download_speed: "downloadSpeed",
        detail_info: "detailInfo"
      };

      if (parsed && typeof parsed === "object") {
        Object.entries(parsed).forEach(([key, value]) => {
          const outputKey =
            allowedFields[
              String(key || "")
                .trim()
                .toLowerCase()
            ];
          if (!outputKey || value === null || typeof value === "object") {
            return;
          }
          const safeValue = this.sanitizePlaybackDiagnosticText(value, 180);
          if (safeValue) {
            detail[outputKey] = safeValue;
          }
        });
      } else {
        // AVPlay documents errorMsg as JSON. Older firmware may return plain
        // text, but do not retain it when it resembles a header or request
        // diagnostic; redaction alone cannot make arbitrary header content
        // safe to display.
        const plainMessage = String(errorMessage || "");
        const containsSensitiveDiagnostic =
          /["']?\s*(?:authorization|cookie|user-agent|request[_ ]header|response[_ ]header|http_request_header|http_response_header)\s*["']?\s*[:=]/i.test(
            plainMessage
          );
        if (!containsSensitiveDiagnostic) {
          const safeMessage = this.sanitizePlaybackDiagnosticText(plainMessage, 240);
          if (safeMessage) {
            detail.message = safeMessage;
          }
        }
      }

      return Object.keys(detail).length ? detail : null;
    },
    getLastAvPlayErrorDiagnostic() {
      return this.avplayLastErrorDiagnostic ? { ...this.avplayLastErrorDiagnostic } : null;
    },
    getAvPlayStreamingProperty(propertyType) {
      if (!this.isUsingAvPlay() || this.avplaySeekInFlight) {
        return "";
      }
      const state = this.getAvPlayState();
      if (!["READY", "PLAYING", "PAUSED"].includes(state)) {
        return "";
      }
      const avplay = this.getAvPlay();
      if (!avplay || typeof avplay.getStreamingProperty !== "function") {
        return "";
      }
      try {
        return this.sanitizePlaybackDiagnosticText(avplay.getStreamingProperty(propertyType), 180);
      } catch (_) {
        return "";
      }
    },
    getAvPlayTrackDiagnosticSummary() {
      return this.avplayAudioTracks.map((track) => ({
        index: Number(track?.avplayTrackIndex),
        language: this.sanitizePlaybackDiagnosticText(track?.language, 40) || null,
        codec: this.sanitizePlaybackDiagnosticText(track?.codec, 80) || null,
        channels: this.sanitizePlaybackDiagnosticText(track?.channels, 40) || null,
        sampleRate: Number(track?.sampleRate) || null
      }));
    },
    getAvPlayCurrentStreamDiagnosticSummary() {
      if (!this.isUsingAvPlay() || this.avplaySeekInFlight) {
        return [];
      }
      const state = this.getAvPlayState();
      if (!["READY", "PLAYING", "PAUSED"].includes(state)) {
        return [];
      }
      const avplay = this.getAvPlay();
      if (!avplay || typeof avplay.getCurrentStreamInfo !== "function") {
        return [];
      }

      let streams = [];
      try {
        const value = avplay.getCurrentStreamInfo();
        streams = Array.isArray(value) ? value : [];
      } catch (_) {
        return [];
      }

      return streams
        .map((track) => {
          const type = this.normalizeAvPlayTrackType(track?.type);
          if (!["AUDIO", "VIDEO"].includes(type)) {
            return null;
          }
          const extraInfo = this.parseAvPlayExtraInfo(track?.extra_info || track?.extraInfo || null) || {};
          const pick = (keys) => this.sanitizePlaybackDiagnosticText(this.pickAvPlayExtraValue(extraInfo, keys), 120) || null;
          const pickNumber = (keys) => {
            const rawValue = this.pickAvPlayExtraValue(extraInfo, keys);
            if (rawValue === null || rawValue === undefined || !String(rawValue).trim()) {
              return null;
            }
            const value = Number(rawValue);
            return Number.isFinite(value) && value >= 0 ? value : null;
          };
          const trackIndex = Number(track?.index);
          return {
            type,
            index: Number.isFinite(trackIndex) && trackIndex >= 0 ? trackIndex : null,
            codec: pick(["codec", "codec_name", "codec_id", "codec_tag_string", "fourCC", "fourcc", "audioCodec", "videoCodec"]),
            profile: pick(["profile", "codecProfile", "codec_profile"]),
            resolution: pick(["resolution", "video_resolution"]),
            width: pickNumber(["width", "video_width"]),
            height: pickNumber(["height", "video_height"]),
            bitrate: pick(["bitrate", "bit_rate", "video_bitrate", "audio_bitrate"]),
            fps: pick(["fps", "frame_rate", "framerate"]),
            channels: type === "AUDIO" ? pick(["channels", "channel", "channel_layout"]) : null,
            sampleRate: type === "AUDIO" ? pickNumber(["sampleRate", "audioSampleRate", "sample_rate"]) : null,
            hdr: type === "VIDEO" ? pick(["hdr", "hdr_format", "transfer", "color_transfer"]) : null
          };
        })
        .filter(Boolean);
    }
  };
}
