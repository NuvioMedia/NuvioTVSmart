import * as internals from "./homeScreenContext.js";
import {
  rescaleHomeArtwork,
  releaseHomeArtwork,
  shouldRescaleHomeArtwork,
  getHomeArtworkObjectFit,
  isRescalableArtworkFit
} from "../../images/tvPosterRescaler.js";
import { getTvArtworkPixelRatio } from "../../../platform/tvRuntimePerformance.js";
import { getArtworkEvictIdleMs, getArtworkEvictMarginPx, getDeviceMemoryGb } from "../../../platform/tvPerformancePolicy.js";
import { TraktSettingsStore, SimklRewatchMode } from "../../../data/local/traktSettingsStore.js";
import { SimklAuthService } from "../../../data/repository/simklAuthService.js";
import { SimklSyncService } from "../../../data/repository/simklSyncService.js";
import { applyRewatchRunPositions } from "./continueWatchingRewatchRuns.js";
import { isLiveContinueWatchingItem } from "./liveContinueWatching.js";

function getUiLayoutScale() {
  return Number(globalThis.__NUVIO_WEBOS_UI_PLANE__?.scale) || 1;
}

function scaleUiPx(value) {
  return Number(value) * getUiLayoutScale();
}

export function createHomeScreenMethods24() {
  const HOME_BOUNDED_HYDRATION_PACE_QUIET_MS = 230;
  const HOME_ACTIVE_STEPPING_QUIET_MS = 1450;
  const PENDING_ARTWORK_SELECTOR = ".content-poster[data-src], .home-poster-landscape-logo[data-src], .home-continue-bg[data-src]";
  const hasNearbyPendingArtwork = (anchorNode) => {
    if (!anchorNode) {
      return false;
    }
    if (anchorNode.querySelector?.(PENDING_ARTWORK_SELECTOR)) {
      return true;
    }
    let next = anchorNode.nextElementSibling;
    for (let step = 0; step < 4 && next; step += 1, next = next.nextElementSibling) {
      if (next.querySelector?.(PENDING_ARTWORK_SELECTOR)) {
        return true;
      }
    }
    let prev = anchorNode.previousElementSibling;
    for (let step = 0; step < 2 && prev; step += 1, prev = prev.previousElementSibling) {
      if (prev.querySelector?.(PENDING_ARTWORK_SELECTOR)) {
        return true;
      }
    }
    return false;
  };
  const imageRequests = new WeakMap();
  // A rate-limited or briefly unavailable image host fails a whole row at once.
  // Nothing asked for those cards again, so they stayed blank until evicted.
  const ARTWORK_RETRY_DELAYS_MS = [4000, 15000, 45000];
  const artworkRetries = new WeakMap();
  const clearArtworkRetry = (image) => {
    const retry = artworkRetries.get(image);
    if (retry) {
      clearTimeout(retry.timer);
      retry.timer = null;
      retry.attempts = 0;
    }
  };
  const {
    MODERN_HOME_CONSTANTS,
    HOME_LAZY_IMAGE_LIFECYCLE_SELECTOR,
    HOME_LAZY_IMAGE_ROW_SELECTOR,
    HOME_LEGACY_LAZY_HYDRATION_DEBOUNCE_MS,
    HOME_LEGACY_LAZY_HYDRATION_MAX_PER_FRAME,
    Router,
    getTvRuntimePerformanceProfile,
    isSeriesTypeForContinueWatching,
    isCompletedForContinueWatching,
    episodeKey,
    episodeSortKey,
    watchedItemIdentityValues,
    buildNextUpSeedFromWatchedItem
  } = internals;

  return {
    shouldUseBoundedHomeImageHydration() {
      // Keep image prefetch bounded on TV independently of the animated scroll policy.
      return Boolean(this.isPerformanceConstrained() || getTvRuntimePerformanceProfile().isTvRuntime);
    },
    scheduleHomeLazyImageHydration(
      anchorNode = null,
      {
        refreshIndex = false,
        deferUntilVerticalSettle = false,
        focusedRowOnly = false,
        includeNeighborRows = false,
        viewportChanged = false
      } = {}
    ) {
      // Opening the sidebar must not start artwork work behind the open menu.
      // Keep the pending index/full-scan request so rows mounted meanwhile are
      // hydrated as soon as focus returns to the Home content.
      if (typeof this.isSidebarFocusActive === "function" && this.isSidebarFocusActive()) {
        if (!(anchorNode instanceof HTMLElement) || viewportChanged) {
          this.homeLazyImageHydrationNeedsFullScan = true;
        }
        if (refreshIndex) {
          this.homeLazyImageHydrationNeedsIndexRefresh = true;
        }
        return;
      }
      const anchorRow = anchorNode instanceof HTMLElement ? anchorNode.closest(HOME_LAZY_IMAGE_ROW_SELECTOR) : null;
      const legacyFocusedRowPass = Boolean(this.isLegacyTvRuntime() && focusedRowOnly && anchorRow instanceof HTMLElement);
      if (legacyFocusedRowPass) {
        if (this.homeLazyImageNeighborTimer) {
          clearTimeout(this.homeLazyImageNeighborTimer);
        }
        this.homeLazyImageNeighborTimer = setTimeout(() => {
          this.homeLazyImageNeighborTimer = null;
          this.scheduleHomeLazyImageHydration(this.getCurrentFocusedNode(), {
            includeNeighborRows: true
          });
        }, HOME_LEGACY_LAZY_HYDRATION_DEBOUNCE_MS);
      }
      if (
        anchorRow instanceof HTMLElement &&
        anchorRow === this.lastHomeLazyImageHydrationAnchorRow &&
        !refreshIndex &&
        !this.homeLazyImageHydrationNeedsFullScan &&
        !this.homeLazyImageHydrationNeedsIndexRefresh &&
        !this.homeLazyImageHydrationRaf &&
        !includeNeighborRows &&
        !viewportChanged &&
        !(this.shouldUseBoundedHomeImageHydration() && hasNearbyPendingArtwork(anchorNode))
      ) {
        // Avoid scheduling another animation-frame callback until the DOM,
        // viewport, or focused image changes. Smart-TV bounded hydration may
        // leave a later horizontal target pending, so that target is allowed to
        // request a second pass.
        return;
      }
      if (anchorNode instanceof HTMLElement) {
        this.pendingHomeLazyImageAnchor = anchorNode;
      } else {
        this.homeLazyImageHydrationNeedsFullScan = true;
      }
      // A viewport scroll reveals rows other than the anchored/focused one;
      // the next pass must scan every unparked row, not only the focused track.
      if (viewportChanged) {
        this.homeLazyImageHydrationNeedsFullScan = true;
      }
      this.pendingHomeLazyImageFocusedRowOnly = legacyFocusedRowPass;
      this.pendingHomeLazyImageIncludeNeighborRows = Boolean(includeNeighborRows || (this.isLegacyTvRuntime() && !legacyFocusedRowPass));
      if (refreshIndex) {
        this.homeLazyImageHydrationNeedsIndexRefresh = true;
      }
      if (!legacyFocusedRowPass && (includeNeighborRows || !(anchorRow instanceof HTMLElement))) {
        if (this.homeLazyImageNeighborTimer) {
          clearTimeout(this.homeLazyImageNeighborTimer);
          this.homeLazyImageNeighborTimer = null;
        }
      }
      // Bounded TV hydration must wait for the vertical camera to settle on
      // every TV generation. On animated webOS the focus path used to start
      // poster decodes while the spring was still running, which is the same
      // decode burst the immediate-scroll policy already avoided.
      if (deferUntilVerticalSettle && !legacyFocusedRowPass && this.shouldUseBoundedHomeImageHydration() && this.layoutMode === "modern") {
        this.pendingHomeLazyImageSettleRefreshIndex = Boolean(this.pendingHomeLazyImageSettleRefreshIndex || refreshIndex);
        this.pendingHomeLazyImageSettleViewportChanged = Boolean(this.pendingHomeLazyImageSettleViewportChanged || viewportChanged);
        if (this.homeLazyImageHydrationSettleTimer) {
          clearTimeout(this.homeLazyImageHydrationSettleTimer);
        }
        const target = anchorNode instanceof HTMLElement ? anchorNode : null;
        const targetTrack = target?.closest?.(".home-track, .home-grid-track") || null;
        const lastInputAt = Number(this.lastHomeInputAt || 0);
        const paceQuietRemainingMs =
          this.shouldUseBoundedHomeImageHydration() && lastInputAt > 0
            ? Math.max(0, HOME_BOUNDED_HYDRATION_PACE_QUIET_MS - (Date.now() - lastInputAt))
            : 0;
        const hydrationDelayMs = Math.max(
          this.shouldUseImmediateFocusScroll()
            ? MODERN_HOME_CONSTANTS.smartTvLazyHydrationDebounceMs
            : MODERN_HOME_CONSTANTS.verticalScrollSettlePollMs,
          paceQuietRemainingMs
        );
        const retryAfterVerticalSettle = () => {
          this.homeLazyImageHydrationSettleTimer = null;
          const retryLastInputAt = Number(this.lastHomeInputAt || 0);
          const retryPaceRemainingMs =
            this.shouldUseBoundedHomeImageHydration() && retryLastInputAt > 0
              ? HOME_BOUNDED_HYDRATION_PACE_QUIET_MS - (Date.now() - retryLastInputAt)
              : 0;
          if (
            retryPaceRemainingMs > 0 ||
            (targetTrack && this.isScrollAnimationActive?.(targetTrack, "x")) ||
            this.isModernHydrationScrollActive() ||
            this.container?.querySelector?.(".is-camera-scrolling")
          ) {
            this.homeLazyImageHydrationSettleTimer = setTimeout(
              retryAfterVerticalSettle,
              Math.max(MODERN_HOME_CONSTANTS.verticalScrollSettlePollMs, retryPaceRemainingMs)
            );
            return;
          }
          const settledRefreshIndex = Boolean(this.pendingHomeLazyImageSettleRefreshIndex);
          const settledViewportChanged = Boolean(this.pendingHomeLazyImageSettleViewportChanged);
          this.pendingHomeLazyImageSettleRefreshIndex = false;
          this.pendingHomeLazyImageSettleViewportChanged = false;
          this.scheduleHomeLazyImageHydration(target, {
            refreshIndex: settledRefreshIndex,
            viewportChanged: settledViewportChanged
          });
        };
        this.homeLazyImageHydrationSettleTimer = setTimeout(retryAfterVerticalSettle, hydrationDelayMs);
        return;
      }
      if (this.homeLazyImageHydrationSettleTimer) {
        clearTimeout(this.homeLazyImageHydrationSettleTimer);
        this.homeLazyImageHydrationSettleTimer = null;
      }
      if (this.pendingHomeLazyImageSettleRefreshIndex) {
        this.homeLazyImageHydrationNeedsIndexRefresh = true;
      }
      this.pendingHomeLazyImageSettleRefreshIndex = false;
      this.pendingHomeLazyImageSettleViewportChanged = false;
      if (this.modernVerticalFastScrollState) {
        return;
      }
      if (this.homeLazyImageHydrationRaf) {
        return;
      }
      this.homeLazyImageHydrationRaf = requestAnimationFrame(() => {
        this.homeLazyImageHydrationRaf = 0;
        const anchor = this.pendingHomeLazyImageAnchor || this.getCurrentFocusedNode();
        this.pendingHomeLazyImageAnchor = null;
        const forceFullScan = Boolean(this.homeLazyImageHydrationNeedsFullScan);
        this.homeLazyImageHydrationNeedsFullScan = false;
        const shouldRefreshIndex = Boolean(this.homeLazyImageHydrationNeedsIndexRefresh);
        this.homeLazyImageHydrationNeedsIndexRefresh = false;
        const onlyFocusedRow = Boolean(this.pendingHomeLazyImageFocusedRowOnly);
        this.pendingHomeLazyImageFocusedRowOnly = false;
        const includeNeighbors = Boolean(this.pendingHomeLazyImageIncludeNeighborRows);
        this.pendingHomeLazyImageIncludeNeighborRows = false;
        this.hydrateHomeLazyImages(anchor, {
          forceFullScan,
          refreshIndex: shouldRefreshIndex,
          focusedRowOnly: onlyFocusedRow,
          includeNeighborRows: includeNeighbors
        });
      });
    },
    scheduleMovingRowArtwork() {
      if (this.homeMovingRowArtworkRaf) {
        return;
      }
      this.homeMovingRowArtworkRaf = requestAnimationFrame(() => {
        this.homeMovingRowArtworkRaf = 0;
        const anchor = this.getCurrentFocusedNode();
        const row = anchor?.closest?.(HOME_LAZY_IMAGE_ROW_SELECTOR) || null;
        const entry = row && this.homeLazyImageHydrationIndex?.find((candidate) => candidate.row === row);
        if (!entry) {
          return;
        }
        // Cards appended during the hold are not indexed until the row settles.
        entry.images = Array.from(row.querySelectorAll(HOME_LAZY_IMAGE_LIFECYCLE_SELECTOR));
        if (row !== this.lastHomeLazyImageHydrationAnchorRow) {
          // The settled pass still owes the other rows their artwork.
          this.homeLazyImageHydrationNeedsFullScan = true;
        }
        this.hydrateHomeLazyImages(anchor, { focusedRowOnly: true });
      });
    },
    scheduleAppendedHomeCardHydration(track) {
      // Cards can be appended while a D-pad animation is still running. Keep
      // the index rebuild behind the same settle gate as the track scroll.
      const waitForScroll =
        this.shouldUseBoundedHomeImageHydration() &&
        Boolean(this.homeLazyImageHydrationSettleTimer || this.isScrollAnimationActive(track, "x") || this.isModernHydrationScrollActive());
      this.scheduleHomeLazyImageHydration(waitForScroll ? this.getCurrentFocusedNode() : null, {
        refreshIndex: true,
        viewportChanged: waitForScroll,
        deferUntilVerticalSettle: waitForScroll
      });
    },
    buildHomeLazyImageHydrationIndex() {
      if (!this.container) {
        this.homeLazyImageHydrationIndex = null;
        this.homeLazyImageEntriesByRow = null;
        this.homeLazyImageEntriesIndexRef = null;
        this.hydratedHomeLazyRows = null;
        return [];
      }
      const imagesByRow = new Map();
      const hydratedRows = new Set();
      // Index by lifecycle, not by pending state. An image that has already
      // loaded is exactly the one eviction needs to find, so selecting only
      // [data-src] here would drop every poster the moment it painted.
      Array.from(this.container.querySelectorAll(HOME_LAZY_IMAGE_LIFECYCLE_SELECTOR)).forEach((image) => {
        const row = image.closest(HOME_LAZY_IMAGE_ROW_SELECTOR);
        let rowImages = imagesByRow.get(row);
        if (!rowImages) {
          rowImages = [];
          imagesByRow.set(row, rowImages);
        }
        rowImages.push(image);
        if (
          row instanceof HTMLElement &&
          !image.dataset?.src &&
          Boolean(String(image.getAttribute?.("src") || "").trim() || String(image.dataset?.originalSrc || "").trim())
        ) {
          hydratedRows.add(row);
        }
      });
      const index = [];
      const entriesByRow = new Map();
      imagesByRow.forEach((images, row) => {
        const entry = { row, images };
        index.push(entry);
        if (row instanceof HTMLElement) {
          entriesByRow.set(row, entry);
        }
      });
      this.homeLazyImageHydrationIndex = index;
      this.homeLazyImageEntriesByRow = entriesByRow;
      this.homeLazyImageEntriesIndexRef = index;
      this.hydratedHomeLazyRows = hydratedRows;
      return index;
    },
    hydrateHomeLazyImages(
      anchorNode = null,
      { forceFullScan = false, refreshIndex = false, focusedRowOnly = false, includeNeighborRows = false } = {}
    ) {
      if (!this.container) {
        return;
      }
      // A frame may already be queued when the sidebar takes focus. Drop it
      // here as well, so the menu does not inherit the Home hydration burst,
      // and keep the pass pending for when the sidebar closes.
      if (typeof this.isSidebarFocusActive === "function" && this.isSidebarFocusActive()) {
        if (this.homeLazyImageQuietPrefetchTimer) {
          clearTimeout(this.homeLazyImageQuietPrefetchTimer);
          this.homeLazyImageQuietPrefetchTimer = null;
        }
        this.homeLazyImageHydrationNeedsFullScan = true;
        if (refreshIndex) {
          this.homeLazyImageHydrationNeedsIndexRefresh = true;
        }
        return;
      }
      const anchorRow = anchorNode?.closest?.(HOME_LAZY_IMAGE_ROW_SELECTOR) || null;
      const useBoundedTvHydration = this.shouldUseBoundedHomeImageHydration();
      const sameAnchorRow = anchorRow instanceof HTMLElement && anchorRow === this.lastHomeLazyImageHydrationAnchorRow;
      if (!forceFullScan && !refreshIndex && sameAnchorRow && !useBoundedTvHydration) {
        // The first pass for a focused row hydrates every image in that row. On
        // subsequent horizontal moves, the viewport geometry for every other row
        // is unchanged, so rescanning and measuring all distant lazy images only
        // repeats work on the D-pad hot path.
        return;
      }
      this.lastHomeLazyImageHydrationAnchorRow = anchorRow;
      const imageRows =
        refreshIndex || !Array.isArray(this.homeLazyImageHydrationIndex)
          ? this.buildHomeLazyImageHydrationIndex()
          : this.homeLazyImageHydrationIndex;
      if (!imageRows.length) {
        return;
      }
      const isHorizontalOnlyPass = Boolean(
        sameAnchorRow && useBoundedTvHydration && !forceFullScan && !refreshIndex && !includeNeighborRows
      );
      const candidateRows = [];
      imageRows.forEach((entry) => {
        const { row } = entry;
        if (row instanceof HTMLElement && !row.isConnected) {
          return;
        }
        const isFocusedRow = Boolean(anchorRow && row === anchorRow);
        if (focusedRowOnly && anchorRow && !isFocusedRow) {
          return;
        }
        if (isHorizontalOnlyPass && !isFocusedRow) {
          return;
        }
        // Parked rows are offscreen and hidden by homeRowWindow; skip them
        // before scanning their images or measuring bounding rects.
        if (!isFocusedRow && row?.classList?.contains?.("home-row-parked")) {
          return;
        }
        // Keep every image the row still owns so eviction can hand its artwork
        // back later. Only detached nodes leave the index; avoid allocating
        // intermediate arrays when nothing is disconnected or pending.
        const rawImages = entry.images;
        let hasDisconnected = false;
        let pendingImages = null;
        for (let i = 0; i < rawImages.length; i += 1) {
          const image = rawImages[i];
          if (!image.isConnected) {
            hasDisconnected = true;
            continue;
          }
          if (image.dataset.src) {
            if (!pendingImages) {
              pendingImages = [];
            }
            pendingImages.push(image);
          }
        }
        if (hasDisconnected) {
          entry.images = rawImages.filter((image) => image.isConnected);
        }
        if (!pendingImages) {
          return;
        }
        candidateRows.push({ row, isFocusedRow, images: pendingImages });
      });
      if (!candidateRows.length) {
        if (!isHorizontalOnlyPass && getTvRuntimePerformanceProfile().isTvRuntime && Router.getCurrent() === "home") {
          this.scheduleHomeLazyImageEviction(anchorNode);
        }
        return;
      }
      const viewport =
        this.container.querySelector(".home-modern-rows-viewport") || this.container.querySelector(".home-main") || this.container;
      const viewportRect = viewport.getBoundingClientRect();
      const screenHeight = Number(globalThis.innerHeight || globalThis.document?.documentElement?.clientHeight || 0);
      const screenWidth = Number(globalThis.innerWidth || globalThis.document?.documentElement?.clientWidth || 0);
      const visibleRect =
        useBoundedTvHydration && screenHeight > 0 && screenWidth > 0
          ? {
              top: Math.max(0, viewportRect.top),
              bottom: Math.min(screenHeight, viewportRect.bottom),
              left: Math.max(0, viewportRect.left),
              right: Math.min(screenWidth, viewportRect.right)
            }
          : viewportRect;
      const constrained = this.isPerformanceConstrained();
      const lastInputAt = Number(this.lastHomeInputAt || 0);
      const isActiveDpadStepping = Boolean(
        useBoundedTvHydration && !includeNeighborRows && lastInputAt > 0 && Date.now() - lastInputAt < HOME_ACTIVE_STEPPING_QUIET_MS
      );
      if (includeNeighborRows && this.homeLazyImageQuietPrefetchTimer) {
        clearTimeout(this.homeLazyImageQuietPrefetchTimer);
        this.homeLazyImageQuietPrefetchTimer = null;
      }
      // Android prefetches the visible window plus a small row/card neighborhood.
      // Keep the browser's DOM-mounted rows from turning every vertical focus
      // move into a burst of eager image requests. During active D-pad stepping
      // on TV, prefetch 2+ horizontal focused-row cards and next-row edges into
      // workers (offscreen completions wait in RAM until rest) and defer full
      // neighbor rows until input rests for 1450ms.
      const layoutScale = getUiLayoutScale();
      const verticalMargin = Math.round(
        (isActiveDpadStepping ? 180 : useBoundedTvHydration ? 540 : constrained ? 720 : 1200) * layoutScale
      );
      const horizontalMargin = Math.round(
        (isActiveDpadStepping ? 260 : useBoundedTvHydration ? 480 : constrained ? 640 : 1000) * layoutScale
      );
      const focusedRow = Boolean(anchorRow && anchorRow === anchorNode?.closest?.(HOME_LAZY_IMAGE_ROW_SELECTOR));
      // While D-pad input is still arriving on a constrained TV, keep the
      // focused-row prefetch to the same small neighborhood as other rows
      // instead of reading the anchor width and queueing artwork for cards the
      // viewer is scrolling past. The settled pass below restores the wider
      // prefetch once input rests.
      const focusedRowMargin =
        focusedRow && !(constrained && isActiveDpadStepping)
          ? Math.max(Math.round(540 * layoutScale), Math.round(Number(anchorNode?.offsetWidth || 248) * 2.2))
          : horizontalMargin;
      const pendingLoads = [];
      candidateRows.forEach(({ row, isFocusedRow, images }) => {
        // Android's LazyRow loads the visible cards plus a small prefetch
        // neighborhood, not every item in the focused row. Keep the same
        // bounded behavior on Smart-TV runtimes; older/browser fallback paths
        // retain the full focused-row hydration for compatibility.
        const shouldHydrateFocusedRowImmediately = isFocusedRow && !useBoundedTvHydration;
        if (!shouldHydrateFocusedRowImmediately && row instanceof HTMLElement) {
          const rowRect = row.getBoundingClientRect();
          const isRowNearViewport =
            rowRect.bottom >= visibleRect.top - verticalMargin && rowRect.top <= visibleRect.bottom + verticalMargin;
          if (!isRowNearViewport) {
            return;
          }
        }
        const canRescale = !this.isLegacyTvRuntime() && shouldRescaleHomeArtwork();
        const isHorizontalTrackRow = Boolean(
          row instanceof HTMLElement && row.querySelector?.(".home-track") && !row.querySelector?.(".home-grid-track")
        );
        let passedLeftEdge = false;
        for (let index = 0; index < images.length; index += 1) {
          const image = images[index];
          if (!(image instanceof HTMLImageElement) || !image.isConnected) {
            continue;
          }
          const src = String(image.dataset.src || "").trim();
          if (!src) {
            image.removeAttribute("data-src");
            continue;
          }
          let rect = null;
          if (!shouldHydrateFocusedRowImmediately) {
            const imageHorizontalMargin = isFocusedRow ? focusedRowMargin : horizontalMargin;
            rect = image.getBoundingClientRect();
            const isVerticalNear = rect.bottom >= visibleRect.top - verticalMargin && rect.top <= visibleRect.bottom + verticalMargin;
            if (!isVerticalNear) {
              continue;
            }
            if (rect.right >= visibleRect.left - imageHorizontalMargin) {
              passedLeftEdge = true;
            } else if (useBoundedTvHydration && isHorizontalTrackRow) {
              // Keep skipped posters pending for reverse navigation without
              // putting them ahead of visible cards in the TV artwork queue.
              continue;
            }
            if (rect.left > visibleRect.right + imageHorizontalMargin) {
              if (isHorizontalTrackRow && passedLeftEdge) {
                break;
              }
              continue;
            }
          }
          // Pre-read rescaler geometry before any DOM attribute mutations so the
          // write pass below never interleaves reads and writes (layout thrashing).
          const isRescaleCandidate =
            canRescale && (image.classList.contains("content-poster") || image.classList.contains("home-continue-bg"));
          if (isRescaleCandidate && !rect) {
            rect = image.getBoundingClientRect();
          }
          const fit = isRescaleCandidate ? getHomeArtworkObjectFit(image) : null;
          // The app already decides when an image is close enough to load. Leaving
          // loading="lazy" here delegates that decision back to old TV browsers,
          // which can miscalculate visibility inside the nested modern-home viewport.
          const isFocusedImage = Boolean(
            anchorNode && (anchorNode === image || anchorNode.contains?.(image) || image.closest(".focusable") === anchorNode)
          );
          pendingLoads.push({
            image,
            src,
            row,
            isFocusedRow,
            isFocusedImage,
            priority: isFocusedImage ? 0 : isFocusedRow ? 1 : 2,
            rect,
            fit
          });
        }
      });
      // Complete geometry reads before changing image layout/loading state.
      if (this.isLegacyTvRuntime() || this.isPerformanceConstrained()) {
        this.commitHomeLazyImageSources(pendingLoads, anchorNode, anchorRow, visibleRect);
      } else {
        pendingLoads.forEach(({ image, src, row, priority, rect, fit }) => {
          this.assignHomeLazyImageSource(image, src, priority, { rect, fit, row });
        });
      }
      // Sweep on every pass. Rows drift out of reach as later catalogs mount,
      // not only when focus moves, so a row-change gate left artwork behind.
      // The sweep measures rows rather than images, which keeps it cheap enough
      // for the D-pad hot path.
      if (!isHorizontalOnlyPass && getTvRuntimePerformanceProfile().isTvRuntime && Router.getCurrent() === "home") {
        this.scheduleHomeLazyImageEviction(anchorNode);
      }
      if (isActiveDpadStepping) {
        if (this.homeLazyImageQuietPrefetchTimer) {
          clearTimeout(this.homeLazyImageQuietPrefetchTimer);
        }
        const scheduleQuietPrefetch = () => {
          const latestInputAt = Number(this.lastHomeInputAt || 0);
          const remainingQuietMs = latestInputAt > 0 ? Math.max(0, HOME_ACTIVE_STEPPING_QUIET_MS - (Date.now() - latestInputAt)) : 0;
          if (remainingQuietMs > 0) {
            this.homeLazyImageQuietPrefetchTimer = setTimeout(onQuietPrefetch, remainingQuietMs);
            return;
          }
          this.homeLazyImageQuietPrefetchTimer = null;
          if (!this.container || Router.getCurrent() !== "home") {
            return;
          }
          this.scheduleHomeLazyImageHydration(this.getCurrentFocusedNode?.() || anchorNode, {
            includeNeighborRows: true,
            viewportChanged: true
          });
        };
        const onQuietPrefetch = () => {
          this.homeLazyImageQuietPrefetchTimer = null;
          if (!this.container || Router.getCurrent() !== "home") {
            return;
          }
          scheduleQuietPrefetch();
        };
        const initialWaitMs = Math.max(50, HOME_ACTIVE_STEPPING_QUIET_MS - (Date.now() - lastInputAt));
        this.homeLazyImageQuietPrefetchTimer = setTimeout(onQuietPrefetch, initialWaitMs);
      }
    },
    trackHomeLazyImageRetry(image, src) {
      if (typeof image.addEventListener !== "function") {
        return;
      }
      const known = artworkRetries.get(image);
      if (known) {
        if (known.src !== src) {
          clearArtworkRetry(image);
          known.src = src;
        }
        return;
      }
      const retry = {
        src,
        attempts: 0,
        timer: null,
        fallbacks: String(image.dataset?.fallbackSrcs || "")
      };
      artworkRetries.set(image, retry);
      const route = Router.getCurrent();
      image.addEventListener("error", () => {
        if (retry.timer || retry.attempts >= ARTWORK_RETRY_DELAYS_MS.length) {
          return;
        }
        const delay = ARTWORK_RETRY_DELAYS_MS[retry.attempts];
        // Spread the retries so a rate-limited host does not get the same burst.
        retry.timer = setTimeout(
          () => {
            retry.timer = null;
            const failed = !image.getAttribute("src") || (image.complete && !image.naturalWidth);
            // A fallback may have loaded, or the card may already be queued again.
            if (!image.isConnected || image.dataset.src || !failed) {
              return;
            }
            retry.attempts += 1;
            imageRequests.delete(image);
            delete image.dataset.originalSrc;
            image.removeAttribute("src");
            if (image.dataset) {
              // The inline error handler consumed the queue on the failed load.
              image.dataset.fallbackSrcs = retry.fallbacks;
            }
            image.dataset.src = retry.src;
            if (this.container && Router.getCurrent() === route) {
              this.scheduleHomeLazyImageHydration(this.getCurrentFocusedNode?.() || null, { viewportChanged: true });
            }
          },
          delay + Math.random() * delay
        );
      });
    },
    retryFailedHomeArtwork(node = null) {
      if (!node || typeof node.querySelectorAll !== "function") {
        return false;
      }
      const selector = "img.content-poster, img.home-poster-landscape-logo, img.home-continue-bg";
      const images = [];
      if (node.matches?.(selector)) {
        images.push(node);
      }
      node.querySelectorAll?.(selector).forEach((image) => images.push(image));
      let retried = false;
      images.forEach((image) => {
        const retry = artworkRetries.get(image);
        if (!retry || image.dataset?.src || !image.classList?.contains?.("placeholder")) {
          return;
        }
        const src = image.getAttribute?.("src");
        const failed = !src || (image.complete && Number(image.naturalWidth || 0) === 0);
        if (!failed) {
          return;
        }
        clearArtworkRetry(image);
        if (image.dataset) {
          image.dataset.fallbackSrcs = retry.fallbacks;
          delete image.dataset.originalSrc;
          image.dataset.src = retry.src;
        }
        image.removeAttribute?.("src");
        retried = true;
      });
      return retried;
    },
    assignHomeLazyImageSource(image, src, priority = 2, premeasured = null) {
      this.trackHomeLazyImageRetry(image, src);
      // The app already decided this image is close enough to load, so stop
      // deferring to the browser's own lazy heuristic, and keep decoding async.
      image.loading = "eager";
      image.decoding = "async";
      image.removeAttribute("data-src");
      const hydratedRow = premeasured?.row || image.closest?.(HOME_LAZY_IMAGE_ROW_SELECTOR) || null;
      if (hydratedRow instanceof HTMLElement) {
        const hasOwnHydrated = Object.prototype.hasOwnProperty.call(this, "hydratedHomeLazyRows");
        if (!hasOwnHydrated || !(this.hydratedHomeLazyRows instanceof Set)) {
          this.hydratedHomeLazyRows = new Set();
        }
        this.hydratedHomeLazyRows.add(hydratedRow);
      }
      // Only posters and Continue Watching card backdrops are worth rescaling.
      // Logos carry transparency a JPEG would flatten, and they are small
      // enough not to matter.
      if (!shouldRescaleHomeArtwork() || (!image.classList.contains("content-poster") && !image.classList.contains("home-continue-bg"))) {
        image.src = src;
        return;
      }
      const rect = premeasured?.rect || image.getBoundingClientRect();
      // Home poster rules are not uniform: a catalog card crops its artwork
      // while a collection card stretches it. Redrawing a stretched poster as
      // a crop would silently change the picture, so ask the stylesheet what
      // this element actually resolved to and skip anything else.
      const fit = premeasured && typeof premeasured.fit === "string" ? premeasured.fit : getHomeArtworkObjectFit(image);
      if (!isRescalableArtworkFit(fit)) {
        image.src = src;
        return;
      }
      // webOS reports devicePixelRatio 2 on a 1080p panel whose CSS viewport is
      // already 1920 wide, so trusting it decodes four times the pixels the
      // panel can show. Derive the ratio from the screen instead, which stays
      // correct on a real 4K device where the app still lays out at 1920.
      const ratio = getTvArtworkPixelRatio();
      const width = Math.round(rect.width * ratio);
      const height = Math.round(rect.height * ratio);
      if (!(width > 0) || !(height > 0)) {
        image.src = src;
        return;
      }
      image.dataset.originalSrc = src;
      const request = {};
      imageRequests.set(image, request);
      // Anything already on screen goes to the front of the queue. Hydration
      // ranks by focused row, which leaves a visible but unfocused row queued
      // behind rows the viewer has not reached, and those cards stay empty.
      const onScreen =
        rect.bottom > 0 &&
        rect.top < (Number(globalThis.innerHeight) || 0) &&
        rect.right > 0 &&
        rect.left < (Number(globalThis.innerWidth) || 0);
      const isStale = () =>
        !image.isConnected || imageRequests.get(image) !== request || image.dataset.originalSrc !== src || Boolean(image.dataset.src);
      rescaleHomeArtwork(src, { width, height, fit, priority: onScreen ? 0 : priority, isStale })
        .then((objectUrl) => {
          // The worker runs for a few hundred milliseconds, which is long enough
          // for the card to be released or queued again. Either way this result
          // is stale and holding on to it would leak the url.
          if (isStale()) {
            releaseHomeArtwork(objectUrl);
            return;
          }
          if (objectUrl && objectUrl !== src) {
            const hasInlineErrorFallback = typeof image.onerror === "function" || Boolean(image.hasAttribute?.("onerror"));
            if (hasInlineErrorFallback && image.dataset) {
              // Put the original artwork ahead of the alternate artwork queue
              // so a blob that fails to decode retries the direct URL first.
              const encodedSource = encodeURIComponent(src);
              const fallbackQueue = String(image.dataset.fallbackSrcs || "").trim();
              if (fallbackQueue.split("|")[0] !== encodedSource) {
                image.dataset.fallbackSrcs = fallbackQueue ? `${encodedSource}|${fallbackQueue}` : encodedSource;
              }
            }
            if (typeof image.addEventListener === "function") {
              const onRescaledLoad = () => {
                image.removeEventListener?.("error", onRescaledError);
              };
              const onRescaledError = () => {
                image.removeEventListener?.("load", onRescaledLoad);
                if (image.getAttribute?.("src") === objectUrl && !hasInlineErrorFallback) {
                  image.src = src;
                }
                releaseHomeArtwork(objectUrl);
              };
              image.addEventListener("error", onRescaledError, { once: true });
              image.addEventListener("load", onRescaledLoad, { once: true });
            }
          }
          image.src = objectUrl || src;
        })
        .catch(() => {
          if (!isStale()) {
            image.src = src;
          }
        });
    },
    scheduleHomeLazyImageEviction(anchorNode = null) {
      const idleMs = getArtworkEvictIdleMs(getTvRuntimePerformanceProfile(), getDeviceMemoryGb());
      if (idleMs <= 0) {
        this.evictDistantHomeLazyImages(anchorNode);
        return;
      }
      // Modern TVs keep artwork while the viewer is still moving; releasing a
      // row and then focusing back up pays a fetch and a decode again. The
      // constrained generations keep the immediate sweep above.
      if (this.homeLazyImageEvictTimer) {
        clearTimeout(this.homeLazyImageEvictTimer);
      }
      const token = this.homeLoadToken;
      this.homeLazyImageEvictTimer = setTimeout(() => {
        this.homeLazyImageEvictTimer = null;
        if (token !== this.homeLoadToken || Router.getCurrent() !== "home") {
          return;
        }
        this.evictDistantHomeLazyImages(this.getCurrentFocusedNode?.() || anchorNode);
      }, idleMs);
      // A long uninterrupted scroll must not postpone eviction forever.
      if (!this.homeLazyImageEvictMaxTimer) {
        this.homeLazyImageEvictMaxTimer = setTimeout(
          () => {
            this.homeLazyImageEvictMaxTimer = null;
            if (token !== this.homeLoadToken || Router.getCurrent() !== "home") {
              return;
            }
            this.evictDistantHomeLazyImages(this.getCurrentFocusedNode?.() || anchorNode);
          },
          Math.max(4000, idleMs)
        );
      }
    },
    evictDistantHomeLazyImages(anchorNode = null) {
      if (!this.container || !Array.isArray(this.homeLazyImageHydrationIndex)) {
        return 0;
      }
      // Measure against the screen, not a scroll container. The classic home
      // mounts its rows inside an element that is as tall as all of them
      // together (25759px on an LG k8lp), so a container rect reports every row
      // as visible and nothing is ever far enough away to release.
      const doc = globalThis.document?.documentElement;
      const viewportRect = {
        top: 0,
        left: 0,
        bottom: Number(globalThis.innerHeight || doc?.clientHeight || 0) || 1080,
        right: Number(globalThis.innerWidth || doc?.clientWidth || 0) || 1920
      };
      const margin = getArtworkEvictMarginPx(getTvRuntimePerformanceProfile(), getDeviceMemoryGb());
      const anchorRow = anchorNode?.closest?.(HOME_LAZY_IMAGE_ROW_SELECTOR) || null;
      let released = 0;
      // Measure only rows known to hold >= 1 hydrated image (falling back to a
      // full scan only when hydratedHomeLazyRows is uninitialized), avoiding
      // per-row getBoundingClientRect() calls across unhydrated or parked rows.
      const hasOwnHydratedSet = Object.prototype.hasOwnProperty.call(this, "hydratedHomeLazyRows");
      const ownHydratedRows = hasOwnHydratedSet && this.hydratedHomeLazyRows instanceof Set ? this.hydratedHomeLazyRows : null;
      const useHydratedRowSet = Boolean(ownHydratedRows);
      let entriesToCheck = null;
      if (useHydratedRowSet) {
        if (!ownHydratedRows.size) {
          return 0;
        }
        const hasOwnEntriesByRow = Object.prototype.hasOwnProperty.call(this, "homeLazyImageEntriesByRow");
        const hasOwnEntriesRef = Object.prototype.hasOwnProperty.call(this, "homeLazyImageEntriesIndexRef");
        if (
          !hasOwnEntriesByRow ||
          !(this.homeLazyImageEntriesByRow instanceof Map) ||
          !hasOwnEntriesRef ||
          this.homeLazyImageEntriesIndexRef !== this.homeLazyImageHydrationIndex
        ) {
          const entriesByRow = new Map();
          this.homeLazyImageHydrationIndex.forEach((entry) => {
            if (entry?.row instanceof HTMLElement) {
              entriesByRow.set(entry.row, entry);
            }
          });
          this.homeLazyImageEntriesByRow = entriesByRow;
          this.homeLazyImageEntriesIndexRef = this.homeLazyImageHydrationIndex;
        }
        entriesToCheck = [];
        ownHydratedRows.forEach((row) => {
          if (!(row instanceof HTMLElement) || !row.isConnected) {
            ownHydratedRows.delete(row);
            return;
          }
          if (row === anchorRow) {
            return;
          }
          const entry = this.homeLazyImageEntriesByRow.get(row);
          if (entry) {
            entriesToCheck.push(entry);
          } else {
            ownHydratedRows.delete(row);
          }
        });
      } else {
        entriesToCheck = this.homeLazyImageHydrationIndex;
      }
      const distantEntries = [];
      entriesToCheck.forEach((entry) => {
        const row = entry?.row;
        if (!(row instanceof HTMLElement) || !row.isConnected || row === anchorRow) {
          return;
        }
        const rowRect = row.getBoundingClientRect();
        const gap =
          rowRect.bottom < viewportRect.top
            ? viewportRect.top - rowRect.bottom
            : rowRect.top > viewportRect.bottom
              ? rowRect.top - viewportRect.bottom
              : 0;
        if (gap > margin) {
          distantEntries.push(entry);
        }
      });
      // Read every row rect before releasing any artwork. Releasing mutates
      // image attributes, so interleaving it with getBoundingClientRect()
      // forces a layout read/write/read cycle on each row.
      distantEntries.forEach((entry) => {
        const row = entry.row;
        let hasRemainingHydrated = false;
        (entry.images || []).forEach((image) => {
          if (this.releaseHomeLazyImage(image)) {
            released += 1;
          } else if (
            image instanceof HTMLImageElement &&
            image.isConnected &&
            !image.dataset?.src &&
            Boolean(String(image.getAttribute?.("src") || "").trim() || String(image.dataset?.originalSrc || "").trim())
          ) {
            hasRemainingHydrated = true;
          }
        });
        if (!hasRemainingHydrated) {
          ownHydratedRows?.delete(row);
        }
      });
      return released;
    },
    releaseHomeLazyImage(image) {
      if (!(image instanceof HTMLImageElement) || !image.isConnected) {
        return false;
      }
      // Read the url off the element, so artwork hydrated by any path -
      // including the initial render - can still be handed back. A rescaled
      // poster paints from a blob url, so the original has to be what goes
      // back into data-src or the source is lost for good.
      const painted = String(image.getAttribute("src") || "").trim();
      const original = String(image.dataset.originalSrc || "").trim() || painted;
      if (!original) {
        return false;
      }
      imageRequests.delete(image);
      clearArtworkRetry(image);
      delete image.dataset.originalSrc;
      image.dataset.src = original;
      image.removeAttribute("src");
      releaseHomeArtwork(painted);
      return true;
    },
    releaseAllHomeLazyImages() {
      // TV runtimes keep the rendered home in the document while another
      // screen is shown, so tearing the rescaler down would revoke blob urls
      // that those cards are still pointing at and leave them broken when the
      // viewer comes back. Hand every url back first: the artwork is freed
      // while the other screen runs, and the next hydration pass refetches.
      // Query the document rather than the index, which cleanup may have
      // already dropped.
      if (!this.container) {
        return 0;
      }
      let released = 0;
      Array.from(this.container.querySelectorAll(HOME_LAZY_IMAGE_LIFECYCLE_SELECTOR)).forEach((image) => {
        released += this.releaseHomeLazyImage(image) ? 1 : 0;
      });
      if (Object.prototype.hasOwnProperty.call(this, "hydratedHomeLazyRows")) {
        this.hydratedHomeLazyRows?.clear?.();
      }
      return released;
    },
    commitHomeLazyImageSources(queued, anchorNode, anchorRow, visibleRect) {
      const pending = this.homeLazyImageCommitQueue || (this.homeLazyImageCommitQueue = []);
      const nextOrder = () => {
        this.homeLazyImageCommitOrder = Number(this.homeLazyImageCommitOrder || 0) + 1;
        return this.homeLazyImageCommitOrder;
      };
      const isCurrentFocusedImage = (image) =>
        Boolean(anchorNode && (anchorNode === image || anchorNode.contains?.(image) || image.closest(".focusable") === anchorNode));
      pending.forEach((entry) => {
        // Only a fresh measurement can promote a pending card after scrolling.
        entry.visibleNeighbor = false;
        entry.isFocusedImage = isCurrentFocusedImage(entry.image);
        entry.priority = entry.row === anchorRow ? (entry.isFocusedImage ? 0 : 1) : 2;
      });
      queued.forEach((entry) => {
        if (!(entry?.image instanceof HTMLImageElement) || !entry.image.isConnected || !entry.image.dataset.src) {
          return;
        }
        const { rect } = entry;
        entry.visibleNeighbor = Boolean(
          entry.priority === 1 &&
          rect &&
          rect.right > visibleRect.left &&
          rect.left < visibleRect.right &&
          rect.bottom > visibleRect.top &&
          rect.top < visibleRect.bottom
        );
        entry.order = nextOrder();
        const existingIndex = pending.findIndex((candidate) => candidate.image === entry.image);
        // Replace the previous snapshot, including the geometry used by the rescaler.
        if (existingIndex >= 0) {
          pending[existingIndex] = entry;
        } else {
          pending.push(entry);
        }
      });
      pending.sort(
        (left, right) =>
          left.priority - right.priority || Number(right.visibleNeighbor) - Number(left.visibleNeighbor) || left.order - right.order
      );
      if (!pending.length || this.homeLazyImageCommitRaf) {
        return;
      }

      const drain = () => {
        this.homeLazyImageCommitRaf = 0;
        let assigned = 0;
        while (pending.length && assigned < HOME_LEGACY_LAZY_HYDRATION_MAX_PER_FRAME) {
          const { image, src, row, priority, rect, fit } = pending.shift();
          if (!(image instanceof HTMLImageElement) || !image.isConnected) {
            continue;
          }
          const currentSrc = String(image.dataset.src || "").trim();
          if (!currentSrc) {
            continue;
          }
          this.assignHomeLazyImageSource(image, currentSrc || src, priority, { row, rect, fit });
          assigned += 1;
        }
        if (pending.length) {
          this.homeLazyImageCommitRaf = requestAnimationFrame(drain);
        }
      };
      this.homeLazyImageCommitRaf = requestAnimationFrame(drain);
    },
    teardownGridStickyHeader() {
      if (this.gridStickyCleanup) {
        this.gridStickyCleanup();
        this.gridStickyCleanup = null;
      }
    },
    setupGridStickyHeader(showHeroSection) {
      // A repaint on route return already registers it before mount does.
      this.teardownGridStickyHeader();
      const main = this.container?.querySelector(".home-main");
      const sticky = this.container?.querySelector("#homeGridSticky");
      const sections = Array.from(this.container?.querySelectorAll(".home-grid-section[data-section-title]") || []);
      if (!main || !sticky || !sections.length) {
        return;
      }
      const hero = showHeroSection ? this.container?.querySelector(".home-hero") : null;
      const heroHeight = hero ? hero.offsetHeight : 0;
      const update = () => {
        const threshold = main.scrollTop + scaleUiPx(72);
        let activeTitle = "";
        sections.forEach((section) => {
          if (section.offsetTop <= threshold) {
            activeTitle = String(section.dataset.sectionTitle || "");
          }
        });
        const shouldShow = activeTitle && (!showHeroSection || main.scrollTop > Math.max(0, heroHeight - scaleUiPx(48)));
        if (sticky.textContent !== activeTitle) {
          sticky.textContent = activeTitle;
        }
        sticky.classList.toggle("is-visible", Boolean(shouldShow));
      };
      main.addEventListener("scroll", update, { passive: true });
      update();
      this.gridStickyCleanup = () => {
        main.removeEventListener("scroll", update);
      };
    },
    selectNextUpProgressCandidates(allProgress = [], inProgressItems = [], watchedItems = [], options = {}) {
      const includeWatchedItemSeeds = options?.includeWatchedItemSeeds !== false;
      const includeProgressSeeds = options?.includeProgressSeeds !== false;
      const applyDaysCap = options?.applyDaysCap !== false;
      const daysCap = Number(TraktSettingsStore.get()?.continueWatchingDaysCap) || 0;
      const cutoffMs = applyDaysCap && daysCap > 0 ? Date.now() - daysCap * 24 * 60 * 60 * 1000 : 0;
      const nextUpFromFurthestEpisode = options?.nextUpFromFurthestEpisode !== false;
      const inProgressSeriesIds = new Set(
        (Array.isArray(inProgressItems) ? inProgressItems : [])
          .filter((item) => isSeriesTypeForContinueWatching(item?.contentType || item?.type))
          .map((item) => String(item?.contentId || "").trim())
          .filter(Boolean)
      );

      const latestCompletedByContent = new Map();
      const shouldReplaceNextUpSeed = (existing, incoming) => {
        if (!existing) {
          return true;
        }
        const existingEpisodeKey = episodeSortKey(existing.season, existing.episode);
        const incomingEpisodeKey = episodeSortKey(incoming.season, incoming.episode);
        if (nextUpFromFurthestEpisode && incomingEpisodeKey !== existingEpisodeKey) {
          return incomingEpisodeKey > existingEpisodeKey;
        }
        const existingUpdated = Number(existing.updatedAt || 0);
        const incomingUpdated = Number(incoming.updatedAt || 0);
        if (incomingUpdated !== existingUpdated) {
          return incomingUpdated > existingUpdated;
        }
        return incomingEpisodeKey > existingEpisodeKey;
      };
      const addSeed = (entry) => {
        if (cutoffMs > 0 && Number(entry?.updatedAt || 0) < cutoffMs) {
          return;
        }
        const contentId = String(entry?.contentId || "").trim();
        if (!contentId || inProgressSeriesIds.has(contentId) || isLiveContinueWatchingItem(entry)) {
          return;
        }
        if (!isSeriesTypeForContinueWatching(entry?.contentType)) {
          return;
        }
        const season = Number(entry?.season || 0);
        const episode = Number(entry?.episode || 0);
        if (season <= 0 || episode <= 0 || !isCompletedForContinueWatching(entry)) {
          return;
        }

        const existing = latestCompletedByContent.get(contentId);
        if (shouldReplaceNextUpSeed(existing, entry)) {
          latestCompletedByContent.set(contentId, entry);
        }
      };

      if (includeProgressSeeds) {
        (Array.isArray(allProgress) ? allProgress : []).forEach(addSeed);
      }
      if (includeWatchedItemSeeds) {
        (Array.isArray(watchedItems) ? watchedItems : [])
          .map((item) => buildNextUpSeedFromWatchedItem(item))
          .filter(Boolean)
          .forEach(addSeed);
      }

      const seeds = Array.from(latestCompletedByContent.values()).sort(
        (left, right) => Number(right.updatedAt || 0) - Number(left.updatedAt || 0)
      );
      let rewatchRuns = [];
      try {
        const mode = TraktSettingsStore.get()?.simklRewatchMode || SimklRewatchMode.OFF;
        if (mode !== SimklRewatchMode.OFF && SimklAuthService.isAuthenticated()) {
          rewatchRuns = SimklSyncService.getRewatchRuns?.() || [];
        }
      } catch (_) {
        rewatchRuns = [];
      }
      return applyRewatchRunPositions(seeds, rewatchRuns, { cutoffMs });
    },
    buildWatchedEpisodeIndex(watchedItems = []) {
      const byIdentity = new Map();
      (Array.isArray(watchedItems) ? watchedItems : []).forEach((entry) => {
        const season = Number(entry?.season || 0);
        const episode = Number(entry?.episode || 0);
        if (!String(entry?.contentId || "").trim() || season <= 0 || episode <= 0) {
          return;
        }
        const key = episodeKey(season, episode);
        (watchedItemIdentityValues?.(entry) || [entry.contentId]).forEach((identity) => {
          if (!byIdentity.has(identity)) {
            byIdentity.set(identity, new Set());
          }
          byIdentity.get(identity).add(key);
        });
      });
      Object.defineProperty(byIdentity, "forContent", {
        value(reference = {}) {
          const keys = new Set();
          (watchedItemIdentityValues?.(reference) || [reference.contentId]).forEach((identity) => {
            byIdentity.get(identity)?.forEach((key) => keys.add(key));
          });
          return keys;
        }
      });
      return byIdentity;
    }
  };
}
