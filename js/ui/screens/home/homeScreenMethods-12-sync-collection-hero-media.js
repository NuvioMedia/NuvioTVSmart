import * as internals from "./homeScreenContext.js";
import { detachTrailerVideoSource } from "../../../core/media/trailerVideoSource.js";
import { getTrailerCleanupDelayMs } from "../../../platform/tvPerformancePolicy.js";

export function createHomeScreenMethods12() {
  const {
    getTvRuntimePerformanceProfile,
    firstNonEmpty,
    isCollectionFolderItem,
    normalizeCollectionFolderItem,
    buildHeroBackdropSources,
    buildExpandedPosterBrandMarkup
  } = internals;

  return {
    syncCollectionHeroMedia(hero = null) {
      const heroLayer = this.container?.querySelector(".home-hero-trailer-layer");
      const heroMedia = this.container?.querySelector(".home-modern-hero-media");
      const activeHero = isCollectionFolderItem(hero) ? normalizeCollectionFolderItem(hero) : null;
      const videoUrl = firstNonEmpty(activeHero?.heroVideoUrl);
      const playbackKey = videoUrl && activeHero ? `${activeHero.collectionId}:${activeHero.folderId}:${videoUrl}` : "";
      if (!heroLayer || !heroMedia || !playbackKey) {
        if (this.collectionHeroMediaKey) {
          this.collectionHeroMediaKey = "";
          this.clearTrailerLayer(heroLayer);
          this.setHeroTrailerActive(false, heroMedia);
        }
        return;
      }
      if (this.endedHeroTrailerKey === playbackKey) {
        return;
      }
      if (this.collectionHeroMediaKey === playbackKey && heroLayer.querySelector("video")) {
        if (heroLayer.classList.contains("is-active")) {
          this.setHeroTrailerActive(true, heroMedia);
        }
        return;
      }
      this.collectionHeroMediaKey = playbackKey;
      this.heroTrailerPlaybackState = null;
      this.setHeroTrailerActive(false, heroMedia);
      this.mountTrailerLayer(heroLayer, { kind: "video", url: videoUrl, muted: true }, () => {
        if (this.collectionHeroMediaKey === playbackKey) {
          this.setHeroTrailerActive(true, heroMedia);
        }
      });
    },
    // Android draws the expanded card from the enriched title, so it reuses the backdrop
    // the hero already loaded. The card markup still holds the catalog's artwork.
    syncExpandedPosterArtwork(node) {
      const backdrop = node.querySelector(".home-poster-expanded-backdrop[data-src]");
      // Android freezes the artwork of landscape cards.
      if (this.layoutMode !== "modern" || !backdrop || node.classList.contains("is-landscape")) {
        return;
      }
      const item = this.getNodeHeroSource(node);
      if (!item?.heroMetaEnriched) {
        return;
      }
      if (!node.classList.contains("has-landscape-artwork")) {
        backdrop.dataset.src = buildHeroBackdropSources(item)[0] || backdrop.dataset.src;
      }
      const logo = node.querySelector(".home-poster-expanded-logo");
      if (item.logo && item.logo !== logo?.dataset.src) {
        node.querySelector(".home-poster-expanded-brand").innerHTML = buildExpandedPosterBrandMarkup(item);
      }
    },
    ensureExpandedPosterLayers(node) {
      const frame = node?.querySelector?.(".home-poster-frame");
      const doc = node?.ownerDocument || globalThis.document;
      if (!frame || typeof doc?.createElement !== "function") {
        return;
      }
      let backdrop = frame.querySelector(".home-poster-expanded-backdrop");
      if (!backdrop) {
        const expandedVisualSrc = firstNonEmpty(node.dataset?.backdropSrc, node.dataset?.posterSrc);
        if (expandedVisualSrc) {
          backdrop = doc.createElement("img");
          backdrop.className = "home-poster-expanded-backdrop";
          backdrop.dataset.src = expandedVisualSrc;
          backdrop.setAttribute("decoding", "async");
          backdrop.setAttribute("loading", "lazy");
          backdrop.setAttribute("alt", "");
          backdrop.setAttribute("aria-hidden", "true");
        } else {
          backdrop = doc.createElement("div");
          backdrop.className = "home-poster-expanded-backdrop placeholder";
          backdrop.setAttribute("aria-hidden", "true");
        }
        const poster = frame.querySelector(".content-poster");
        frame.insertBefore(backdrop, poster ? poster.nextSibling : frame.firstChild);
      }
      let trailerLayer = frame.querySelector(".home-poster-trailer-layer");
      if (!trailerLayer) {
        trailerLayer = doc.createElement("div");
        trailerLayer.className = "home-poster-trailer-layer";
        frame.insertBefore(trailerLayer, backdrop.nextSibling);
      }
      if (!frame.querySelector(".home-poster-expanded-gradient")) {
        const gradient = doc.createElement("div");
        gradient.className = "home-poster-expanded-gradient";
        frame.insertBefore(gradient, trailerLayer.nextSibling);
      }
      if (!frame.querySelector(".home-poster-expanded-brand")) {
        const brand = doc.createElement("div");
        brand.className = "home-poster-expanded-brand";
        brand.innerHTML = buildExpandedPosterBrandMarkup({
          name: node.dataset?.itemTitle || "Untitled",
          logo: node.dataset?.logoSrc || ""
        });
        const landscapeCopy = frame.querySelector(".home-poster-landscape-copy");
        frame.insertBefore(brand, landscapeCopy || null);
      }
    },
    hydrateFocusedPosterAssets(node, { defer = false } = {}) {
      if (!this.isExpandablePosterNode(node)) {
        return;
      }
      const hydrate = () => {
        this.ensureExpandedPosterLayers?.(node);
        this.syncExpandedPosterArtwork(node);
        const backdrop = node.querySelector(".home-poster-expanded-backdrop");
        if (backdrop?.tagName === "IMG") {
          const src = String(backdrop.dataset.src || backdrop.getAttribute("src") || "").trim();
          const markBackdropReady = () => {
            if (node.isConnected) {
              node.classList.add("is-expanded-backdrop-ready");
            }
            backdrop.dataset.loadState = "ready";
          };
          const markBackdropPending = () => {
            node.classList.remove("is-expanded-backdrop-ready");
            backdrop.dataset.loadState = src ? "pending" : "";
          };
          if (src && !backdrop.getAttribute("src")) {
            backdrop.setAttribute("src", src);
          }
          if (backdrop.complete && Number(backdrop.naturalWidth || 0) > 0) {
            markBackdropReady();
          } else if (src) {
            markBackdropPending();
            if (backdrop.dataset.loadBound !== "true") {
              backdrop.dataset.loadBound = "true";
              backdrop.addEventListener(
                "load",
                () => {
                  markBackdropReady();
                },
                { once: true }
              );
              backdrop.addEventListener(
                "error",
                () => {
                  if (node.isConnected) {
                    node.classList.remove("is-expanded-backdrop-ready");
                  }
                  // Android retries failed expanded artwork with the original poster.
                  const posterSrc = node.querySelector("img.content-poster")?.getAttribute("src");
                  if (posterSrc && posterSrc !== backdrop.getAttribute("src")) {
                    backdrop.setAttribute("src", posterSrc);
                    return;
                  }
                  backdrop.dataset.loadState = "error";
                  backdrop.dataset.loadBound = "false";
                },
                { once: true }
              );
            }
          } else {
            markBackdropPending();
          }
          backdrop.removeAttribute("data-src");
        } else {
          node.classList.remove("is-expanded-backdrop-ready");
        }
        const logo = node.querySelector(".home-poster-expanded-logo[data-src]");
        if (logo) {
          const src = String(logo.dataset.src || "").trim();
          if (src && !logo.getAttribute("src")) {
            logo.setAttribute("src", src);
          }
          logo.removeAttribute("data-src");
        }
      };
      if (!defer) {
        hydrate();
        return;
      }
      const run = () => {
        if (!node.isConnected || !node.classList.contains("is-expanded")) {
          return;
        }
        hydrate();
      };
      if (typeof requestIdleCallback === "function") {
        requestIdleCallback(run, { timeout: 400 });
      } else {
        setTimeout(run, 0);
      }
    },
    promotePosterCardAssets(node, { includeNeighbors = false } = {}) {
      const promoteCard = (card, isPrimary = false) => {
        if (!this.isExpandablePosterNode(card)) {
          return;
        }
        const poster = card.querySelector(".content-poster");
        if (poster instanceof HTMLImageElement) {
          poster.loading = "eager";
          poster.decoding = "async";
          if (isPrimary) {
            try {
              poster.fetchPriority = "high";
            } catch (_) {}
          }
        }
        if (isPrimary) {
          this.hydrateFocusedPosterAssets(card);
        }
      };

      promoteCard(node, true);
      if (!includeNeighbors) {
        return;
      }
      const siblings = Array.from(node?.closest(".home-track")?.querySelectorAll(".home-poster-card") || []);
      const index = siblings.indexOf(node);
      [siblings[index - 1], siblings[index + 1]].forEach((sibling) => {
        if (sibling) {
          promoteCard(sibling, false);
        }
      });
    },
    cancelTrailerLayerCleanup(container) {
      if (!container) {
        return;
      }
      const pendingCleanup = this.homeTrailerLayerCleanupTimers?.get?.(container);
      if (!pendingCleanup) {
        return;
      }
      if (pendingCleanup.idleId) {
        globalThis.cancelIdleCallback?.(pendingCleanup.idleId);
      }
      if (pendingCleanup.timeoutId) {
        clearTimeout(pendingCleanup.timeoutId);
      }
      this.homeTrailerLayerCleanupTimers.delete(container);
    },
    clearTrailerLayer(container) {
      if (!container) {
        return;
      }
      this.homeTrailerHandoff = null;
      const pendingCleanup = this.homeTrailerLayerCleanupTimers?.get?.(container);
      const pendingHide = this.homeTrailerLayerHideTimers?.get?.(container);
      // Home mounts an empty trailer layer for every poster. Leaving Home used
      // to traverse and clear all of those no-op nodes synchronously, which is
      // avoidable on constrained TV runtimes. Keep handling active, populated,
      // and scheduled layers so trailer teardown semantics remain unchanged.
      if (!container.classList.contains("is-active") && !container.firstElementChild && !pendingCleanup) {
        this.mountedHomeTrailerLayers?.delete(container);
        return;
      }
      if (pendingHide) {
        clearTimeout(pendingHide);
        this.homeTrailerLayerHideTimers.delete(container);
      }
      this.cancelTrailerLayerCleanup(container);
      this.pauseTrailerLayer(container);
      const activeFrame = container.querySelector("iframe");
      if (activeFrame) {
        this.homeTrailerFrameCleanup?.get(activeFrame)?.();
        this.homeTrailerFrameCleanup?.delete(activeFrame);
        try {
          activeFrame.remove?.();
        } catch (_) {}
        try {
          activeFrame.src = "about:blank";
        } catch (_) {}
        try {
          activeFrame.removeAttribute("src");
        } catch (_) {}
      }
      const activeVideo = container.querySelector("video");
      if (activeVideo) {
        detachTrailerVideoSource(activeVideo);
        try {
          activeVideo.removeAttribute("src");
          activeVideo.load?.();
        } catch (_) {}
      }
      container.innerHTML = "";
      container.classList.remove("is-active", "is-trailer-layer-idle-hidden");
      this.mountedHomeTrailerLayers?.delete(container);
    },
    pauseTrailerLayer(container) {
      if (!container) {
        return;
      }
      const activeFrame = container.querySelector("iframe");
      if (activeFrame) {
        activeFrame.dataset.ambientTrailerPlaying = "false";
        try {
          activeFrame.contentWindow?.postMessage(
            {
              source: "nuvio-detail-trailer",
              type: "command",
              command: "pause",
              payload: {}
            },
            "*"
          );
        } catch (_) {}
      }
      const activeVideo = container.querySelector("video");
      if (activeVideo) {
        try {
          activeVideo.pause();
        } catch (_) {}
      }
    },
    scheduleTrailerLayerHide(container) {
      if (!container) {
        return;
      }
      this.homeTrailerLayerHideTimers ||= new WeakMap();
      const pendingHide = this.homeTrailerLayerHideTimers.get(container);
      if (pendingHide) {
        clearTimeout(pendingHide);
      }
      // The layer fades out for 480 ms. Hide it only after the fade, so the
      // visible transition is unchanged; keeping a transparent iframe in the
      // compositor for the whole navigation is what we avoid.
      const timer = setTimeout(() => {
        this.homeTrailerLayerHideTimers.delete(container);
        if (!container.isConnected || container.classList.contains("is-active")) {
          return;
        }
        container.classList.add("is-trailer-layer-idle-hidden");
      }, 520);
      this.homeTrailerLayerHideTimers.set(container, timer);
    },
    getHomeTrailerLayers(selector, { activeOnly = false } = {}) {
      if (this.mountedHomeTrailerLayers instanceof Set) {
        const layers = [];
        this.mountedHomeTrailerLayers.forEach((layer) => {
          if (!layer || layer.isConnected === false) {
            this.mountedHomeTrailerLayers.delete(layer);
            return;
          }
          if (activeOnly && !layer.classList?.contains?.("is-active")) {
            return;
          }
          layers.push(layer);
        });
        return layers;
      }
      if (
        typeof this.container?.getElementsByTagName === "function" &&
        this.container.getElementsByTagName("iframe").length === 0 &&
        this.container.getElementsByTagName("video").length === 0
      ) {
        return [];
      }
      return Array.from(this.container?.querySelectorAll?.(selector) || []);
    },
    pauseActiveTrailerLayersForNavigation() {
      const layers = this.getHomeTrailerLayers(".home-hero-trailer-layer.is-active, .home-poster-trailer-layer.is-active", {
        activeOnly: true
      });
      layers?.forEach((layer) => {
        this.pauseTrailerLayer(layer);
        layer.classList.remove("is-active");
        this.scheduleTrailerLayerHide(layer);
      });
    },
    scheduleTrailerLayerCleanup(container) {
      if (!container) {
        return;
      }
      this.homeTrailerLayerCleanupTimers ||= new WeakMap();
      const pendingCleanup = this.homeTrailerLayerCleanupTimers.get(container);
      // Home mounts an empty trailer layer per poster: arming a timer on those
      // would only run clearTrailerLayer on nothing after every focus move.
      if (!pendingCleanup && !container.classList.contains("is-active") && !container.firstElementChild) {
        return;
      }
      this.pauseTrailerLayer(container);
      container.classList.remove("is-active");
      this.scheduleTrailerLayerHide(container);
      // Never slide a pending deadline: every later focus move calls this
      // through collapseFocusedPoster, which used to keep the paused player
      // alive for the whole navigation.
      if (pendingCleanup) {
        return;
      }
      const cleanupState = { idleId: 0, timeoutId: 0, completed: false };
      const cleanup = () => {
        if (cleanupState.completed) {
          return;
        }
        cleanupState.completed = true;
        if (cleanupState.idleId) {
          globalThis.cancelIdleCallback?.(cleanupState.idleId);
        }
        if (cleanupState.timeoutId) {
          clearTimeout(cleanupState.timeoutId);
        }
        this.homeTrailerLayerCleanupTimers.delete(container);
        this.clearTrailerLayer(container);
      };
      const scheduledAt = performance.now();
      const getRemainingMs = () => {
        const now = performance.now();
        return getTrailerCleanupDelayMs(
          getTvRuntimePerformanceProfile(),
          now - scheduledAt,
          now - Number(this.homeTrailerFocusMovedAt || scheduledAt)
        );
      };
      const waitForCleanup = (delayMs) => {
        cleanupState.timeoutId = setTimeout(() => {
          cleanupState.timeoutId = 0;
          const remainingMs = getRemainingMs();
          if (remainingMs > 0) {
            waitForCleanup(remainingMs);
            return;
          }
          if (typeof globalThis.requestIdleCallback === "function") {
            cleanupState.idleId = globalThis.requestIdleCallback(cleanup, { timeout: 120 });
            return;
          }
          cleanup();
        }, delayMs);
      };
      waitForCleanup(getRemainingMs());
      this.homeTrailerLayerCleanupTimers.set(container, cleanupState);
    },
    refreshPendingHomeTrailerCleanup() {
      this.homeTrailerFocusMovedAt = performance.now();
      const layers = this.getHomeTrailerLayers(".home-poster-trailer-layer, .home-hero-trailer-layer");
      // A YouTube iframe that is still loading its player is pure boot work on the
      // app's thread: 2.4 s of long tasks on a 2025 OLED, far more on slow sets.
      // Once the user moves on nothing visible is lost by dropping it, on any TV.
      layers?.forEach((layer) => {
        const frame = layer.querySelector("iframe");
        if (!frame || frame.dataset.trailerRevealed === "true" || frame.dataset.trailerBootDrop === "true") {
          return;
        }
        frame.dataset.trailerBootDrop = "true";
        // Once the player has started, the boot work is spent and removing the
        // iframe is the long task: pause it and leave it to the cleanup below,
        // or the row freezes before its slide paints a frame (#2525).
        if (frame.dataset.trailerPlayerReady === "true") {
          this.scheduleTrailerLayerCleanup(layer);
          return;
        }
        // After the focus frame, not inside the key handler.
        setTimeout(() => {
          if (frame.isConnected !== false && layer.querySelector("iframe") === frame && frame.dataset.trailerRevealed !== "true") {
            this.cancelTrailerLayerCleanup?.(layer);
            this.clearTrailerLayer(layer);
          }
        }, 0);
      });
      if (!this.shouldUseImmediateFocusScroll()) {
        return;
      }
      layers?.forEach((layer) => {
        // Never re-arm a pending cleanup: each later key would postpone it and
        // keep the paused player alive for the whole navigation.
        if (this.homeTrailerLayerCleanupTimers?.has?.(layer)) {
          return;
        }
        if (layer.querySelector("iframe, video")) {
          this.scheduleTrailerLayerCleanup(layer);
        }
      });
    },
    clearHomeTrailerLayers() {
      const layers = this.getHomeTrailerLayers(".home-poster-trailer-layer, .home-hero-trailer-layer");
      layers?.forEach((layer) => this.clearTrailerLayer(layer));
      this.mountedHomeTrailerLayers?.clear();
      this.endedHeroTrailerKey = "";
    },
    // Android stopHeroTrailer: Back ends a fullscreen hero trailer, which then stays off until focus moves.
    stopFullscreenHeroTrailer() {
      const heroLayer = this.container?.querySelector(".home-modern-fullscreen-backdrop .home-hero-trailer-layer.is-active");
      if (!heroLayer) {
        this.endedHeroTrailerKey = "";
        return false;
      }
      this.endedHeroTrailerKey = this.heroTrailerPlaybackState?.key || this.collectionHeroMediaKey || "";
      this.heroTrailerPlaybackState = null;
      this.collectionHeroMediaKey = "";
      this.homeTrailerHandoff = null;
      this.cancelFocusedPosterFlow();
      this.scheduleTrailerLayerCleanup(heroLayer);
      this.setHeroTrailerActive(false);
      return true;
    },
    setHeroTrailerActive(active = false, heroMedia = null) {
      const isActive = Boolean(active);
      const media = heroMedia || this.container?.querySelector(".home-modern-hero-media");
      media?.classList.toggle("trailer-active", isActive);
      this.container?.querySelector(".home-modern-stage")?.classList.toggle("is-hero-trailer-active", isActive);
      if (isActive) {
        const heroLayer = this.container?.querySelector(".home-hero-trailer-layer");
        if (heroLayer) {
          const pendingHide = this.homeTrailerLayerHideTimers?.get?.(heroLayer);
          if (pendingHide) {
            clearTimeout(pendingHide);
            this.homeTrailerLayerHideTimers.delete(heroLayer);
          }
          heroLayer.classList.remove("is-trailer-layer-idle-hidden");
        }
      }
    },
    restorePersistentHeroTrailer(node, options = {}) {
      if (!this.isExpandablePosterNode(node)) {
        return false;
      }
      const shouldExpand = Boolean(options?.shouldExpand);
      const shouldPreviewTrailer = Boolean(options?.shouldPreviewTrailer);
      const trailerTarget = String(options?.trailerTarget || "hero_media").toLowerCase();
      const flowKey = String(options?.flowKey || this.getFocusedPosterFlowKey(node) || "");
      if (shouldExpand) {
        this.expandFocusedPoster(node);
      }
      if (!shouldPreviewTrailer || !["hero_media", "hero_media_no_expand"].includes(trailerTarget) || !flowKey) {
        return false;
      }
      const cachedState = this.heroTrailerPlaybackState;
      if (!cachedState?.source || String(cachedState.key || "") !== flowKey) {
        return false;
      }
      const heroLayer = this.container?.querySelector(".home-hero-trailer-layer");
      const heroMedia = this.container?.querySelector(".home-modern-hero-media");
      if (!heroLayer || !heroMedia) {
        return false;
      }
      this.setHeroTrailerActive(false, heroMedia);
      this.mountTrailerLayer(heroLayer, cachedState.source, () => {
        if (node.classList.contains("focused") && String(this.getFocusedPosterFlowKey(node) || "") === flowKey) {
          this.setHeroTrailerActive(true, heroMedia);
        }
      });
      return true;
    },
    getFocusedPosterFlowConfig(prefs = this.layoutPrefs || {}) {
      if (this.layoutMode === "classic") {
        // Android ContentCard: Classic expands the focused poster and plays its trailer inside it.
        const shouldExpand = Boolean(prefs.focusedPosterBackdropExpandEnabled);
        return {
          shouldExpand,
          shouldPreviewTrailer:
            shouldExpand && Boolean(prefs.focusedPosterBackdropTrailerEnabled) && !this.shouldSuppressAutomaticTrailerPlayback(),
          trailerTarget: "expanded_card"
        };
      }
      const useLandscapePosters = Boolean(prefs.modernLandscapePostersEnabled);
      const expandSettingEnabled = Boolean(prefs.focusedPosterBackdropExpandEnabled);
      const storedTrailerTarget = String(prefs.focusedPosterBackdropTrailerPlaybackTarget || "hero_media").toLowerCase();
      const requestedTrailerTarget = ["expanded_card", "hero_media_no_expand"].includes(storedTrailerTarget)
        ? storedTrailerTarget
        : "hero_media";
      const trailerEnabled = Boolean(prefs.focusedPosterBackdropTrailerEnabled) && !this.shouldSuppressAutomaticTrailerPlayback();
      const shouldPreviewTrailer = trailerEnabled && (useLandscapePosters || expandSettingEnabled);
      const landscapeExpandedCardMode = useLandscapePosters && shouldPreviewTrailer && requestedTrailerTarget === "expanded_card";
      const suppressCardExpansionForHeroTrailer = shouldPreviewTrailer && requestedTrailerTarget === "hero_media_no_expand";
      const shouldExpand =
        !suppressCardExpansionForHeroTrailer && ((expandSettingEnabled && !useLandscapePosters) || landscapeExpandedCardMode);
      return {
        shouldExpand,
        shouldPreviewTrailer,
        trailerTarget: shouldExpand ? requestedTrailerTarget : "hero_media"
      };
    }
  };
}
