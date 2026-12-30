import { fetchMatroskaFonts } from "../../../data/repository/matroskaFonts.js";
import { syncHtmlSubtitleClearance } from "./subtitleOverlayClearance.js";
import * as internals from "./playerScreenContext.js";

export function createPlayerScreenMethods43() {
  const {
    PlayerController,
    Environment,
    parseVttCueLayout,
    convertAssBodyToVtt,
    createAssRenderer,
    createJassubRenderer,
    isJassubSupported,
    isTx3gSubtitleTrack,
    isAssSubtitleCodec,
    getTx3gSubtitleSupportMessage,
    getBitmapSubtitleSupportMessage,
    getEmbeddedBitmapSubtitleFormat
  } = internals;

  return {
    getAssSubtitleContainer() {
      return this.uiRefs?.assSubtitles || document.getElementById("playerAssSubtitles");
    },
    destroyAssSubtitleRenderer(renderer = null) {
      // A stale async activation may finish after a newer selection replaced
      // this.assSubtitleRenderer. Destroy only the instance owned by that
      // activation; never hide or clear the newer renderer's container.
      if (renderer && this.assSubtitleRenderer !== renderer) {
        renderer.destroy?.();
        return;
      }
      if (this.assSubtitleRenderer) {
        this.assSubtitleRenderer.destroy();
        this.assSubtitleRenderer = null;
      }
      const node = this.getAssSubtitleContainer();
      if (node) {
        node.classList.add("hidden");
        node.setAttribute("aria-hidden", "true");
      }
    },
    showAssSubtitleContainer() {
      const node = this.getAssSubtitleContainer();
      if (node) {
        node.classList.remove("hidden");
        node.setAttribute("aria-hidden", "false");
      }
    },
    isAssAddonSubtitleActive() {
      return Boolean(this.assSubtitleRenderer?.active);
    },
    /** The part of the screen that shows the picture, without the black bars, or null while AVPlay must not be asked. */
    getAssPicture() {
      const { video, avplaySeekInFlight, avplayReady, avplayPreparedHandled } = PlayerController;
      const usingAvPlay = Boolean(PlayerController.isUsingAvPlay?.());
      if (usingAvPlay && (avplaySeekInFlight || (!avplayReady && !avplayPreparedHandled))) return null;
      const { width, height } = PlayerController.getPlayerViewportSize();
      const wholeScreen = { left: 0, top: 0, width, height };
      // calculateAspectRect would ask AVPlay for the missing size, and AVPlay is not open.
      if (!usingAvPlay && !video?.videoWidth) return wholeScreen;
      const rect = this.calculateAspectRect(this.getAspectModeDefinition().id);
      const letterboxed = usingAvPlay ? rect.displayMethod === "PLAYER_DISPLAY_MODE_LETTER_BOX" : rect.scaleX === 1 && rect.scaleY === 1;
      if (!letterboxed) return wholeScreen;
      return {
        left: Math.round(rect.x),
        top: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      };
    },
    /** JASSUB (libass) draws on Samsung TVs that can run it, unless it had to give this selection up. */
    shouldTryJassub(selectionToken) {
      return Boolean(Environment.isTizen?.()) && isJassubSupported() && this.assJsSelectionToken !== selectionToken;
    },
    /** The fonts of the video file. As on Android TV, subtitles from another source get them too. */
    async readAttachedFonts(signal) {
      if (this.isCurrentSourceAdaptiveManifest()) return [];
      return fetchMatroskaFonts(this.getTrackProbeUrl(), this.getCurrentStreamRequestHeaders(), signal);
    },
    /** Resolves to null when this selection has to use ass.js. */
    async applyAssBodyWithJassub({ body, selectionToken, isCurrentRequest }) {
      const script = {
        body,
        stripSdh: Boolean(this.subtitleStyleSettings?.stripSdh),
        // A part of an embedded track can be silent; the next one is not.
        allowEmpty: Boolean(this.webOsEmbeddedTextSubtitleTrack),
        selectionToken,
        isCurrentSelection: () => selectionToken === this.subtitleSelectionToken && this.assSubtitleRenderer === renderer
      };
      let renderer = this.assSubtitleRenderer;
      let result = renderer?.reusable ? await renderer.setBody(script, isCurrentRequest) : null;
      // The script before was refused while this one waited for its worker.
      const lostWorker =
        result?.error === "ass-renderer-stale" &&
        !result.superseded &&
        !renderer.reusable &&
        this.assSubtitleRenderer === renderer &&
        isCurrentRequest();
      if (!result || lostWorker) {
        this.destroyAssSubtitleRenderer();
        renderer = createJassubRenderer({
          ...script,
          container: this.getAssSubtitleContainer(),
          getCurrentTime: () => PlayerController.getCurrentTimeSeconds(),
          isPaused: () => !PlayerController.isPlaying,
          getPlaybackRate: () => PlayerController.getPlaybackRate(),
          getPicture: () => this.getAssPicture(),
          readAttachedFonts: (signal) => this.readAttachedFonts(signal),
          onFailure: (error) => {
            if (this.assSubtitleRenderer !== renderer) return;
            console.warn("JASSUB stopped, using ass.js", error);
            const currentToken = this.subtitleSelectionToken;
            void this.applyAssSubtitleBody({ body: renderer.sourceBody, selectionToken: currentToken }).then((fallback) =>
              this.showAssFallbackCues(fallback, currentToken)
            );
          }
        });
        if (typeof renderer.init !== "function") return null;
        this.assSubtitleRenderer = renderer;
        // From now on whatever ends the embedded track also has to end this renderer.
        if (script.allowEmpty) this.webOsEmbeddedTextSubtitleUsingAss = true;
        result = await renderer.init();
      }
      if (!isCurrentRequest() || this.assSubtitleRenderer !== renderer) {
        return { applied: false, stale: true };
      }
      // A later request for the same selection, such as another SDH setting, shows the script.
      if (result.superseded) return { applied: true };
      if (result.ok) {
        renderer.setDelay(this.subtitleDelayMs);
        this.showAssSubtitleContainer();
        return { applied: true };
      }
      console.warn("JASSUB cannot draw this script, using ass.js", result);
      // Also for the next parts of an embedded track, so the look does not change.
      this.assJsSelectionToken = selectionToken;
      return null;
    },
    async applyAssSubtitleBody({ body, selectionToken, isCurrent = null }) {
      const isCurrentRequest = () =>
        Number(selectionToken) === Number(this.subtitleSelectionToken) && (typeof isCurrent !== "function" || isCurrent());
      const isCurrentSelection = () => isCurrentRequest() && (!renderer || this.assSubtitleRenderer === renderer);
      let renderer = null;
      if (!isCurrentSelection()) return { applied: false, stale: true };
      if (this.shouldTryJassub(selectionToken)) {
        const result = await this.applyAssBodyWithJassub({ body, selectionToken, isCurrentRequest });
        if (result) return result;
      }
      this.destroyAssSubtitleRenderer();
      const container = this.getAssSubtitleContainer();
      const video = PlayerController.video;
      const isTizenAvPlay = Boolean(Environment.isTizen?.() && PlayerController.isUsingAvPlay?.());
      const forceRafFrameLoop = Environment.extractsEmbeddedSubtitles() || isTizenAvPlay;
      renderer = createAssRenderer({
        body,
        stripSdh: Boolean(this.subtitleStyleSettings?.stripSdh),
        video,
        container,
        selectionToken,
        isCurrentSelection,
        // webOS/Vega expose requestVideoFrameCallback without firing it on
        // these pipelines, and Tizen AVPlay drives an idle HTML <video>; make
        // ass.js capture requestAnimationFrame instead.
        forceRafFrameLoop,
        // These native pipelines can leave video.paused=true while the app is
        // playing; use the controller state to kick the renderer.
        forcePlaybackFrameLoopKick: forceRafFrameLoop && PlayerController.isPlaying,
        // Under Tizen AVPlay, PlayerController.video stays idle at currentTime=0
        // and paused=true; bridge AVPlay's live clock and pause state for ass.js.
        // Once AVPlay is torn down getCurrentTimeSeconds() reads video.currentTime,
        // which is this bridge: stop there instead of recursing.
        getCurrentTime: isTizenAvPlay ? () => (PlayerController.isUsingAvPlay() ? PlayerController.getCurrentTimeSeconds() : 0) : null,
        isPaused: isTizenAvPlay ? () => !PlayerController.isPlaying : null
      });
      if (!renderer || typeof renderer.init !== "function") {
        return { applied: false, fallbackVtt: convertAssBodyToVtt(body) };
      }
      this.assSubtitleRenderer = renderer;
      const result = await renderer.init();
      if (!result.ok || !isCurrentSelection()) {
        const current = isCurrentSelection();
        this.destroyAssSubtitleRenderer(renderer);
        return current ? { applied: false, fallbackVtt: convertAssBodyToVtt(body) } : { applied: false, stale: true };
      }
      renderer.setDelay(this.subtitleDelayMs);
      this.showAssSubtitleContainer();
      syncHtmlSubtitleClearance(this);
      return { applied: true };
    },
    parseSubtitleCues(content = "") {
      const normalized = this.convertSrtToVtt(content)
        .replace(/^\uFEFF/, "")
        .replace(/\r\n/g, "\n")
        .replace(/\r/g, "\n");
      return normalized
        .split(/\n{2,}/)
        .map((block) => {
          const lines = block.split("\n").map((line) => line.trimEnd());
          const timingIndex = lines.findIndex((line) => line.includes("-->"));
          if (timingIndex < 0) {
            return null;
          }
          const timingParts = String(lines[timingIndex] || "").split("-->");
          const start = this.parseSubtitleTimestamp(timingParts[0]);
          const end = this.parseSubtitleTimestamp(timingParts[1]);
          if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
            return null;
          }
          const text = this.parseSubtitleCueText(lines.slice(timingIndex + 1).join("\n"));
          if (!text) {
            return null;
          }
          const layout = parseVttCueLayout(lines[timingIndex]);
          return {
            start,
            end,
            text,
            line: layout.line,
            position: layout.position,
            align: layout.align,
            size: layout.size
          };
        })
        .filter(Boolean)
        .sort((left, right) => left.start - right.start || left.end - right.end);
    },
    clearHtmlSubtitleOverlay() {
      if (this.htmlSubtitleRenderFrame != null) {
        if (typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(this.htmlSubtitleRenderFrame);
        } else {
          clearTimeout(this.htmlSubtitleRenderFrame);
        }
      }
      this.htmlSubtitleRenderFrame = null;
      if (this.htmlSubtitleRenderTimer != null) {
        clearTimeout(this.htmlSubtitleRenderTimer);
        this.htmlSubtitleRenderTimer = null;
      }
      this.htmlSubtitleRenderLoopActive = false;
      this.htmlSubtitleCueIndex = null;
      if (this.avPlaySubtitleOverlayTimer) {
        clearTimeout(this.avPlaySubtitleOverlayTimer);
        this.avPlaySubtitleOverlayTimer = null;
      }
      this.htmlSubtitleCues = [];
      this.htmlSubtitleLastActiveCues = [];
      this.htmlSubtitleRenderedEmpty = true;
      this.htmlSubtitleActiveCueKey = "";
      this.htmlSubtitleSelectedId = null;
      this.webOsEmbeddedHtmlSubtitleTrack = null;
      this.webOsEmbeddedHtmlSubtitleCueCount = 0;
      this.webOsEmbeddedHtmlSubtitleActivationKey = "";
      const node = this.uiRefs?.htmlSubtitles || document.getElementById("playerHtmlSubtitles");
      if (node) {
        if (typeof node.replaceChildren === "function") {
          node.replaceChildren();
        } else {
          node.innerHTML = "";
        }
        node.classList.add("hidden");
        node.setAttribute("aria-hidden", "true");
      }
    },
    clearBitmapSubtitleCanvas() {
      const canvas = this.uiRefs?.bitmapSubtitles || document.getElementById("playerBitmapSubtitles");
      if (!canvas) {
        return;
      }
      try {
        canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
      } catch (_) {
        // Best effort on legacy Canvas implementations.
      }
      canvas.classList.add("hidden");
      canvas.setAttribute("aria-hidden", "true");
      this.bitmapSubtitleLastFrameKey = "";
    },
    clearBitmapSubtitleOverlay({ dispose = false } = {}) {
      this.bitmapSubtitleLoadToken = Number(this.bitmapSubtitleLoadToken || 0) + 1;
      this.bitmapSubtitleLoading = false;
      this.bitmapSubtitleWindowStart = 0;
      this.bitmapSubtitleWindowEnd = 0;
      this.bitmapSubtitleLastErrorAt = 0;
      this.clearBitmapSubtitleCanvas();
      if (dispose) {
        this.embeddedBitmapSubtitleSupportNotice = "";
        this.bitmapSubtitleDecoder?.dispose?.();
        this.bitmapSubtitleDecoder = null;
        this.bitmapSubtitleTrack = null;
        this.bitmapSubtitleScratchCanvas = null;
      }
    },
    markEmbeddedBitmapSubtitleUnsupported(track, reason = Environment.isTizen() ? "tizen-bitmap-runtime" : "webos-bitmap-runtime") {
      if ((!Environment.extractsEmbeddedSubtitles() && !Environment.isTizen()) || !getEmbeddedBitmapSubtitleFormat(track)) {
        return;
      }
      track.supported = false;
      track.unsupportedReason = reason;
      this.embeddedBitmapSubtitleSupportNotice = getBitmapSubtitleSupportMessage();
      this.bitmapSubtitleDecoder?.dispose?.();
      this.bitmapSubtitleDecoder = null;
      this.bitmapSubtitleWindowStart = 0;
      this.bitmapSubtitleWindowEnd = 0;
      this.clearBitmapSubtitleCanvas();
      this.invalidateTrackDialogCaches();
      if (this.subtitleDialogVisible) {
        this.renderSubtitleDialog();
      }
    },
    clearWebOsEmbeddedTextSubtitleOverlay({ dispose = false } = {}) {
      const overlayActive =
        this.webOsEmbeddedTextSubtitleUsingHtml ||
        String(this.htmlSubtitleSelectedId || "").startsWith("webos-embedded-text-") ||
        String(this.htmlSubtitleSelectedId || "").startsWith("tizen-tx3g-") ||
        String(this.htmlSubtitleSelectedId || "").startsWith("tizen-embedded-text-");
      if (this.webOsEmbeddedTextSubtitleUsingAss) {
        this.destroyAssSubtitleRenderer();
      }
      this.webOsEmbeddedTextSubtitleLoadToken = Number(this.webOsEmbeddedTextSubtitleLoadToken || 0) + 1;
      this.webOsEmbeddedTextSubtitleLoading = false;
      this.webOsEmbeddedTextSubtitleWindowStart = 0;
      this.webOsEmbeddedTextSubtitleWindowEnd = 0;
      this.webOsEmbeddedTextSubtitleWindowFailureCount = 0;
      this.webOsEmbeddedTextSubtitleLastErrorAt = 0;
      if (dispose) {
        this.embeddedTextSubtitleSupportNotice = "";
        this.webOsEmbeddedTextSubtitleFallbackUnavailable = false;
      }
      if (overlayActive) {
        this.clearHtmlSubtitleOverlay();
      }
      this.webOsEmbeddedTextSubtitleUsingAss = false;
      if (dispose) {
        this.webOsEmbeddedTextSubtitleTrack = null;
        this.webOsEmbeddedTextSubtitleUsingHtml = false;
      }
    },
    markEmbeddedTextSubtitleUnsupported(track, reason = "tx3g-runtime") {
      const isAssTrack = isAssSubtitleCodec(track?.codec || track?.codec_name || track?.codecId || track?.format);
      const filtered = reason === "tizen-mkv";
      if (!isTx3gSubtitleTrack(track) && !isAssTrack && !filtered) {
        return;
      }
      this.embeddedTextSubtitleSupportNotice =
        isAssTrack || filtered ? getBitmapSubtitleSupportMessage() : getTx3gSubtitleSupportMessage(reason);
      // A failed range read must not disable a later manual retry.
      if (Environment.isTizen() && !filtered) {
        track.supported = false;
        track.unsupportedReason = isAssTrack ? "tizen-ass" : reason;
      }
      this.invalidateTrackDialogCaches();
      if (this.subtitleDialogVisible) {
        this.renderSubtitleDialog();
      }
    },
    prepareWebOsEmbeddedTextSubtitleForSeek(timeSeconds) {
      const track = this.webOsEmbeddedTextSubtitleTrack;
      if (!track) {
        return;
      }
      const targetSeconds = Math.max(0, Number(timeSeconds) || 0);
      const hasReusableWindow =
        this.webOsEmbeddedTextSubtitleWindowEnd > this.webOsEmbeddedTextSubtitleWindowStart &&
        targetSeconds >= this.webOsEmbeddedTextSubtitleWindowStart &&
        targetSeconds < this.webOsEmbeddedTextSubtitleWindowEnd;
      if (hasReusableWindow) {
        return;
      }
      this.webOsEmbeddedTextSubtitleLoadToken = Number(this.webOsEmbeddedTextSubtitleLoadToken || 0) + 1;
      this.webOsEmbeddedTextSubtitleLoading = false;
      this.webOsEmbeddedTextSubtitleWindowStart = 0;
      this.webOsEmbeddedTextSubtitleWindowEnd = 0;
      this.webOsEmbeddedTextSubtitleLastErrorAt = 0;
      if (this.webOsEmbeddedTextSubtitleUsingHtml) {
        this.htmlSubtitleCues = [];
        this.renderHtmlSubtitleOverlayCue([]);
      }
      // JASSUB stays and gets the next part of the track; the old part has no
      // lines for the new position.
      if (this.webOsEmbeddedTextSubtitleUsingAss && !this.assSubtitleRenderer?.reusable) {
        this.destroyAssSubtitleRenderer();
        this.webOsEmbeddedTextSubtitleUsingAss = false;
      }
      // AVPlay is still resolving the seek here. The seeked/timeupdate path
      // starts the optional extractor after the native media request settles.
    }
  };
}
