import * as internals from "./playerScreenContext.js";

// The issue reproduced successful windows up to 22.4 s late; include another retry interval.
const WEBOS_EMBEDDED_TEXT_SUBTITLE_HTML_RECOVERY_GRACE_SECONDS = 30;
// The service refuses these windows by size, so the same request never succeeds.
const TOO_LARGE_WINDOW_CODES = ["TEXT_WINDOW_TOO_LARGE", "TEXT_ASS_WINDOW_TOO_LARGE"];

export function shouldPreserveWebOsEmbeddedHtmlSubtitleRenderer({
  hasExistingWebOsRenderer,
  isRangeUnavailable,
  transientFailureCount,
  maxTransientFailures,
  usingHtml,
  windowStartSeconds,
  windowEndSeconds,
  subtitleTimeSeconds
}) {
  if (!hasExistingWebOsRenderer || isRangeUnavailable) {
    return false;
  }
  if (transientFailureCount < maxTransientFailures) {
    return true;
  }

  const windowStart = Number(windowStartSeconds);
  const windowEnd = Number(windowEndSeconds);
  const subtitleTime = Number(subtitleTimeSeconds);
  const hasReusableHtmlWindow =
    usingHtml &&
    Number.isFinite(windowStart) &&
    Number.isFinite(windowEnd) &&
    Number.isFinite(subtitleTime) &&
    windowEnd > windowStart &&
    subtitleTime >= windowStart &&
    subtitleTime < windowEnd + WEBOS_EMBEDDED_TEXT_SUBTITLE_HTML_RECOVERY_GRACE_SECONDS;

  return hasReusableHtmlWindow;
}

export function createPlayerScreenMethods44() {
  const {
    PlayerController,
    localMediaEmbeddedSubtitleRepository,
    Environment,
    WEBOS_EMBEDDED_TEXT_SUBTITLE_MAX_TRANSIENT_FAILURES,
    EMBEDDED_TEXT_SUBTITLE_WINDOW_SECONDS,
    EMBEDDED_TEXT_SUBTITLE_PREFETCH_SECONDS,
    EMBEDDED_TEXT_SUBTITLE_WINDOW_BUCKET_SECONDS,
    isTx3gSubtitleTrack,
    getEmbeddedSubtitleSupportState,
    isTizenTx3gEmbeddedSubtitleTrack,
    isTizenSubRipEmbeddedSubtitleTrack,
    isTizenAssEmbeddedSubtitleTrack,
    isTizenEmbeddedTextSubtitleFallbackTrack,
    isTizenEmbeddedTextExtractorTrack,
    isAssSubtitleCodec
  } = internals;

  return {
    async loadWebOsEmbeddedTextSubtitleWindow(timeSeconds) {
      const track = this.webOsEmbeddedTextSubtitleTrack;
      const sourceUrl = this.getTrackProbeUrl();
      const sourceTrackId = Number(track?.sourceTrackId);
      const sourceTrackOrdinal = Number(track?.sourceTrackOrdinal);
      const isTizenExtractorTrack = isTizenEmbeddedTextExtractorTrack(track);
      const hasValidTrackSelector = isTizenExtractorTrack
        ? Number.isFinite(sourceTrackOrdinal) && sourceTrackOrdinal >= 0
        : Number.isFinite(sourceTrackId) && sourceTrackId > 0;
      if (
        (!Environment.extractsEmbeddedSubtitles() &&
          !isTizenEmbeddedTextSubtitleFallbackTrack(track) &&
          !isTizenEmbeddedTextExtractorTrack(track)) ||
        !track ||
        !sourceUrl ||
        !hasValidTrackSelector ||
        this.webOsEmbeddedTextSubtitleFallbackUnavailable ||
        this.webOsEmbeddedTextSubtitleLoading
      ) {
        return false;
      }
      const requestToken = Number(this.webOsEmbeddedTextSubtitleLoadToken || 0) + 1;
      this.webOsEmbeddedTextSubtitleLoadToken = requestToken;
      this.webOsEmbeddedTextSubtitleLoading = true;
      // Keep fetch failures separate from parsing/renderer failures. The former
      // can leave the last successfully rendered window in place while retrying.
      let windowRequestCompleted = false;
      const subtitleTime = Math.max(0, Number(timeSeconds || 0));
      const startSeconds =
        Math.floor(subtitleTime / EMBEDDED_TEXT_SUBTITLE_WINDOW_BUCKET_SECONDS) * EMBEDDED_TEXT_SUBTITLE_WINDOW_BUCKET_SECONDS;
      try {
        const windowData = await localMediaEmbeddedSubtitleRepository.getWindow({
          url: sourceUrl,
          trackNumber: isTizenExtractorTrack ? undefined : sourceTrackId,
          trackOrdinal: isTizenExtractorTrack ? sourceTrackOrdinal : undefined,
          startSeconds,
          endSeconds: startSeconds + EMBEDDED_TEXT_SUBTITLE_WINDOW_SECONDS,
          includeAssBody:
            this.webOsEmbeddedTextSubtitleUsingAss || isAssSubtitleCodec(track?.codec) || isAssSubtitleCodec(track?.codec_name)
        });
        windowRequestCompleted = true;
        if (requestToken !== this.webOsEmbeddedTextSubtitleLoadToken || this.webOsEmbeddedTextSubtitleTrack !== track) {
          return false;
        }

        if (isTx3gSubtitleTrack(track) || isTizenAssEmbeddedSubtitleTrack(track) || PlayerController.tizenMkvSession) {
          this.embeddedTextSubtitleSupportNotice = "";
          if (Environment.isTizen()) {
            track.supported = true;
            track.unsupportedReason = null;
          }
        }

        this.webOsEmbeddedTextSubtitleWindowStart = Number(windowData.windowStartSeconds || startSeconds);
        this.webOsEmbeddedTextSubtitleWindowEnd = Number(
          windowData.windowEndSeconds || startSeconds + EMBEDDED_TEXT_SUBTITLE_WINDOW_SECONDS
        );
        const assBody = String(windowData.assBody || "");
        // Select the renderer from stable track metadata. The advanced-tag flag
        // is local to this extraction window and can otherwise switch from the
        // VTT fallback to ass.js while playback is already running, leaving the
        // newly-created renderer stuck on its initial cue.
        const shouldUseAss =
          Boolean(assBody) &&
          (isAssSubtitleCodec(windowData.codecId) || isAssSubtitleCodec(track?.codec) || isAssSubtitleCodec(track?.codec_name));
        if (shouldUseAss) {
          const assResult = await this.applyAssSubtitleBody({
            body: assBody,
            selectionToken: this.subtitleSelectionToken,
            isCurrent: () => requestToken === this.webOsEmbeddedTextSubtitleLoadToken && this.webOsEmbeddedTextSubtitleTrack === track
          });
          if (requestToken !== this.webOsEmbeddedTextSubtitleLoadToken || this.webOsEmbeddedTextSubtitleTrack !== track) {
            return false;
          }
          if (assResult.stale) return false;
          if (assResult.applied) {
            if (Environment.isTizen()) {
              // AVPlay has no ASS renderer and the extractor path leaves no
              // native TEXT track selected. Keep its output silent and let
              // ass.js present the cues.
              PlayerController.applyAvPlaySubtitleRenderMode?.("html");
              this.clearHtmlSubtitleOverlay();
              this.webOsEmbeddedTextSubtitleUsingAss = true;
              this.webOsEmbeddedTextSubtitleUsingHtml = false;
              this.webOsEmbeddedTextSubtitleWindowFailureCount = 0;
              return true;
            }
            if (typeof PlayerController.setWebOsEmbeddedSubtitleNativeVisibility !== "function") {
              this.destroyAssSubtitleRenderer();
              return false;
            }
            // Claim webOS app ownership before the native-hide round trip so a
            // queued native refresh cannot re-enable the renderer in parallel.
            const wasUsingHtml = this.webOsEmbeddedTextSubtitleUsingHtml;
            const canClaimWebOsAssOwnership = Environment.extractsEmbeddedSubtitles();
            if (canClaimWebOsAssOwnership) {
              this.webOsEmbeddedTextSubtitleUsingAss = true;
              this.webOsEmbeddedTextSubtitleUsingHtml = false;
            }
            const nativeRendererHidden = await Promise.resolve(
              PlayerController.setWebOsEmbeddedSubtitleNativeVisibility(false, this.selectedEmbeddedSubtitleTrackIndex)
            );
            if (
              !nativeRendererHidden ||
              requestToken !== this.webOsEmbeddedTextSubtitleLoadToken ||
              this.webOsEmbeddedTextSubtitleTrack !== track
            ) {
              if (canClaimWebOsAssOwnership) {
                this.webOsEmbeddedTextSubtitleUsingAss = false;
                this.webOsEmbeddedTextSubtitleUsingHtml = wasUsingHtml;
              }
              this.destroyAssSubtitleRenderer();
              return false;
            }
            this.clearHtmlSubtitleOverlay();
            this.webOsEmbeddedTextSubtitleUsingAss = true;
            this.webOsEmbeddedTextSubtitleUsingHtml = false;
            this.webOsEmbeddedTextSubtitleWindowFailureCount = 0;
            return true;
          }
          if (assResult.fallbackVtt) {
            windowData.body = assResult.fallbackVtt;
          }
        }

        if (this.webOsEmbeddedTextSubtitleUsingAss) {
          this.destroyAssSubtitleRenderer();
          this.webOsEmbeddedTextSubtitleUsingAss = false;
        }
        const isAssTrack =
          isAssSubtitleCodec(windowData.codecId) ||
          isAssSubtitleCodec(track?.codec) ||
          isAssSubtitleCodec(track?.codec_name) ||
          Boolean(windowData.assBody);
        const isTizenAssTrack = isTizenAssEmbeddedSubtitleTrack(track);
        const cues = this.parseSubtitleCues(windowData.body);
        const shouldUseHtml =
          isTizenEmbeddedTextSubtitleFallbackTrack(track) ||
          isTizenAssTrack ||
          (Environment.extractsEmbeddedSubtitles() && (!Environment.isWebOS() || this.subtitleRenderMode === "html")) ||
          this.webOsEmbeddedTextSubtitleUsingHtml ||
          Boolean(windowData.hasAssOverrideTags) ||
          (isAssTrack && cues.length > 0);
        if (!shouldUseHtml || (!cues.length && !this.webOsEmbeddedTextSubtitleUsingHtml)) {
          return false;
        }

        if (!this.webOsEmbeddedTextSubtitleUsingHtml) {
          // Tizen uses a synchronous AVPlay render-mode switch; keep its
          // existing ordering while claiming ownership early on webOS, where
          // the native hide is asynchronous.
          const canClaimWebOsHtmlOwnership = Environment.extractsEmbeddedSubtitles();
          if (canClaimWebOsHtmlOwnership) {
            this.webOsEmbeddedTextSubtitleUsingHtml = true;
          }
          // A filtered MKV has no native TEXT plane to silence.
          const nativeRendererHidden =
            isTizenAssTrack || PlayerController.tizenMkvSession
              ? (PlayerController.applyAvPlaySubtitleRenderMode?.("html"), true)
              : isTizenEmbeddedTextSubtitleFallbackTrack(track)
                ? Boolean(PlayerController.applyAvPlaySubtitleRenderMode?.("html"))
                : typeof PlayerController.setWebOsEmbeddedSubtitleNativeVisibility === "function"
                  ? await Promise.resolve(
                      PlayerController.setWebOsEmbeddedSubtitleNativeVisibility(false, this.selectedEmbeddedSubtitleTrackIndex)
                    )
                  : false;
          if (
            requestToken !== this.webOsEmbeddedTextSubtitleLoadToken ||
            this.webOsEmbeddedTextSubtitleTrack !== track ||
            !nativeRendererHidden
          ) {
            if (canClaimWebOsHtmlOwnership) {
              this.webOsEmbeddedTextSubtitleUsingHtml = false;
            }
            return false;
          }
          if (!canClaimWebOsHtmlOwnership) {
            this.webOsEmbeddedTextSubtitleUsingHtml = true;
          }
        }

        this.htmlSubtitleCues = cues;
        this.htmlSubtitleSelectedId = isTizenTx3gEmbeddedSubtitleTrack(track)
          ? `tizen-tx3g-${this.selectedEmbeddedSubtitleTrackIndex}`
          : isTizenSubRipEmbeddedSubtitleTrack(track) || isTizenAssEmbeddedSubtitleTrack(track)
            ? `tizen-embedded-text-${this.selectedEmbeddedSubtitleTrackIndex}`
            : `webos-embedded-text-${this.selectedEmbeddedSubtitleTrackIndex}`;
        this.renderHtmlSubtitleOverlayCue([]);
        this.renderHtmlSubtitleOverlayAtCurrentTime();
        this.scheduleHtmlSubtitleOverlayRender();
        this.webOsEmbeddedTextSubtitleWindowFailureCount = 0;
        return true;
      } catch (error) {
        if (requestToken === this.webOsEmbeddedTextSubtitleLoadToken && this.webOsEmbeddedTextSubtitleTrack === track) {
          this.webOsEmbeddedTextSubtitleLastErrorAt = Date.now();
          const isRangeUnavailable = error?.code === "RANGE_UNAVAILABLE";
          const isTizenAssFallback = isTizenAssEmbeddedSubtitleTrack(track);
          const isTizenFallbackTrack = Environment.isTizen() && (isTizenEmbeddedTextSubtitleFallbackTrack(track) || isTizenAssFallback);
          const isTizenSubRipFallback = isTizenFallbackTrack && isTizenSubRipEmbeddedSubtitleTrack(track);
          const hasExistingRenderer =
            !windowRequestCompleted && (this.webOsEmbeddedTextSubtitleUsingAss || this.webOsEmbeddedTextSubtitleUsingHtml);
          if (TOO_LARGE_WINDOW_CODES.includes(error?.code)) {
            // Skip only this part: the prefetch asks for the next bucket as
            // soon as it starts, and the current cues stay until they end.
            this.webOsEmbeddedTextSubtitleWindowStart = startSeconds;
            this.webOsEmbeddedTextSubtitleWindowEnd =
              startSeconds + EMBEDDED_TEXT_SUBTITLE_WINDOW_BUCKET_SECONDS + EMBEDDED_TEXT_SUBTITLE_PREFETCH_SECONDS;
            if (hasExistingRenderer || isTizenAssFallback) {
              this.webOsEmbeddedTextSubtitleWindowFailureCount = 0;
              console.warn("Embedded text subtitle window skipped", { startSeconds, code: error.code });
              return false;
            }
          }
          const hasExistingWebOsRenderer = Environment.extractsEmbeddedSubtitles() && hasExistingRenderer;
          const hasExistingTizenRenderer = isTizenFallbackTrack && hasExistingRenderer;
          const transientFailureCount = hasExistingWebOsRenderer ? Number(this.webOsEmbeddedTextSubtitleWindowFailureCount || 0) + 1 : 0;
          // A Tizen first window has no renderer to preserve, so count these
          // failures too; otherwise a missing local service would be retried
          // for the whole playback, spending the full start timeout each time.
          const tizenFailureCount = isTizenFallbackTrack ? Number(this.webOsEmbeddedTextSubtitleWindowFailureCount || 0) + 1 : 0;
          const playbackTime = Number(this.getPlaybackCurrentSeconds?.());
          const subtitleDelaySeconds = Number(this.subtitleDelayMs || 0) / 1000;
          const currentSubtitleTime = Math.max(
            0,
            (Number.isFinite(playbackTime) ? playbackTime : subtitleTime) -
              (Number.isFinite(subtitleDelaySeconds) ? subtitleDelaySeconds : 0)
          );
          const preserveExistingWebOsRenderer = shouldPreserveWebOsEmbeddedHtmlSubtitleRenderer({
            hasExistingWebOsRenderer,
            isRangeUnavailable,
            transientFailureCount,
            maxTransientFailures: WEBOS_EMBEDDED_TEXT_SUBTITLE_MAX_TRANSIENT_FAILURES,
            usingHtml: this.webOsEmbeddedTextSubtitleUsingHtml,
            windowStartSeconds: this.webOsEmbeddedTextSubtitleWindowStart,
            windowEndSeconds: this.webOsEmbeddedTextSubtitleWindowEnd,
            subtitleTimeSeconds: currentSubtitleTime
          });
          const preserveExistingTizenRenderer = shouldPreserveWebOsEmbeddedHtmlSubtitleRenderer({
            hasExistingWebOsRenderer: hasExistingTizenRenderer,
            isRangeUnavailable,
            transientFailureCount: tizenFailureCount,
            maxTransientFailures: WEBOS_EMBEDDED_TEXT_SUBTITLE_MAX_TRANSIENT_FAILURES,
            usingHtml: this.webOsEmbeddedTextSubtitleUsingHtml || this.webOsEmbeddedTextSubtitleUsingAss,
            windowStartSeconds: this.webOsEmbeddedTextSubtitleWindowStart,
            windowEndSeconds: this.webOsEmbeddedTextSubtitleWindowEnd,
            subtitleTimeSeconds: currentSubtitleTime
          });
          if (hasExistingWebOsRenderer) {
            this.webOsEmbeddedTextSubtitleWindowFailureCount = transientFailureCount;
          } else if (isTizenFallbackTrack) {
            this.webOsEmbeddedTextSubtitleWindowFailureCount = tizenFailureCount;
          }
          const hadActiveHtmlWindow = this.webOsEmbeddedTextSubtitleUsingHtml;
          const preferAvPlayHtmlCallbacks = isTizenSubRipFallback && !PlayerController.tizenMkvSession && !hadActiveHtmlWindow;
          const tizenFallbackExhausted =
            isTizenFallbackTrack &&
            !preserveExistingTizenRenderer &&
            (isRangeUnavailable || preferAvPlayHtmlCallbacks || tizenFailureCount >= WEBOS_EMBEDDED_TEXT_SUBTITLE_MAX_TRANSIENT_FAILURES);
          if (
            isRangeUnavailable ||
            preferAvPlayHtmlCallbacks ||
            tizenFallbackExhausted ||
            (transientFailureCount >= WEBOS_EMBEDDED_TEXT_SUBTITLE_MAX_TRANSIENT_FAILURES && !preserveExistingWebOsRenderer)
          ) {
            this.webOsEmbeddedTextSubtitleFallbackUnavailable = true;
          }
          if (Environment.extractsEmbeddedSubtitles() && !preserveExistingWebOsRenderer) {
            this.webOsEmbeddedTextSubtitleUsingAss = false;
            this.webOsEmbeddedTextSubtitleUsingHtml = false;
            this.clearHtmlSubtitleOverlay();
            void Promise.resolve(
              PlayerController.setWebOsEmbeddedSubtitleNativeVisibility?.(true, this.selectedEmbeddedSubtitleTrackIndex)
            ).catch(() => {});
          } else if (
            isTizenFallbackTrack &&
            !preserveExistingTizenRenderer &&
            (hadActiveHtmlWindow || this.webOsEmbeddedTextSubtitleUsingAss)
          ) {
            if (this.webOsEmbeddedTextSubtitleUsingAss) {
              this.destroyAssSubtitleRenderer?.();
              this.webOsEmbeddedTextSubtitleUsingAss = false;
            }
            if (this.webOsEmbeddedTextSubtitleUsingHtml) {
              this.webOsEmbeddedTextSubtitleUsingHtml = false;
              this.clearHtmlSubtitleOverlay?.();
            }
          }
          console.warn("Embedded text subtitle rendering failed", {
            trackNumber: sourceTrackId,
            trackOrdinal: sourceTrackOrdinal,
            code: error?.code || "",
            details: error?.details || null,
            error: error?.message || String(error || "")
          });
          if (isTx3gSubtitleTrack(track) || (isTizenAssFallback && !preserveExistingTizenRenderer)) {
            this.markEmbeddedTextSubtitleUnsupported(track);
          }
          if (PlayerController.tizenMkvSession) {
            if (tizenFallbackExhausted) this.markEmbeddedTextSubtitleUnsupported(track, "tizen-mkv");
          } else if (isTizenEmbeddedTextSubtitleFallbackTrack(track)) {
            // Samsung AVPlay does not draw embedded SubRip on Tizen, but it
            // still delivers onsubtitlechange for the track. Keep the HTML
            // callback overlay armed both on initial extractor failure and when
            // a later window fails, instead of switching to a native renderer
            // that would draw nothing and stop the callbacks.
            const nativeTrackIndex = Number(this.selectedSubtitleTrackIndex);
            const renderMode = isTizenSubRipFallback || preserveExistingTizenRenderer ? "html" : "native";
            if (!hadActiveHtmlWindow && nativeTrackIndex >= 0 && typeof PlayerController.setAvPlaySubtitleTrack === "function") {
              PlayerController.setAvPlaySubtitleTrack(nativeTrackIndex, { renderMode });
            } else {
              PlayerController.applyAvPlaySubtitleRenderMode?.(renderMode);
            }
          }
        }
        return false;
      } finally {
        if (requestToken === this.webOsEmbeddedTextSubtitleLoadToken) {
          this.webOsEmbeddedTextSubtitleLoading = false;
        }
      }
    },
    renderWebOsEmbeddedTextSubtitleAtCurrentTime() {
      const track = this.webOsEmbeddedTextSubtitleTrack;
      if (!track) {
        return false;
      }
      const currentTime = Number(this.getPlaybackCurrentSeconds() || 0);
      const subtitleTime = Math.max(0, currentTime - Number(this.subtitleDelayMs || 0) / 1000);
      const outsideWindow =
        subtitleTime < this.webOsEmbeddedTextSubtitleWindowStart || subtitleTime >= this.webOsEmbeddedTextSubtitleWindowEnd;
      const approachingWindowEnd =
        this.webOsEmbeddedTextSubtitleWindowEnd > 0 &&
        subtitleTime >= this.webOsEmbeddedTextSubtitleWindowEnd - EMBEDDED_TEXT_SUBTITLE_PREFETCH_SECONDS;
      if ((outsideWindow || approachingWindowEnd) && !this.webOsEmbeddedTextSubtitleLoading) {
        const retryAllowed = !this.webOsEmbeddedTextSubtitleLastErrorAt || Date.now() - this.webOsEmbeddedTextSubtitleLastErrorAt >= 5000;
        if (retryAllowed) {
          void this.loadWebOsEmbeddedTextSubtitleWindow(subtitleTime);
        }
      }
      return this.webOsEmbeddedTextSubtitleUsingHtml
        ? this.renderHtmlSubtitleOverlayAtCurrentTime()
        : this.webOsEmbeddedTextSubtitleUsingAss;
    },
    prepareBitmapSubtitleForSeek(timeSeconds) {
      const track = this.bitmapSubtitleTrack;
      if (!track || getEmbeddedSubtitleSupportState(track).supported === false) {
        return;
      }
      const targetSeconds = Math.max(0, Number(timeSeconds) || 0);
      this.bitmapSubtitleLoadToken = Number(this.bitmapSubtitleLoadToken || 0) + 1;
      this.bitmapSubtitleLoading = false;
      this.bitmapSubtitleLastErrorAt = 0;
      this.clearBitmapSubtitleCanvas();
      const outsideWindow = targetSeconds < this.bitmapSubtitleWindowStart || targetSeconds >= this.bitmapSubtitleWindowEnd;
      if (outsideWindow) {
        this.bitmapSubtitleDecoder?.dispose?.();
        this.bitmapSubtitleDecoder = null;
        this.bitmapSubtitleWindowStart = 0;
        this.bitmapSubtitleWindowEnd = 0;
        void this.loadBitmapSubtitleWindow(targetSeconds);
      }
    }
  };
}
