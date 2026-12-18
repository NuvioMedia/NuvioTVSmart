import { LiveDurationGrowth, isLivePlayback, nextLiveDurationGrowth } from "./livePlaybackUi.js";
import { focusWithoutScroll } from "../../navigation/focusWithoutScroll.js";
import { CONTROLS_HIDE_TRANSITION_MS, OVERLAY_LAYOUT_SETTLE_MS, syncHtmlSubtitleClearance } from "./subtitleOverlayClearance.js";
/* eslint-disable no-unused-vars */
import * as internals from "./playerScreenContext.js";

function postPlayUiScale() {
  return Number(globalThis.__NUVIO_WEBOS_UI_PLANE__?.scale) || 1;
}

export function createPlayerScreenMethods29() {
  const { PlayerController, Environment, STARTUP_PLAYBACK_ADVANCE_EPSILON_SECONDS, BUFFERING_SPINNER_STALL_MS, interpolatePostPlayRect } =
    internals;

  return {
    setPostPlaySubtitleOutputHidden(hidden) {
      const next = Boolean(hidden);
      if (next === this.postPlaySubtitleOutputHidden) {
        return;
      }
      this.postPlaySubtitleOutputHidden = next;
      // Android hides the subtitle renderers while the post-play window owns
      // the player. Mute only the output so the selected track survives.
      // HTML text tracks are muted too: hidden keeps the track alive without
      // painting it, so an HLS/MP4 source cannot leak cues into the mini.
      const textTracks = this.getVideoTextTrackList?.();
      const tracks = textTracks ? Array.from(textTracks).filter(Boolean) : [];
      if (next) {
        this.postPlayHiddenTextTrackIndexes = tracks
          .map((track, index) => (track.mode === "showing" ? index : -1))
          .filter((index) => index >= 0);
        this.postPlayHiddenTextTrackIndexes.forEach((index) => {
          try {
            tracks[index].mode = "hidden";
          } catch (_) {
            // Best effort on older engines.
          }
        });
      } else {
        (this.postPlayHiddenTextTrackIndexes || []).forEach((index) => {
          try {
            const track = tracks[index];
            if (track && track.mode !== "disabled") {
              track.mode = "showing";
            }
          } catch (_) {
            // Best effort on older engines.
          }
        });
        this.postPlayHiddenTextTrackIndexes = [];
      }
      if (Environment.isTizen() && PlayerController.isUsingAvPlay?.()) {
        if (PlayerController.avplaySeekInFlight) {
          // Samsung rejects other AVPlay calls until seekTo() reports back.
          // Clear the memo so the next overlay sync retries the mute.
          this.postPlaySubtitleOutputHidden = undefined;
          return;
        }
        try {
          PlayerController.getAvPlay?.()?.setSilentSubtitle?.(next ? true : PlayerController.avplaySubtitleRenderMode === "html");
        } catch (_) {
          // Best effort on older AVPlay builds.
        }
        return;
      }
      if (Environment.isWebOS() && PlayerController.isUsingNativePlayback?.()) {
        const mediaId = PlayerController.syncNativeMediaId?.();
        if (!mediaId) {
          return;
        }
        PlayerController.requestWebOsMediaCommand?.("setSubtitleEnable", {
          mediaId,
          enable: !next
        }).catch(() => {
          // Ignore Luna subtitle output failures.
        });
      }
    },
    syncPostPlayPlayerSurface(state = this.getPostPlayState()) {
      const usingAvPlay = Boolean(Environment.isTizen() && PlayerController.isUsingAvPlay?.());
      const video = PlayerController.video;
      // Reading this native object can force style updates even on webOS.
      // Only Tizen uses the AVPlay surface; retain its visibility lifecycle.
      const avPlayObject = Environment.isTizen() ? document.getElementById("avPlayerObject") : null;
      const background = this.uiRefs?.postPlay?.querySelector(".player-post-play-background");
      const hidden = Boolean(state.isVisible && (state.isTrailerPlaying || state.hasAutoPlayedTrailer));
      const mode = hidden ? "hidden" : state.isVisible ? "mini" : "normal";
      const syncAvPlayVisibility = () => {
        if (!avPlayObject?.style) {
          return;
        }
        if (this.postPlayAvPlaySurfaceNode === avPlayObject && this.postPlayAvPlaySurfaceHidden === hidden) {
          return;
        }
        this.postPlayAvPlaySurfaceNode = avPlayObject;
        this.postPlayAvPlaySurfaceHidden = hidden;
        const visibility = hidden ? "hidden" : "visible";
        if (avPlayObject.style.visibility !== visibility) {
          avPlayObject.style.visibility = visibility;
        }
      };
      if (mode === "normal" && !this.postPlayPlayerSurfaceStateKey) {
        // The UI tick runs this several times a second. While the post-play
        // window is away, only clear state a previous trailer could have left
        // behind, and skip the unchanged writes on every later tick.
        if (background?.classList?.contains?.("has-player-window")) {
          background.classList.remove("has-player-window");
        }
        syncAvPlayVisibility();
        // A previous trailer can leave the reused player element hidden/rounded.
        if (video?.style?.borderRadius) video.style.borderRadius = "";
        return;
      }
      const viewportWidth = Math.max(1, Math.round(Number(window.innerWidth || 1920)));
      const viewportHeight = Math.max(1, Math.round(Number(window.innerHeight || 1080)));
      const fullRect = { x: 0, y: 0, width: viewportWidth, height: viewportHeight };
      const key = `${mode}:${usingAvPlay}:${viewportWidth}x${viewportHeight}:${document.documentElement?.dir || "ltr"}`;
      const targetRect = { ...fullRect };
      if (mode === "mini") {
        const miniInset = Math.round(32 * postPlayUiScale());
        targetRect.width = Math.round(viewportWidth * 0.32);
        targetRect.height = Math.round(targetRect.width * (9 / 16));
        targetRect.x = document.documentElement?.dir === "rtl" ? miniInset : viewportWidth - targetRect.width - miniInset;
        targetRect.y = miniInset;
      }

      // The background is re-created when recommendations/focus change. Reapply
      // its opening even when the playback surface is already in the right mode.
      // While entering the mini window the opening must sit on the final rect:
      // following the still-fullscreen video plane would expose the ending
      // movie across the recommendation backdrop for the whole tween.
      let lastBackgroundNode = null;
      let lastPlayerWindowNode = null;
      let lastBackgroundKey = "";
      const syncBackground = (rect) => {
        const background = this.uiRefs?.postPlay?.querySelector(".player-post-play-background");
        const playerWindow = this.uiRefs?.postPlay?.querySelector(".player-post-play-player-window");
        const bgKey = `${mode}:${rect.x},${rect.y},${rect.width}x${rect.height}`;
        if (background === lastBackgroundNode && playerWindow === lastPlayerWindowNode && bgKey === lastBackgroundKey) {
          return;
        }
        lastBackgroundNode = background;
        lastPlayerWindowNode = playerWindow;
        lastBackgroundKey = bgKey;
        if (playerWindow?.style) {
          Object.assign(playerWindow.style, {
            left: `${rect.x}px`,
            right: "auto",
            top: `${rect.y}px`,
            width: `${rect.width}px`,
            height: `${rect.height}px`
          });
        }
        if (!background) return;
        const size = `100% 100%, ${rect.width}px ${rect.height}px`;
        const position = `0px 0px, ${rect.x}px ${rect.y}px`;
        background.style.webkitMaskSize = size;
        background.style.maskSize = size;
        background.style.webkitMaskPosition = position;
        background.style.maskPosition = position;
        background.classList.toggle("has-player-window", mode !== "hidden");
      };
      const initialMaskRect = mode === "mini" ? targetRect : this.postPlayPlayerSurfaceRect;
      if (mode !== "hidden" && initialMaskRect) {
        syncBackground(initialMaskRect);
      } else if (background?.classList?.contains?.("has-player-window")) {
        background.classList.remove("has-player-window");
      }
      syncAvPlayVisibility();
      if (key === this.postPlayPlayerSurfaceStateKey) return;
      this.postPlayPlayerSurfaceStateKey = key;
      this.cancelPostPlayPlayerSurfaceAnimation();
      if (hidden) {
        this.postPlayPlayerSurfaceRect = null;
        return;
      }

      const currentRect = this.postPlayPlayerSurfaceRect || fullRect;
      const nativeViewport = PlayerController.getAvPlayViewportSize?.() || { width: 1920, height: 1080 };
      // Android resizes the player surface and keeps the selected aspect mode
      // inside it; the mini window must not force a stretched picture.
      const avPlayDisplayMethod = this.aspectDisplayMethod || "PLAYER_DISPLAY_MODE_LETTER_BOX";
      const applyRect = (rect) => {
        this.postPlayPlayerSurfaceRect = { ...rect };
        if (usingAvPlay) {
          // AVPlay uses 1920x1080 coordinates, independently of the CSS viewport.
          PlayerController.setAvPlayDisplayRect?.(
            {
              x: (rect.x * nativeViewport.width) / viewportWidth,
              y: (rect.y * nativeViewport.height) / viewportHeight,
              width: (rect.width * nativeViewport.width) / viewportWidth,
              height: (rect.height * nativeViewport.height) / viewportHeight
            },
            avPlayDisplayMethod,
            { honorRect: true }
          );
        } else if (video?.style) {
          // Keep the native video plane rectangular: a border-radius on the
          // video forces webOS through GPU compositing and stutters the mini
          // window. The rounded border lives on .player-post-play-player-window.
          Object.assign(video.style, {
            position: "fixed",
            left: `${rect.x}px`,
            top: `${rect.y}px`,
            right: "auto",
            bottom: "auto",
            width: `${rect.width}px`,
            height: `${rect.height}px`,
            maxWidth: "none",
            maxHeight: "none",
            objectFit: "cover",
            transform: "none",
            borderRadius: "0px"
          });
        }
        // On the way in, keep the opening on the final mini rect so the
        // recommendation backdrop stays visible while the video shrinks.
        // On the way back, keep it on the live video rect.
        syncBackground(mode === "mini" ? targetRect : rect);
      };
      const finish = () => {
        this.postPlayPlayerSurfaceAnimationFrame = null;
        if (mode === "normal") {
          this.postPlayPlayerSurfaceRect = null;
          background?.classList.remove("has-player-window");
          this.applyAspectMode({ showToast: false });
        }
      };
      if (["x", "y", "width", "height"].every((field) => currentRect[field] === targetRect[field])) {
        applyRect(targetRect);
        finish();
        return;
      }
      const startedAt = typeof globalThis.performance?.now === "function" ? globalThis.performance.now() : Date.now();
      const schedule = (callback) => {
        this.postPlayPlayerSurfaceAnimationUsesRaf = typeof requestAnimationFrame === "function";
        return this.postPlayPlayerSurfaceAnimationUsesRaf ? requestAnimationFrame(callback) : setTimeout(callback, 16);
      };
      const animate = () => {
        if (this.postPlayPlayerSurfaceStateKey !== key) return;
        const now = typeof globalThis.performance?.now === "function" ? globalThis.performance.now() : Date.now();
        const progress = Math.max(0, Math.min(1, (now - startedAt) / 420));
        applyRect(interpolatePostPlayRect(currentRect, targetRect, progress));
        if (progress >= 1) {
          finish();
        } else {
          this.postPlayPlayerSurfaceAnimationFrame = schedule(animate);
        }
      };
      animate();
    },
    measurePlayerActionOverlayOffset() {
      const root = this.uiRefs?.root;
      const controlsBottom = this.uiRefs?.controlsBottom;
      if (!root || !controlsBottom || !this.controlsVisible || this.isExternalFrameMode()) {
        return null;
      }

      const rootRect = root.getBoundingClientRect?.();
      const controlsRect = controlsBottom.getBoundingClientRect?.();
      if (!rootRect || !controlsRect) {
        return null;
      }

      const rootBottom = Number(rootRect.bottom);
      const controlsTop = Number(controlsRect.top);
      const rootHeight = Number(rootRect.height);
      if (!Number.isFinite(rootBottom) || !Number.isFinite(controlsTop) || !Number.isFinite(rootHeight) || rootHeight <= 0) {
        return null;
      }

      const controlsHeightFromBottom = Math.max(0, rootBottom - controlsTop);
      const safetyGap = Math.max(18, Math.min(48, rootHeight * 0.03));
      return Math.ceil(controlsHeightFromBottom + safetyGap);
    },
    syncPlayerActionOverlayOffset() {
      const root = this.uiRefs?.root;
      if (!root) {
        return;
      }

      if (!this.controlsVisible || this.isExternalFrameMode()) {
        if (this.playerActionOverlayLayoutKey !== "hidden") {
          root.style.removeProperty("--player-action-controls-open-bottom");
          this.playerActionOverlayLayoutKey = "hidden";
          this.playerActionOverlaySettle = null;
        }
        this.lastActionOverlayBottomPx = null;
        return;
      }

      // The playback tick runs this several times a second, but the controls
      // bar only changes size when its buttons, title, focus, orientation or
      // viewport change. Reuse the last measurement instead of forcing two
      // layout reads on every tick, but refresh once after its transition ends.
      const layoutKey = [
        String(this.renderedControlSignature || ""),
        String(this.params?.playerTitle || ""),
        String(this.params?.playerSubtitle || ""),
        String(this.params?.playerEpisodeTitle || ""),
        String(this.controlFocusZone || ""),
        this.livePlaybackLatched ? 1 : 0,
        this.postPlayVisibleForLayout ? 1 : 0,
        Number(globalThis.innerWidth || 0),
        Number(globalThis.innerHeight || 0)
      ].join("|");
      const now = Date.now();
      const layoutSettle = this.playerActionOverlaySettle;
      if (layoutKey === this.playerActionOverlayLayoutKey && (!layoutSettle || layoutSettle.settled || now < layoutSettle.until)) {
        return;
      }

      const measuredBottom = this.measurePlayerActionOverlayOffset();
      if (!Number.isFinite(measuredBottom) || measuredBottom <= 0) {
        return;
      }
      const layoutChanged = layoutKey !== this.playerActionOverlayLayoutKey;
      this.playerActionOverlayLayoutKey = layoutKey;
      if (!layoutChanged && layoutSettle && now >= layoutSettle.until) {
        layoutSettle.settled = true;
      } else {
        this.playerActionOverlaySettle = { until: now + OVERLAY_LAYOUT_SETTLE_MS, settled: false };
      }
      if (Math.abs(Number(this.lastActionOverlayBottomPx || 0) - measuredBottom) < 1) {
        return;
      }

      this.lastActionOverlayBottomPx = measuredBottom;
      root.style.setProperty("--player-action-controls-open-bottom", `${measuredBottom}px`);
    },
    setControlsVisible(visible, { focus = false } = {}) {
      const wasControlsVisible = this.controlsVisible;
      this.controlsVisible = Boolean(visible);
      if (this.controlsVisible) {
        this.controlsHideUntil = 0;
      } else if (wasControlsVisible) {
        // Keep subtitle clearance until the 200ms fade finishes.
        this.controlsHideUntil = Date.now() + CONTROLS_HIDE_TRANSITION_MS;
      }
      if (this.isExternalFrameMode()) {
        return;
      }
      const overlay = this.uiRefs?.controlsOverlay;
      if (!overlay) {
        return;
      }
      if (this.controlsVisible) {
        // Android hides the seek overlay when opening controls, keeping any pending seek.
        if (this.seekOverlayTimer) {
          clearTimeout(this.seekOverlayTimer);
          this.seekOverlayTimer = null;
        }
        this.seekOverlayVisible = false;
        this.renderSeekOverlay();
      }
      overlay.classList.toggle("hidden", !this.controlsVisible);
      this.renderPartyPill?.();
      this.syncPlayerOverlayLayoutState();
      this.updateSkipIntroCountdown(Date.now());
      this.renderSkipIntroButton();
      if (this.controlsVisible) {
        this.renderControlButtons();
        if (focus) {
          this.focusFirstControl();
        }
        this.resetControlsAutoHide();
      } else {
        this.clearControlsAutoHide();
        // Android transfers focus to the visible next-episode overlay as part
        // of the same controls-hidden state update. Smart manages focus
        // manually, so waiting for the next playback tick leaves the DOM card
        // selected while the logical focus remains on the player root.
        if (wasControlsVisible) {
          this.renderNextEpisodeCard();
        }
        if (this.controlFocusZone === "nextEpisode" && this.isNextEpisodeCardFocusable()) {
          this.syncNextEpisodeCardFocusState();
        } else {
          this.focusPlayerRootForHiddenControls();
        }
      }
      syncHtmlSubtitleClearance(this);
    },
    focusPlayerRootForHiddenControls() {
      if (this.isExternalFrameMode() || this.controlsVisible || this.isDialogOpen()) {
        return;
      }
      const root = this.uiRefs?.root;
      if (!root || typeof root.focus !== "function") {
        return;
      }
      focusWithoutScroll(root);
    },
    focusFirstControl() {
      this.stickyProgressFocus = false;
      this.autoHideControlsAfterSeek = false;
      this.controlFocusZone = "buttons";
      this.controlFocusIndex = 0;
      this.syncControlFocusDom();
      const firstButton = this.container.querySelector(".player-control-btn[data-action]");
      firstButton?.focus?.();
    },
    focusProgressBar() {
      if (!this.isSeekBarAvailable()) {
        this.stickyProgressFocus = false;
        this.autoHideControlsAfterSeek = false;
        this.controlFocusZone = "buttons";
        this.syncControlFocusDom();
        return;
      }
      const activeElement = document.activeElement;
      if (activeElement && activeElement !== document.body && typeof activeElement.blur === "function") {
        activeElement.blur();
      }
      this.stickyProgressFocus = true;
      this.controlFocusZone = "progress";
      this.syncControlFocusDom();
      this.uiRefs?.progressShell?.focus?.();
      this.scheduleProgressBarRefocus();
    },
    scheduleProgressBarRefocus() {
      if (!this.controlsVisible || this.controlFocusZone !== "progress") {
        return;
      }
      const run = () => {
        if (!this.controlsVisible || this.controlFocusZone !== "progress") {
          return;
        }
        const buttons = Array.from(this.uiRefs?.controlButtons?.querySelectorAll?.(".player-control-btn") || []);
        buttons.forEach((button) => {
          button.classList.remove("focused");
          if (typeof button.blur === "function") {
            button.blur();
          }
        });
        this.uiRefs?.progressShell?.classList?.add("focused");
        this.uiRefs?.progressShell?.focus?.();
      };
      run();
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(run);
      }
      setTimeout(run, 0);
    },
    isStartupLoadingVisible() {
      // Android also shows the loading overlay while an episode picked in the panel finds its source.
      return Boolean((this.loadingVisible && !this.hasPresentedPlaybackFrame) || this.episodeAutoPlaySearching);
    },
    isBufferingSpinnerVisible() {
      if ((Environment.isWebOS() && PlayerController.isWebOsDtsAudioBuffering?.()) || PlayerController.isTizenDtsAudioBuffering?.()) {
        return !this.isStartupLoadingVisible() && !this.isExternalFrameMode() && !this.isStartupErrorVisible();
      }
      if (this.seekLoading) {
        if (this.isStartupLoadingVisible() || this.seekLoadingVisualComplete) {
          return false;
        }
        return !this.isExternalFrameMode() && !this.isStartupErrorVisible();
      }
      if (
        (!this.loadingVisible && !this.bufferingActive) ||
        !this.hasPresentedPlaybackFrame ||
        this.isExternalFrameMode() ||
        this.isStartupErrorVisible()
      ) {
        return false;
      }
      const currentSeconds = Number(this.getPlaybackCurrentSeconds());
      const rawBaselineSeconds = this.bufferingSpinnerBaselineSeconds;
      const baselineSeconds = rawBaselineSeconds == null ? NaN : Number(rawBaselineSeconds);
      if (Number.isFinite(currentSeconds) && Number.isFinite(baselineSeconds)) {
        if (currentSeconds > baselineSeconds + STARTUP_PLAYBACK_ADVANCE_EPSILON_SECONDS) {
          return false;
        }
      }
      const stalledForMs = Date.now() - Number(this.lastPlaybackProgressAt || 0);
      return stalledForMs >= BUFFERING_SPINNER_STALL_MS;
    },
    isLivePlayback() {
      const mediaKey = this.activePlaybackUrl || PlayerController.video?.currentSrc || "";
      const durationMs = Number(this.getPlaybackDurationSeconds?.() || 0) * 1000;
      this.liveDurationGrowth = nextLiveDurationGrowth(
        this.liveDurationGrowth,
        mediaKey,
        durationMs,
        Boolean(this.hasPresentedPlaybackFrame)
      );
      const live = isLivePlayback(this, PlayerController) || this.liveDurationGrowth.grew;
      PlayerController.currentPlaybackIsLive = live;
      return live;
    },
    resetLivePlaybackState() {
      this.livePlaybackLatched = false;
      this.livePlaybackAvPlayProbeKey = null;
      this.livePlaybackAvPlayProbeRetryAt = 0;
      this.liveDurationGrowth = new LiveDurationGrowth();
      // Keep the controller flag until the next tick: playStreamByUrl() runs
      // before the outgoing stream's final flush, which must still see whether
      // that stream was live.
    },
    isSeekBarAvailable() {
      return !this.isLivePlayback() && (!this.loadingVisible || this.hasPresentedPlaybackFrame || this.seekLoading);
    },
    isSeekOverlaySuppressingControls() {
      return Date.now() < Number(this.seekOverlaySuppressControlsUntil || 0);
    },
    suppressControlsForHiddenSeek(durationMs = 2500) {
      if (this.controlsVisible) {
        return;
      }
      this.seekOverlaySuppressControlsUntil = Math.max(
        Number(this.seekOverlaySuppressControlsUntil || 0),
        Date.now() + Math.max(0, Number(durationMs || 0))
      );
    },
    clearLoadingCompletionTimer() {
      if (this.loadingCompletionTimer) {
        clearTimeout(this.loadingCompletionTimer);
        this.loadingCompletionTimer = null;
      }
    },
    clearBufferingSpinnerTimer() {
      if (this.bufferingSpinnerTimer) {
        clearTimeout(this.bufferingSpinnerTimer);
        this.bufferingSpinnerTimer = null;
      }
    }
  };
}
