import { inspectPlaylist, guardPlaylistTransfer } from "./playlistResponse.js";
import { createStreamRedirectReporter } from "./streamRedirect.js";
import { applyAdaptiveRequestHeaders } from "./adaptiveRequestHeaders.js";
import { createClearKeyPlaylistLoader } from "./clearKeyEme.js";
import { createExpiringHlsLoader } from "./expiringHls.js";
import { createDelayedAudioStreamController } from "./hlsAudioDelay.js";
import { createMpegAudioBufferController } from "./hlsMpegAudioTiming.js";
import { createLiveStartPlaylistLoader } from "./liveHlsStart.js";
import { nudgeStuckLiveBuffer } from "./hlsStuckBuffer.js";
import { stripAudioAdaptationSets } from "./dashVideoOnlyManifest.js";
import * as internals from "./playerController.js";

const HLS_MAX_NETWORK_RECOVERY_ATTEMPTS = 2;
const HLS_NETWORK_RECOVERY_DELAY_MS = 1500;
// Samsung reports an audio track it cannot decode as a SourceBuffer error (for
// example MP3 in HLS) and hls.js keeps resetting the pipeline without a fatal
// event, so the engine ladder below never runs (#1614). The reset sequence
// differs between hls.js releases, so count every media error until playback
// presents its first frame instead of matching one specific detail.
const HLS_MAX_STARTUP_MEDIA_FAILURES = 3;
// Chromium 76 (Tizen 6) refuses every stereo MP2 frame of 224 kb/s or more
// (mpeg1_audio_stream_parser.cc, kIsAllowed), so another attempt cannot work.
const HLS_REFUSED_MP2_MESSAGE = "Invalid MP3 (bitrate_index, channel_mode)";
const HLS_MAX_FRAGMENTS_WITHOUT_VIDEO = 2;
// Android's player gives each socket read 15s (PlayerPlaybackNetworking.kt:64-65).
// hls.js aborts a fragment after 10s without its first byte and starts over,
// which on a slow proxy throws away requests that were about to arrive.
const HLS_FIRST_BYTE_TIMEOUT_MS = 15000;
// The extractor that resolves a provider URL can take 20s on its own, which is
// exactly the hls.js default total time for the manifest request.
const HLS_MANIFEST_MAX_LOAD_MS = 60000;

export function createPlayerControllerMethods13() {
  const {
    Platform,
    hlsJsEngine,
    dashJsEngine,
    isTerminalHlsHttpStatus,
    WEBOS_LIVE_INITIAL_MANIFEST_SIZE,
    HLS_MAX_BUFFER_SECONDS,
    HLS_BACK_BUFFER_SECONDS,
    TRANSIENT_HLS_BUFFER_ERROR_DETAILS
  } = internals;

  return {
    async resolveRemoteMediaSourceType(url, sourceType = null, requestHeaders = {}, itemType = null) {
      const normalizedSourceType =
        this.resolveRuntimeSourceType(sourceType) || this.resolveRuntimeSourceType(this.guessMediaMimeType(url)) || null;
      if (
        this.isLikelyHlsMimeType(normalizedSourceType) &&
        /^https?:\/\//i.test(url) &&
        !this.isLivePlaybackItemType(itemType || this.currentItemType) &&
        !this.currentClearKeys
      ) {
        const videoType = await inspectPlaylist(url, this.headersForHls(requestHeaders), true);
        return videoType || normalizedSourceType;
      }
      if (
        !Platform.isWebOS() ||
        !this.isLivePlaybackItemType(itemType || this.currentItemType) ||
        !this.isRemoteDirectHttpSource(url) ||
        !this.isLikelyHlsMimeType(normalizedSourceType)
      ) {
        return normalizedSourceType;
      }

      const responseSourceType = await this.probeRemoteMediaSourceType(url, requestHeaders);
      return responseSourceType || normalizedSourceType;
    },
    buildHlsConfig(requestHeaders = {}) {
      const forwardedHeaders = this.headersForHls ? this.headersForHls(requestHeaders) : this.normalizePlaybackHeaders(requestHeaders);
      const isWebOs = Platform.isWebOS();
      const isLivePlayback = this.isLivePlaybackItemType();
      const Hls = hlsJsEngine.getConstructor();
      const clearKeyLoader = this.currentClearKeys && Hls ? createClearKeyPlaylistLoader(Hls) : null;
      const expiringLoader =
        this.expiringHlsSession && Hls
          ? createExpiringHlsLoader(clearKeyLoader || Hls.DefaultConfig.loader, this.expiringHlsSession)
          : null;
      const delayedAudioController = this.currentStreamAudioDelay
        ? createDelayedAudioStreamController(Hls, this.currentStreamAudioDelay)
        : null;
      const mpegAudioController = createMpegAudioBufferController(Hls);
      return {
        autoStartLoad: false,
        enableWorker: !isWebOs,
        lowLatencyMode: false,
        initialLiveManifestSize: isWebOs && isLivePlayback ? WEBOS_LIVE_INITIAL_MANIFEST_SIZE : 1,
        backBufferLength: HLS_BACK_BUFFER_SECONDS,
        maxBufferLength: HLS_MAX_BUFFER_SECONDS,
        maxMaxBufferLength: HLS_MAX_BUFFER_SECONDS,
        maxBufferHole: 0.5,
        // At a small hole between two live segments the default 0.1 s lands before the
        // new video, and Tizen then goes back to the last keyframe: the viewer sees
        // the last seconds again (#2702).
        ...(isLivePlayback ? { nudgeOffset: 0.3 } : {}),
        startFragPrefetch: false,
        // Some live proxies sign the segment path again on every playlist refresh.
        // hls.js treats the changed path as a sequence mismatch and fails the
        // channel; Android matches segments by media sequence only (#2340).
        ignorePlaylistParsingErrors: true,
        // Android PlayerLoadErrorHandlingPolicy (DefaultLoadErrorHandlingPolicy(6)) keeps
        // retrying playlist 5xx for ~15s while buffered media plays. hls.js shares one
        // playlist error counter across video and audio playlists, hence 12 retries.
        playlistLoadPolicy: {
          default: {
            maxTimeToFirstByteMs: HLS_FIRST_BYTE_TIMEOUT_MS,
            maxLoadTimeMs: 20000,
            timeoutRetry: { maxNumRetry: 2, retryDelayMs: 0, maxRetryDelayMs: 0 },
            errorRetry: { maxNumRetry: 12, retryDelayMs: 1000, maxRetryDelayMs: 5000 }
          }
        },
        manifestLoadPolicy: {
          default: {
            maxTimeToFirstByteMs: HLS_MANIFEST_MAX_LOAD_MS,
            maxLoadTimeMs: HLS_MANIFEST_MAX_LOAD_MS,
            timeoutRetry: { maxNumRetry: 2, retryDelayMs: 0, maxRetryDelayMs: 0 },
            errorRetry: { maxNumRetry: 1, retryDelayMs: 1000, maxRetryDelayMs: 8000 }
          }
        },
        fragLoadPolicy: {
          default: {
            maxTimeToFirstByteMs: HLS_FIRST_BYTE_TIMEOUT_MS,
            maxLoadTimeMs: 120000,
            timeoutRetry: { maxNumRetry: 4, retryDelayMs: 0, maxRetryDelayMs: 0 },
            errorRetry: { maxNumRetry: 6, retryDelayMs: 1000, maxRetryDelayMs: 8000 }
          }
        },
        keyLoadPolicy: {
          default: {
            maxTimeToFirstByteMs: HLS_FIRST_BYTE_TIMEOUT_MS,
            maxLoadTimeMs: 20000,
            timeoutRetry: { maxNumRetry: 1, retryDelayMs: 1000, maxRetryDelayMs: 20000, backoff: "linear" },
            errorRetry: { maxNumRetry: 8, retryDelayMs: 1000, maxRetryDelayMs: 20000, backoff: "linear" }
          }
        },
        xhrSetup: (xhr, url) => {
          // An inline playlist has no server to send headers to.
          if (/^data:/i.test(url)) return;
          if (xhr.addEventListener) guardPlaylistTransfer(xhr);
          Object.entries(forwardedHeaders).forEach(([headerName, headerValue]) => {
            try {
              xhr.setRequestHeader(headerName, headerValue);
            } catch (_) {
              // Ignore forbidden/unsupported browser headers.
            }
          });
        },
        fetchSetup: (context, initParams = {}) => {
          const headers = new Headers(initParams.headers || {});
          Object.entries(forwardedHeaders).forEach(([headerName, headerValue]) => {
            try {
              headers.set(headerName, headerValue);
            } catch (_) {
              // Ignore forbidden/unsupported browser headers.
            }
          });
          return new Request(context.url, {
            ...initParams,
            headers
          });
        },
        // The ClearKey pairs are already in the CDM: skip the key tag hls.js
        // would otherwise download (see createClearKeyPlaylistLoader).
        ...(expiringLoader || clearKeyLoader ? { loader: expiringLoader || clearKeyLoader } : {}),
        ...(isLivePlayback && Hls?.DefaultConfig?.loader
          ? { pLoader: createLiveStartPlaylistLoader(expiringLoader || clearKeyLoader || Hls.DefaultConfig.loader) }
          : {}),
        ...(mpegAudioController ? { bufferController: mpegAudioController } : {}),
        ...(delayedAudioController ? { audioStreamController: delayedAudioController } : {})
      };
    },
    playWithHlsJs(url, requestHeaders = {}, playToken = null) {
      if (!this.video || !this.canUseHlsJs()) {
        return false;
      }
      if (!this.isPlaybackRequestActive(playToken, url)) {
        return false;
      }

      const Hls = hlsJsEngine.getConstructor();
      if (!Hls) {
        return false;
      }
      this.teardownHlsInstance();
      this.teardownDashInstance();
      const hls = hlsJsEngine.create(this.buildHlsConfig(requestHeaders));
      if (!hls) {
        return false;
      }
      this.hlsInstance = hls;
      this.playbackEngine = "hls.js";
      let networkRecoveryAttempts = 0;
      let mediaRecoveryAttempts = 0;
      let startupMediaFailures = 0;
      let expectsVideo = false;
      let videoBuffered = false;
      let fragmentsWithoutVideo = 0;

      const emitFatalHlsNetworkError = (data = {}, responseCode = 0) => {
        this.lastPlaybackErrorCode = 2;
        this.teardownHlsInstance();
        this.emitVideoEvent("error", {
          playbackEngine: "hls.js",
          mediaErrorCode: 2,
          hlsErrorType: String(data.type || ""),
          hlsErrorDetails: String(data.details || ""),
          hlsResponseCode: Number(responseCode) || null
        });
      };

      const emitFatalHlsMediaError = (data = {}) => {
        this.lastPlaybackErrorCode = 3;
        this.teardownHlsInstance();
        this.emitVideoEvent("error", {
          playbackEngine: "hls.js",
          mediaErrorCode: 3,
          hlsErrorType: String(data.type || ""),
          hlsErrorDetails: String(data.details || "")
        });
      };

      // Android fails a start that never reaches the first frame; do the same
      // instead of waiting for a pipeline that keeps erroring.
      const hasPresentedPlayback = () => {
        const video = this.video;
        if (!video) {
          return false;
        }
        return Number(video.currentTime || 0) > 0 || Number(video.readyState || 0) >= 3;
      };

      hls.on(Hls.Events.ERROR, (_, data = {}) => {
        if (!this.isPlaybackRequestActive(playToken, url)) {
          return;
        }
        this.captureHlsErrorDiagnostic(data);
        const responseCode = Number(data?.response?.code || data?.networkDetails?.status || 0);
        if (
          String(this.video?.error?.message || "").includes(HLS_REFUSED_MP2_MESSAGE) &&
          (this.isLivePlaybackItemType?.() === true || !hasPresentedPlayback())
        ) {
          emitFatalHlsMediaError(data);
          return;
        }
        if (!data?.fatal) {
          // hls.js keeps retrying a 416 fragment for about a minute before
          // declaring it fatal, which is past the startup watchdog. The player
          // already recovers a 416 by replaying the source from the start (and,
          // on CNCVerse's legacy route, through the current bridge path), so
          // surface it at the first response instead of waiting for the retry
          // ladder to expire.
          if (responseCode === 416 && data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            emitFatalHlsNetworkError(data, responseCode);
            return;
          }
          // A pipeline that keeps failing before playback presents its first
          // frame cannot decode the stream on this TV. hls.js retries it without
          // ever going fatal, which leaves the player frozen on the loading
          // screen; surface it so the engine ladder (AVPlay on Tizen) runs.
          if (
            data.type === Hls.ErrorTypes.MEDIA_ERROR &&
            !TRANSIENT_HLS_BUFFER_ERROR_DETAILS.has(String(data.details || "")) &&
            !hasPresentedPlayback()
          ) {
            startupMediaFailures += 1;
            if (startupMediaFailures >= HLS_MAX_STARTUP_MEDIA_FAILURES) {
              emitFatalHlsMediaError(data);
              return;
            }
          }
          return;
        }
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          // Keep terminal playlist HTTP statuses aligned with Android TV; a 404
          // points to a missing bridge-generated playlist, not a recoverable load.
          if (responseCode === 416 || isTerminalHlsHttpStatus(responseCode)) {
            emitFatalHlsNetworkError(data, responseCode);
            return;
          }
          // Android attemptAutoRetry: two retries 1.5s apart before surfacing the error.
          if (networkRecoveryAttempts >= HLS_MAX_NETWORK_RECOVERY_ATTEMPTS) {
            emitFatalHlsNetworkError(data, responseCode);
            return;
          }
          networkRecoveryAttempts += 1;
          setTimeout(() => {
            if (this.hlsInstance !== hls || !this.isPlaybackRequestActive(playToken, url)) return;
            try {
              hls.stopLoad();
              hls.startLoad();
            } catch (_) {
              emitFatalHlsNetworkError(data, responseCode);
            }
          }, HLS_NETWORK_RECOVERY_DELAY_MS);
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          if (mediaRecoveryAttempts >= 1) {
            emitFatalHlsMediaError(data);
            return;
          }
          try {
            mediaRecoveryAttempts += 1;
            hls.recoverMediaError();
            return;
          } catch (_) {
            // Fall through and destroy on unrecoverable media errors.
          }
        }
        this.lastPlaybackErrorCode = 4;
        this.teardownHlsInstance();
        this.emitVideoEvent("error", {
          playbackEngine: "hls.js",
          mediaErrorCode: 4,
          hlsErrorType: String(data.type || ""),
          hlsErrorDetails: String(data.details || "")
        });
      });

      if (this.isLivePlaybackItemType?.() === true) nudgeStuckLiveBuffer(hls, Hls, this.video);

      // Android resets its retry budget once playback progresses again.
      hls.on(Hls.Events.FRAG_BUFFERED, (_, data = {}) => {
        networkRecoveryAttempts = 0;
        startupMediaFailures = 0;
        // Some TVs accept the video of a stream without an error and buffer none
        // of it. Waiting for the startup watchdog only delays the next engine.
        if (data.frag?.type !== "main" || !expectsVideo || videoBuffered) return;
        fragmentsWithoutVideo += 1;
        if (fragmentsWithoutVideo >= HLS_MAX_FRAGMENTS_WITHOUT_VIDEO && this.isPlaybackRequestActive(playToken, url)) {
          console.warn("HLS video is not being buffered; leaving hls.js", { fragments: fragmentsWithoutVideo });
          emitFatalHlsMediaError({ type: Hls.ErrorTypes.MEDIA_ERROR, details: "videoNotBuffered" });
        }
      });
      hls.on(Hls.Events.BUFFER_CODECS, (_, data = {}) => {
        expectsVideo = expectsVideo || Boolean(data.video);
      });
      hls.on(Hls.Events.BUFFER_APPENDED, (_, data = {}) => {
        videoBuffered = videoBuffered || Number(data.timeRanges?.video?.length || 0) > 0;
      });

      hls.on(Hls.Events.MEDIA_ATTACHED, () => {
        if (!this.isPlaybackRequestActive(playToken, url)) {
          return;
        }
        try {
          hls.loadSource(url);
        } catch (error) {
          console.warn("HLS source attach failed", error);
          this.lastPlaybackErrorCode = 4;
          this.emitVideoEvent("error", {
            playbackEngine: "hls.js",
            mediaErrorCode: 4,
            hlsErrorType: "attach",
            hlsErrorDetails: String(error?.message || error || "")
          });
        }
      });

      const reportRedirect = createStreamRedirectReporter(this, url, playToken);
      hls.on(Hls.Events.MANIFEST_LOADED, (_, data = {}) => {
        reportRedirect(data.networkDetails?.responseURL || data.networkDetails?.url);
      });

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (!this.isPlaybackRequestActive(playToken, url)) {
          return;
        }
        // Android's HlsMediaSource delegates the initial rendition to adaptive
        // track selection. Keep the same contract here instead of forcing the
        // highest level before hls.js has a bandwidth sample; that first request
        // can drain the short webOS buffer and make the media element stall.
        try {
          hls.startLevel = -1;
        } catch (_) {
          // Ignore unsupported hls.js builds.
        }
        if (this.clearKeyAudioDisabled) {
          try {
            hls.audioTrack = -1;
          } catch (_) {
            // Ignore hls.js builds without audio-track selection.
          }
        }
        try {
          hls.startLoad();
        } catch (_) {
          // hls.js may already be loading on older builds.
        }
        this.applyStartupAudioGateToVideo();
        const playPromise = this.video.play();
        this.handleNativePlayStartedUnderStartupGate(playPromise);
        if (playPromise && typeof playPromise.catch === "function") {
          playPromise.catch((error) => {
            if (this.isExpectedPlayInterruption(error)) {
              return;
            }
            console.warn("HLS playback start rejected", error);
          });
        }
      });

      [
        Hls.Events.AUDIO_TRACKS_UPDATED,
        Hls.Events.AUDIO_TRACK_SWITCHED,
        Hls.Events.AUDIO_TRACK_LOADED,
        Hls.Events.SUBTITLE_TRACKS_UPDATED,
        Hls.Events.SUBTITLE_TRACK_SWITCH,
        Hls.Events.SUBTITLE_TRACK_LOADED
      ]
        .filter(Boolean)
        .forEach((eventName) => {
          hls.on(eventName, () => {
            if (!this.isPlaybackRequestActive(playToken, url)) {
              return;
            }
            this.emitVideoEvent("hlstrackschanged", { playbackEngine: "hls.js" });
          });
        });

      this.video.removeAttribute("src");
      hls.attachMedia(this.video);
      return true;
    },
    playWithDashJs(url, playToken = null, requestHeaders = this.currentPlaybackHeaders || {}) {
      if (!this.video || !this.canUseDashJs()) {
        return false;
      }
      if (!this.isPlaybackRequestActive(playToken, url)) {
        return false;
      }

      this.teardownDashInstance();
      this.teardownHlsInstance();

      let player = null;
      try {
        player = dashJsEngine.createPlayer();
        if (!player) {
          return false;
        }
        const isWebOs = Platform.isWebOS();
        player.updateSettings?.({
          streaming: {
            buffer: {
              fastSwitchEnabled: !isWebOs,
              bufferToKeep: isWebOs ? 8 : 20,
              bufferPruningInterval: isWebOs ? 10 : 20,
              bufferTimeDefault: isWebOs ? 8 : 12
            },
            scheduling: {
              scheduleWhilePaused: false
            },
            ...(this.currentClearKeys
              ? {
                  // Our ClearKey CDM decrypts the samples; dash.js must not react
                  // to the media's `encrypted` event with a key system of its own.
                  protection: { ignoreEmeEncryptedEvent: true }
                }
              : {}),
            liveCatchup: {
              enabled: false
            }
          }
        });
        const forwardedHeaders = this.headersForHls ? this.headersForHls(requestHeaders) : this.normalizePlaybackHeaders(requestHeaders);
        if (Object.keys(forwardedHeaders).length || String(url).includes("/proxy/")) {
          player.addRequestInterceptor((request) => applyAdaptiveRequestHeaders(request, forwardedHeaders, url));
        }
        const reportRedirect = createStreamRedirectReporter(this, url, playToken);
        if (this.currentClearKeys) {
          // The MPD advertises Widevine/PlayReady for the same CENC samples. Our
          // ClearKey CDM decrypts them; without this dash.js would create a
          // session for that key system and request its license (on LG an
          // invalid endpoint that times out). Treat the stream as plain MSE.
          player.addResponseInterceptor((response) => {
            if (typeof response?.data === "string" && response.data.includes("<MPD")) {
              response.data = response.data.replace(/<ContentProtection\b[^>]*\/>|<ContentProtection\b[\s\S]*?<\/ContentProtection>/g, "");
              if (this.clearKeyAudioDisabled) {
                response.data = stripAudioAdaptationSets(response.data);
              }
            }
            return Promise.resolve(response);
          });
        }
        player.addResponseInterceptor((response) => {
          if (response.request?.url === url && response.status >= 200 && response.status < 300) {
            reportRedirect(response.url);
          }
          return Promise.resolve(response);
        });
        player.initialize(this.video, url, true);
        const dashEvents = dashJsEngine.getEvents();
        const emitTracksChanged = () => {
          if (!this.isPlaybackRequestActive(playToken, url)) {
            return;
          }
          this.emitVideoEvent("dashtrackschanged", { playbackEngine: "dash.js" });
        };
        const emitDashError = (event = {}) => {
          if (!this.isPlaybackRequestActive(playToken, url)) {
            return;
          }
          const errorText = String(event?.error?.message || event?.event?.message || event?.message || "").toLowerCase();
          let mediaErrorCode = 4;
          if (errorText.includes("network") || errorText.includes("download") || errorText.includes("manifest")) {
            mediaErrorCode = 2;
          } else if (errorText.includes("decode") || errorText.includes("mediasource") || errorText.includes("append")) {
            mediaErrorCode = 3;
          }
          this.lastPlaybackErrorCode = mediaErrorCode;
          this.emitVideoEvent("error", {
            playbackEngine: "dash.js",
            mediaErrorCode,
            dashError: String(event?.error?.message || event?.message || "")
          });
        };
        try {
          player.on?.(dashEvents.STREAM_INITIALIZED, emitTracksChanged);
          player.on?.(dashEvents.TRACK_CHANGE_RENDERED, emitTracksChanged);
          player.on?.(dashEvents.TEXT_TRACKS_ADDED, emitTracksChanged);
          player.on?.(dashEvents.PERIOD_SWITCH_COMPLETED, emitTracksChanged);
          if (dashEvents.ERROR) {
            player.on?.(dashEvents.ERROR, emitDashError);
          }
          if (dashEvents.PLAYBACK_ERROR) {
            player.on?.(dashEvents.PLAYBACK_ERROR, emitDashError);
          }
        } catch (_) {
          // Ignore dash event binding issues.
        }
        this.dashInstance = player;
        this.playbackEngine = "dash.js";
        return true;
      } catch (error) {
        console.warn("DASH source attach failed", error);
        try {
          player?.reset?.();
          player?.destroy?.();
        } catch (_) {
          // Ignore reset failures on partial init.
        }
        this.dashInstance = null;
        this.lastPlaybackErrorCode = 4;
        this.emitVideoEvent("error", {
          playbackEngine: "dash.js",
          mediaErrorCode: 4,
          dashError: String(error?.message || error || "")
        });
        return false;
      }
    },
    getDashAudioTracks() {
      const tracks = this.dashInstance?.getTracksFor?.("audio");
      if (!Array.isArray(tracks)) {
        return [];
      }
      return tracks.filter(Boolean).map((track, index) => ({
        id: String(track?.id ?? `dash-audio-${index}`),
        index,
        label: String(track?.labels?.[0]?.text || track?.lang || `Track ${index + 1}`),
        language: String(track?.lang || ""),
        raw: track
      }));
    }
  };
}
