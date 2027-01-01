import { handleListedStreamRedirect } from "./streamRedirectMetadata.js";
import { syncHtmlSubtitleClearance } from "./subtitleOverlayClearance.js";
import * as internals from "./playerScreenContext.js";
import { createPlayerVideoLifecycleHandlers } from "./playerVideoLifecycleHandlers.js";
import { watchVidaaFrozenPlayback } from "../../../platform/vidaa/vidaaPlaybackWatchdog.js";
import { createPlayerVideoEventHandlers } from "./playerVideoEventHandlers.js";

export function createPlayerScreenMethods27() {
  return {
    bindVideoEvents() {
      const { PlayerController, Environment } = internals;
      const video = PlayerController.video;
      if (!video) {
        return;
      }
      // Idempotent bind: re-mounts/episode switches used to stack duplicate
      // timeupdate/subtitle/track handlers, multiplying per-frame work on
      // single-core Tizen. Unbind first; unbindVideoEvents is a no-op when empty.
      try {
        if (typeof this.unbindVideoEvents === "function") {
          this.unbindVideoEvents();
        }
      } catch (_) {}
      if (Environment.isVidaa?.()) {
        this.stopVidaaPlaybackWatchdog = watchVidaaFrozenPlayback(this, PlayerController);
      }
      const isTizenAvPlayPlayback = () =>
        Boolean(Environment.isTizen() && typeof PlayerController.isUsingAvPlay === "function" && PlayerController.isUsingAvPlay());
      const lifecycleHandlers = createPlayerVideoLifecycleHandlers.call(this, video, isTizenAvPlayPlayback);
      const eventHandlers = createPlayerVideoEventHandlers.call(this, video, isTizenAvPlayPlayback);
      const { onWaiting, onPlaying, onPause, onProgress, onTimeUpdate, onLoadedMetadata, onPlayable, onSeeked, onTrackListChanged } =
        lifecycleHandlers;
      const { onWebOsAudioTrackSelectionChanged, onAvPlaySubtitleChange, onError } = eventHandlers;
      const clearHdrAwaitingStreamStartIfReady = () => {
        if (
          this.hdrAwaitingStreamStart &&
          this.hdrAwaitingStreamStart !== "pending-bootstrap" &&
          !PlayerController.playbackTeardownPendingToken
        ) {
          this.hdrAwaitingStreamStart = false;
        }
      };
      const bindings = [
        [
          "webosexactseekvisual",
          (event) => {
            if (!Environment.isWebOS() || !this.seekLoading) return;
            this.seekLoadingVisualComplete = event.detail?.moving === true;
            this.updateLoadingVisibility();
          }
        ],
        ["streamredirect", (event) => handleListedStreamRedirect(this, PlayerController, event.detail)],
        ["waiting", onWaiting],
        ["playing", onPlaying],
        ["error", onError],
        ["pause", onPause],
        ["progress", onProgress],
        ["timeupdate", onTimeUpdate],
        ["loadedmetadata", onLoadedMetadata],
        ["loadeddata", onPlayable],
        ["canplay", onPlayable],
        ["seeked", onSeeked],
        ["avplayseekrejected", (event) => this.reopenAfterRejectedSeek(event.detail)],
        [
          "avplaybufferingstart",
          () => {
            if (this.isStartupErrorVisible?.()) return;
            clearHdrAwaitingStreamStartIfReady();
            this.syncHdrPresentation?.({ recheck: false, deferSubtitleRefresh: true });
          }
        ],
        [
          "avplayprepared",
          () => {
            if (this.isStartupErrorVisible?.()) return;
            clearHdrAwaitingStreamStartIfReady();
            this.syncHdrPresentation?.({ recheck: true });
          }
        ],
        [
          "avplaybeforeplay",
          () => {
            if (this.isStartupErrorVisible?.()) return;
            clearHdrAwaitingStreamStartIfReady();
            this.syncHdrPresentation?.({ recheck: true, beforeAvPlayStart: true });
          }
        ],
        ["avplaytrackschanged", onTrackListChanged],
        ["avplaysubtitlechange", onAvPlaySubtitleChange],
        ["webosaudiotrackselectionchanged", onWebOsAudioTrackSelectionChanged],
        [
          "webosaudioconversionchanged",
          () => {
            this.invalidateTrackDialogCaches();
            this.renderAudioDialog();
            this.updateLoadingVisibility();
          }
        ],
        [
          "tizenaudioconversionchanged",
          () => {
            this.invalidateTrackDialogCaches();
            this.renderAudioDialog();
            this.updateLoadingVisibility();
          }
        ],
        ["hlstrackschanged", onTrackListChanged],
        ["dashtrackschanged", onTrackListChanged]
      ];

      bindings.forEach(([eventName, handler]) => {
        video.addEventListener(eventName, handler);
        this.videoListeners.push({ target: video, eventName, handler });
      });

      if (typeof window?.addEventListener === "function") {
        const onViewportResize = () => {
          this.applyAspectMode({ showToast: false });
          // applyAspectMode() restores the playback surface. Invalidate the
          // post-play mode before re-applying the Android mini-window geometry.
          this.cancelPostPlayPlayerSurfaceAnimation();
          const viewport = PlayerController.getCssPlayerViewportSize?.() || {
            width: 1920,
            height: 1080
          };
          if (this.isPostPlayVisible()) {
            this.postPlayPlayerSurfaceStateKey = "";
            this.postPlayPlayerSurfaceRect = {
              x: 0,
              y: 0,
              width: Math.max(1, Math.round(Number(viewport.width || 1920))),
              height: Math.max(1, Math.round(Number(viewport.height || 1080)))
            };
          }
          this.syncPostPlayPlayerSurface(this.getPostPlayState());
          if (this.applySubtitlePresentationSettings) this.applySubtitlePresentationSettings();
          else syncHtmlSubtitleClearance(this);
        };
        window.addEventListener("resize", onViewportResize);
        this.videoListeners.push({
          target: window,
          eventName: "resize",
          handler: onViewportResize
        });
      }

      const trackTargets = [this.getVideoTextTrackList(), this.getVideoAudioTrackList()].filter(Boolean);
      trackTargets.forEach((target) => {
        if (typeof target.addEventListener !== "function") {
          return;
        }
        ["addtrack", "removetrack", "change"].forEach((eventName) => {
          target.addEventListener(eventName, onTrackListChanged);
          this.videoListeners.push({ target, eventName, handler: onTrackListChanged });
        });
      });
    }
  };
}
