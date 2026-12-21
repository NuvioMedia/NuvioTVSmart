/* eslint-disable no-unused-vars */
import * as internals from "./playerScreenContext.js";

function formatFullViewportWidth() {
  const plane = globalThis.__NUVIO_WEBOS_UI_PLANE__;
  return plane?.width > 0 ? `${Number(plane.width)}px` : "100vw";
}

function formatFullViewportHeight() {
  const plane = globalThis.__NUVIO_WEBOS_UI_PLANE__;
  return plane?.height > 0 ? `${Number(plane.height)}px` : "100vh";
}

export function createPlayerScreenMethods64() {
  const {
    PlayerController,
    ASPECT_MODE_DEFINITIONS,
    normalizeAspectMode,
    parseAspectRatio,
    resolveAspectRender,
    resolvePlatformAspectModeIds,
    DeviceLocalPlayerPreferences,
    Environment,
    t,
    SOURCE_NAVIGATION_REPEAT_THROTTLE_MS,
    isSelectKeyCode,
    clamp
  } = internals;

  return {
    moveSourcesFocus(direction) {
      // Android: any move (Up included) keeps the panel from jumping to the playing stream later.
      this.sourcesUserMoved = true;
      const orderedSources = this.getOrderedStreamCandidates();
      const filters = this.getSourceFilters(orderedSources);
      const list = this.getFilteredSources(orderedSources);
      this.ensureSourcesFocus(filters, list);
      const zone = this.sourcesFocus.zone;
      let index = Number(this.sourcesFocus.index || 0);

      if (zone === "top") {
        const topActionCount = this.canPlayWithoutAudio() ? 3 : 2;
        if (direction === "left") {
          this.sourcesFocus = { zone: "top", index: clamp(index - 1, 0, topActionCount - 1) };
          return;
        }
        if (direction === "right") {
          this.sourcesFocus = { zone: "top", index: clamp(index + 1, 0, topActionCount - 1) };
          return;
        }
        if (direction === "down") {
          if (filters.length) {
            this.sourcesFocus = {
              zone: "filter",
              index: clamp(filters.indexOf(this.sourceFilter), 0, filters.length - 1)
            };
          } else if (list.length) {
            this.sourcesFocus = { zone: "list", index: 0 };
          }
          return;
        }
        return;
      }

      if (zone === "filter") {
        if (direction === "left" || direction === "right") {
          // Android: focusing an addon chip selects its filter.
          const next = filters[index + (direction === "right" ? 1 : -1)];
          if (next) {
            this.setSourceFilter(next);
            this.renderSourcesPanel();
          }
          return;
        }
        if (direction === "up") {
          this.sourcesFocus = { zone: "top", index: 0 };
          return;
        }
        if (direction === "down" && list.length) {
          // The list restarts from the top on every filter change, so Down lands on its first result.
          this.sourcesFocus = { zone: "list", index: 0 };
        }
        return;
      }

      if (zone === "list") {
        if (direction === "left" || direction === "right") {
          // Android: Left/Right in the source list switch to the previous/next addon filter.
          const current = filters.indexOf(this.sourceFilter);
          const next = filters[current + (direction === "right" ? 1 : -1)];
          if (current >= 0 && next) {
            this.setSourceFilter(next);
            this.renderSourcesPanel();
          }
          return;
        }
        if (direction === "up") {
          if (index > 0) {
            this.sourcesFocus = { zone: "list", index: index - 1 };
          } else if (filters.length) {
            this.sourcesFocus = {
              zone: "filter",
              index: clamp(filters.indexOf(this.sourceFilter), 0, filters.length - 1)
            };
          } else {
            this.sourcesFocus = { zone: "top", index: 0 };
          }
          return;
        }
        if (direction === "down") {
          this.sourcesFocus = {
            zone: "list",
            index: clamp(index + 1, 0, Math.max(0, list.length - 1))
          };
        }
      }
    },
    async activateSourcesFocus() {
      const zone = this.sourcesFocus.zone;
      const index = Number(this.sourcesFocus.index || 0);
      const orderedSources = this.getOrderedStreamCandidates();
      const filters = this.getSourceFilters(orderedSources);
      const list = this.getFilteredSources(orderedSources);

      if (zone === "top") {
        if (index === 0) {
          await this.reloadSources({ forceRefresh: true });
          return;
        }
        if (index === 2 && this.canPlayWithoutAudio()) {
          await this.playCurrentStreamWithoutAudio();
          return;
        }
        this.closeSourcesPanel();
        return;
      }

      if (zone === "filter") {
        const selected = filters[clamp(index, 0, Math.max(0, filters.length - 1))] || "all";
        this.setSourceFilter(selected);
        this.renderSourcesPanel();
        return;
      }

      const selectedStream = list[clamp(index, 0, Math.max(0, list.length - 1))] || null;
      if (selectedStream) {
        await this.playStreamCandidate(selectedStream, { preservePlaybackState: true });
      }
    },
    async handleSourcesPanelKey(event) {
      const keyCode = Number(event?.keyCode || 0);
      const isDirectionalKey = keyCode >= 37 && keyCode <= 40;
      if (isDirectionalKey && event?.repeat) {
        const now = Date.now();
        if (now - Number(this.sourcesLastNavigationRepeatAt || 0) < SOURCE_NAVIGATION_REPEAT_THROTTLE_MS) {
          return true;
        }
        this.sourcesLastNavigationRepeatAt = now;
      }
      if (keyCode === 82) {
        await this.reloadSources({ forceRefresh: true });
        return true;
      }

      if (keyCode === 37) {
        this.moveSourcesFocus("left");
        this.syncSourcesFocusDom();
        return true;
      }
      if (keyCode === 39) {
        this.moveSourcesFocus("right");
        this.syncSourcesFocusDom();
        return true;
      }
      if (keyCode === 38) {
        this.moveSourcesFocus("up");
        this.syncSourcesFocusDom();
        return true;
      }
      if (keyCode === 40) {
        this.moveSourcesFocus("down");
        this.syncSourcesFocusDom();
        return true;
      }
      if (isSelectKeyCode(keyCode)) {
        await this.activateSourcesFocus();
        return true;
      }

      return false;
    },
    showAspectToast(label, durationMs = 1400) {
      const toast = this.uiRefs?.aspectToast;
      if (!toast) {
        return;
      }

      toast.textContent = label;
      toast.classList.remove("hidden");

      if (this.aspectToastTimer) {
        clearTimeout(this.aspectToastTimer);
      }

      this.aspectToastTimer = setTimeout(
        () => {
          toast.classList.add("hidden");
        },
        Math.max(500, Number(durationMs) || 1400)
      );
    },
    syncAspectModesForEngine() {
      if (!Array.isArray(this.aspectModes) || !this.aspectModes.length) {
        return;
      }
      const allowedIds = resolvePlatformAspectModeIds({
        webOS: Environment.isWebOS(),
        webOSMajorVersion: Number(Environment.getWebOsMajorVersion?.() || 0),
        tizen: Environment.isTizen(),
        tizenAvplay: Boolean(Environment.isTizen() && PlayerController.isUsingAvPlay?.())
      });
      const currentId = this.aspectModes[this.aspectModeIndex]?.id || "ORIGINAL";
      if (allowedIds.length === this.aspectModes.length && allowedIds.every((id, index) => this.aspectModes[index]?.id === id)) {
        return;
      }
      this.aspectModes = ASPECT_MODE_DEFINITIONS.filter((definition) => allowedIds.includes(definition.id)).map((definition) => ({
        ...definition,
        label: t(definition.labelKey, {}, definition.fallbackLabel)
      }));
      const currentIndex = this.aspectModes.findIndex((mode) => mode.id === currentId);
      this.aspectModeIndex =
        currentIndex >= 0
          ? currentIndex
          : Math.max(
              0,
              this.aspectModes.findIndex((mode) => mode.id === "ORIGINAL")
            );
    },
    getAspectModeDefinition(mode) {
      this.syncAspectModesForEngine?.();
      const requested = mode ?? this.aspectModes?.[this.aspectModeIndex];
      const modeId = normalizeAspectMode(typeof requested === "object" ? requested?.id : requested);
      return this.aspectModes?.find((candidate) => candidate.id === modeId) || this.aspectModes?.[0] || ASPECT_MODE_DEFINITIONS[0];
    },
    getVideoAspectRatio(video = PlayerController.video) {
      const explicitAspectCandidates = [
        video?.pixelWidthHeightRatio,
        video?.pixelAspectRatio,
        video?.videoAspectRatio,
        video?.displayAspectRatio,
        video?.aspectRatio
      ];
      for (const candidate of explicitAspectCandidates) {
        const aspect = parseAspectRatio(candidate);
        if (aspect && aspect > 0) {
          const width = Number(video?.videoWidth || 0);
          const height = Number(video?.videoHeight || 0);
          if (candidate === video?.pixelWidthHeightRatio && width > 0 && height > 0) {
            return (width / height) * aspect;
          }
          if (candidate === video?.pixelWidthHeightRatio) {
            continue;
          }
          return aspect;
        }
      }

      const videoWidth = Number(video?.videoWidth || 0);
      const videoHeight = Number(video?.videoHeight || 0);
      if (videoWidth > 0 && videoHeight > 0) {
        return videoWidth / videoHeight;
      }

      const avplayDimensions =
        typeof PlayerController.getAvPlayVideoDimensions === "function" ? PlayerController.getAvPlayVideoDimensions() : null;
      const avplayAspect = parseAspectRatio(avplayDimensions?.aspect);
      if (avplayAspect && avplayAspect > 0) {
        return avplayAspect;
      }
      const avplayWidth = Number(avplayDimensions?.width || 0);
      const avplayHeight = Number(avplayDimensions?.height || 0);
      return avplayWidth > 0 && avplayHeight > 0 ? avplayWidth / avplayHeight : null;
    },
    applyAspectMode({ showToast = false } = {}) {
      // The post-play window owns the playback surface, including its AVPlay
      // display rect, until it returns to the player. Lifecycle refreshes
      // (canplay after a seek, track changes) must not restore full screen
      // behind the overlay.
      if (this.isPostPlayVisible?.()) {
        return;
      }
      this.syncAspectModesForEngine?.();
      const mode = this.getAspectModeDefinition();
      const video = PlayerController.video;
      if (video) {
        const rect = this.calculateAspectRect(mode.id, video);
        // The post-play mini window keeps the same aspect handling as the
        // full-screen player, like Android's player surface modifier.
        this.aspectDisplayMethod = rect.displayMethod;
        const usingTizenAvPlay = Boolean(Environment.isTizen() && PlayerController.isUsingAvPlay?.());
        const usingTizenHtmlVideo = Environment.isTizen() && !usingTizenAvPlay;
        const isWebOs = Environment.isWebOS();
        const scaleX = Number(rect.scaleX) || 1;
        const scaleY = Number(rect.scaleY) || 1;
        // webOS maps the hardware video plane to the element's layout box and
        // ignores CSS transforms on <video>. Uniform crop and zoom modes
        // therefore set the box to the scaled content rectangle; Fit keeps the
        // full viewport used by the webOS screensaver rule.
        const webOsGeometry = isWebOs && (scaleX !== 1 || scaleY !== 1);
        // Keep the video element on the player viewport wherever native text
        // tracks render inside it. Tizen positions those cues against the
        // viewport, so a letterboxed element clips their bottom line; webOS
        // also needs the full viewport for its screensaver.
        const useFullViewport = (isWebOs && !webOsGeometry) || usingTizenHtmlVideo;
        const canTransformVideo = !isWebOs && !usingTizenAvPlay;
        const videoRect = usingTizenAvPlay ? rect.displayRect : rect;
        video.style.position = "fixed";
        if (webOsGeometry) {
          const viewport =
            typeof PlayerController.getPlayerViewportSize === "function"
              ? PlayerController.getPlayerViewportSize()
              : {
                  width: Math.max(
                    1,
                    Number(globalThis.innerWidth || globalThis.document?.documentElement?.clientWidth || globalThis.screen?.width || 1920)
                  ),
                  height: Math.max(
                    1,
                    Number(
                      globalThis.innerHeight || globalThis.document?.documentElement?.clientHeight || globalThis.screen?.height || 1080
                    )
                  )
                };
          const width = Math.max(1, Math.round(rect.width * scaleX));
          const height = Math.max(1, Math.round(rect.height * scaleY));
          video.style.left = `${Math.round((Number(viewport.width || 1920) - width) / 2)}px`;
          video.style.top = `${Math.round((Number(viewport.height || 1080) - height) / 2)}px`;
          video.style.width = `${width}px`;
          video.style.height = `${height}px`;
          video.style.objectFit = "fill";
        } else if (useFullViewport) {
          video.style.left = "0px";
          video.style.top = "0px";
          video.style.width = formatFullViewportWidth();
          video.style.height = formatFullViewportHeight();
          video.style.objectFit = mode.objectFit;
        } else {
          video.style.left = `${Math.round(videoRect.x)}px`;
          video.style.top = `${Math.round(videoRect.y)}px`;
          video.style.width = `${Math.round(videoRect.width)}px`;
          video.style.height = `${Math.round(videoRect.height)}px`;
          video.style.objectFit = "fill";
        }
        video.setNativeAspect?.(mode.id);
        video.style.maxWidth = "none";
        video.style.maxHeight = "none";
        video.style.background = "black";
        video.style.transformOrigin = "center center";
        const stretchByObjectFit = usingTizenHtmlVideo && mode.id === "STRETCH";
        video.style.transform =
          !canTransformVideo || stretchByObjectFit || (scaleX === 1 && scaleY === 1) ? "none" : `scale(${scaleX}, ${scaleY})`;
        if (typeof PlayerController.setAvPlayDisplayRect === "function") {
          PlayerController.setAvPlayDisplayRect(rect.displayRect, rect.displayMethod);
        }
      }
      if (showToast) {
        this.showAspectToast(mode.label);
      }
      this.renderBitmapSubtitleAtCurrentTime({ force: true });
    },
    calculateAspectRect(mode = "ORIGINAL", video = PlayerController.video) {
      const viewport =
        typeof PlayerController.getPlayerViewportSize === "function"
          ? PlayerController.getPlayerViewportSize()
          : {
              width: Math.max(1, Number(window.innerWidth || document.documentElement?.clientWidth || globalThis.screen?.width || 1920)),
              height: Math.max(1, Number(window.innerHeight || document.documentElement?.clientHeight || globalThis.screen?.height || 1080))
            };
      const viewportWidth = viewport.width;
      const viewportHeight = viewport.height;
      const normalizedMode = normalizeAspectMode(typeof mode === "object" ? mode?.id : mode);
      const videoAspect = this.getVideoAspectRatio(video);
      const render = resolveAspectRender(normalizedMode, viewportWidth, viewportHeight, videoAspect);
      const displayRect = Environment.isTizen()
        ? { x: 0, y: 0, width: viewportWidth, height: viewportHeight }
        : {
            x: render.x,
            y: render.y,
            width: render.width,
            height: render.height
          };
      return {
        ...render,
        mode: normalizedMode,
        displayRect
      };
    },
    cycleAspectMode() {
      this.syncAspectModesForEngine?.();
      this.aspectModeIndex = (this.aspectModeIndex + 1) % this.aspectModes.length;
      const mode = this.getAspectModeDefinition();
      DeviceLocalPlayerPreferences.setAspectMode(mode.id);
      this.applyAspectMode({ showToast: true });
    }
  };
}
