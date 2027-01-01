import * as internals from "./homeScreenContext.js";
import { resetHomeArtworkRescaler } from "../../images/tvPosterRescaler.js";
import { resetHeroArtworkWorker, resetHeroLogoRescaleCache } from "./homeScreenHelpers-02-extract-release-date-text.js";

export function createHomeScreenMethods30() {
  const { ScreenUtils, Platform } = internals;

  return {
    cleanup({ discardPreservedDom = false } = {}) {
      if (discardPreservedDom) this.pendingTrailerOpening?.cancel();
      else this.pendingTrailerOpening?.begin();
      this.pendingTrailerOpening = null;
      this.cancelHomeRowCompletion?.();
      this.homeRowWindow?.destroy();
      this.homeRowWindow = null;
      if (this.classicFocusGradient) {
        clearTimeout(this.classicFocusGradient.timer);
        this.classicFocusGradient.token += 1;
      }
      this.homeRowWindowRoot = null;
      if (this.homeLazyImageEvictTimer) {
        clearTimeout(this.homeLazyImageEvictTimer);
        this.homeLazyImageEvictTimer = null;
      }
      if (this.homeLazyImageEvictMaxTimer) {
        clearTimeout(this.homeLazyImageEvictMaxTimer);
        this.homeLazyImageEvictMaxTimer = null;
      }
      this.heroMdbListRequest = null;
      if (this.unsubscribeStartupSyncPullCompleted) {
        this.unsubscribeStartupSyncPullCompleted();
        this.unsubscribeStartupSyncPullCompleted = null;
      }
      if (this.unsubscribeAddonManifestChanges) {
        this.unsubscribeAddonManifestChanges();
        this.unsubscribeAddonManifestChanges = null;
      }
      if (this.unsubscribeInstalledAddonChanges) {
        this.unsubscribeInstalledAddonChanges();
        this.unsubscribeInstalledAddonChanges = null;
      }
      if (this.unsubscribeSimklRewatch) {
        this.unsubscribeSimklRewatch();
        this.unsubscribeSimklRewatch = null;
      }
      if (this.homeSimklRewatchRefreshTimer) {
        clearTimeout(this.homeSimklRewatchRefreshTimer);
        this.homeSimklRewatchRefreshTimer = null;
      }
      this.homeBackgroundRefreshPending = false;
      this.homeBackgroundRefreshPreserveReturnState = false;
      this.homeBackgroundRefreshReason = "";
      this.homeBackgroundRefreshPromise = null;
      this.cancelModernSidebarPillAutoCollapse();
      this.cancelPendingContinueWatchingEnter();
      this.cancelPendingContinueWatchingHold();
      this.suppressHoldMenuEnterUntilKeyUp = false;
      this.pointerHoldStartedAt = 0;
      this.pointerHoldDownStamp = 0;
      this.pointerHoldSwallowClick = false;
      this.destroyHomeHoldDialog();
      this.unlockHomeHoldFocus();
      this.continueWatchingMenu = null;
      this.posterHoldMenu = null;
      this.posterListPicker = null;
      this.persistCurrentFocusState();
      this.homeLoadToken = (this.homeLoadToken || 0) + 1;
      this.cancelInitialHomeLoadTimeout();
      if (this.homeRouteReturnRefreshTimer) {
        clearTimeout(this.homeRouteReturnRefreshTimer);
        this.homeRouteReturnRefreshTimer = null;
      }
      if (this.continueWatchingReleaseTimer) {
        clearTimeout(this.continueWatchingReleaseTimer);
        this.continueWatchingReleaseTimer = null;
      }
      if (this._libraryPremiereRefreshTimer) {
        clearTimeout(this._libraryPremiereRefreshTimer);
        this._libraryPremiereRefreshTimer = null;
        this._libraryPremiereRefreshAt = 0;
      }
      // Requests still running release their own set, not the one of the next visit.
      this._trackPaginationInFlight = null;
      this.cancelScheduledRender();
      this.cancelModernCameraFollow({ stopAnimations: true });
      this.cancelAllScrollAnimations?.();
      // Deferred focus-scroll frames would otherwise run after cleanup() and
      // start a fresh scroll animation on the preserved (hidden) Home DOM.
      if (this._mainVertRaf) {
        cancelAnimationFrame(this._mainVertRaf);
        this._mainVertRaf = null;
      }
      if (this._mainClassicVertRaf) {
        cancelAnimationFrame(this._mainClassicVertRaf);
        this._mainClassicVertRaf = null;
      }
      if (this._trackHorizRaf) {
        cancelAnimationFrame(this._trackHorizRaf);
        this._trackHorizRaf = null;
      }
      this.endModernVerticalFastScroll({ land: false });
      this.stopHeroRotation();
      // Leaving Home (another route, playback or sign-out) must not leave the
      // hero decode worker parked next to the player's video buffer.
      resetHeroArtworkWorker();
      if (this.heroDescriptionAutoScrollFrame) {
        cancelAnimationFrame(this.heroDescriptionAutoScrollFrame);
        this.heroDescriptionAutoScrollFrame = 0;
      }
      this.clearHeroDescriptionAutoScrollTimer?.();
      this.heroDescriptionAutoScroller?.stop();
      this.heroDescriptionScrollHolding = false;
      this.cancelPendingHeroFocus();
      this.cancelFocusedPosterFlow();
      this.clearFocusedPosterFlowState();
      this.collapseFocusedPoster();
      this.resetModernRowFade?.();
      this.clearHomeTrailerLayers();
      this.teardownGridStickyHeader();
      this.teardownModernTrackScrollPagination();
      this.teardownContinueWatchingProgressiveRendering();
      this.homeReturnFocusRestoreToken = Number(this.homeReturnFocusRestoreToken || 0) + 1;
      if (this.homeViewportFocusSyncTimer) {
        clearTimeout(this.homeViewportFocusSyncTimer);
        this.homeViewportFocusSyncTimer = null;
      }
      if (this.homeViewportScrollFrame) {
        cancelAnimationFrame(this.homeViewportScrollFrame);
        this.homeViewportScrollFrame = 0;
      }
      if (this.boundHomeViewport && this.boundHomeViewportScrollHandler) {
        this.boundHomeViewport.removeEventListener("scroll", this.boundHomeViewportScrollHandler, true);
      }
      this.boundHomeViewport = null;
      if (this.homeTruncationFrame) {
        cancelAnimationFrame(this.homeTruncationFrame);
        this.homeTruncationFrame = null;
      }
      if (this.homeHeroBoundsFrame) {
        cancelAnimationFrame(this.homeHeroBoundsFrame);
        this.homeHeroBoundsFrame = 0;
      }
      if (this.homeHeroBoundsSettleTimer) {
        clearTimeout(this.homeHeroBoundsSettleTimer);
        this.homeHeroBoundsSettleTimer = null;
      }
      if (this.collectionFocusGifTimer) {
        clearTimeout(this.collectionFocusGifTimer);
        this.collectionFocusGifTimer = null;
      }
      if (this.collectionFocusGifRaf) {
        cancelAnimationFrame(this.collectionFocusGifRaf);
        this.collectionFocusGifRaf = 0;
      }
      if (this.homeLazyImageHydrationRaf) {
        cancelAnimationFrame(this.homeLazyImageHydrationRaf);
        this.homeLazyImageHydrationRaf = 0;
      }
      if (this.homeViewportSettleHydrationTimer) {
        clearTimeout(this.homeViewportSettleHydrationTimer);
        this.homeViewportSettleHydrationTimer = null;
      }
      if (this.homeMovingRowArtworkRaf) {
        cancelAnimationFrame(this.homeMovingRowArtworkRaf);
        this.homeMovingRowArtworkRaf = 0;
      }
      if (this.homeLazyImageHydrationSettleTimer) {
        clearTimeout(this.homeLazyImageHydrationSettleTimer);
        this.homeLazyImageHydrationSettleTimer = null;
      }
      if (this.homeLazyImageNeighborTimer) {
        clearTimeout(this.homeLazyImageNeighborTimer);
        this.homeLazyImageNeighborTimer = null;
      }
      if (this.homeLazyImageQuietPrefetchTimer) {
        clearTimeout(this.homeLazyImageQuietPrefetchTimer);
        this.homeLazyImageQuietPrefetchTimer = null;
      }
      if (this.homeLazyImageCommitRaf) {
        cancelAnimationFrame(this.homeLazyImageCommitRaf);
        this.homeLazyImageCommitRaf = 0;
      }
      this.homeLazyImageCommitQueue = [];
      this.homeLazyImageCommitOrder = 0;
      this.pendingHomeLazyImageAnchor = null;
      this.pendingHomeLazyImageFocusedRowOnly = false;
      this.pendingHomeLazyImageIncludeNeighborRows = false;
      this.pendingHomeLazyImageSettleRefreshIndex = false;
      this.pendingHomeLazyImageSettleViewportChanged = false;
      this.homeLazyImageHydrationNeedsFullScan = false;
      this.homeLazyImageHydrationNeedsIndexRefresh = false;
      this.homeLazyImageHydrationIndex = null;
      this.homeLazyImageEntriesByRow = null;
      this.homeLazyImageEntriesIndexRef = null;
      this.lastHomeLazyImageHydrationAnchorRow = null;
      this.lastDirectionalKeyAtByDirection = {};
      this.homeTruncationScope = null;
      if (this.boundHomeEventContainer) {
        this.boundHomeEventContainer.removeEventListener("focusin", this.boundHomeFocusInHandler);
        this.boundHomeEventContainer.removeEventListener("click", this.boundHomeClickHandler);
        this.boundHomeEventContainer.removeEventListener("mousedown", this.boundHomeMouseDownHandler);
        this.boundHomeEventContainer.removeEventListener("mouseup", this.boundHomeMouseUpHandler);
        this.boundHomeEventContainer.removeEventListener("mouseout", this.boundHomeMouseOutHandler);
        this.boundHomeEventContainer.removeEventListener("mousemove", this.boundHomeMouseMoveHandler);
        this.boundHomeEventContainer.removeEventListener("pointermove", this.boundHomeMouseMoveHandler);
        this.boundHomeEventContainer.removeEventListener("mouseover", this.boundHomeMouseOverHandler);
        this.boundHomeEventContainer.removeEventListener("wheel", this.boundHomeWheelHandler);
        this.boundHomeEventContainer = null;
      }
      this.lastHomePointerMoveAt = 0;
      this.cachedModernPortraitPosterMetrics = null;
      this.cachedModernLandscapePosterMetrics = null;
      const preserveRenderedTvHome = Boolean(
        !discardPreservedDom &&
        Platform.isTv() &&
        this.hasLoadedOnce &&
        Array.isArray(this.rows) &&
        this.rows.length &&
        this.container?.childNodes?.length
      );
      if (preserveRenderedTvHome) {
        // Keep the rendered TV Home alive while another screen is shown. Rebuilding
        // a large catalog after display:none forces a full parse/layout/paint on
        // constrained TV browsers, while Android keeps the Home back-stack state.
        // Keep the DOM cached, but remove it from the compositor completely. Some
        // TV runtimes can still present composited descendants after visibility and
        // transform changes, which lets the old Home bleed through a new route.
        //
        // The retained cards keep their artwork, exactly like the Android back
        // stack keeps its Coil memory cache: stripping every src and revoking the
        // blob urls here would force a full re-fetch and decode of every visible
        // poster on the way back, and a single missed re-hydration left those
        // cards permanently blank. The bounded eviction still releases the rows
        // that leave the artwork window, so memory stays where it was.
        this.container.style.position = "absolute";
        this.container.style.top = "0";
        this.container.style.right = "0";
        this.container.style.bottom = "0";
        this.container.style.left = "0";
        // The home-dom-preserved class hides the layer (content-visibility or
        // display:none). Inline visibility/pointer-events are inherited, so
        // toggling them restyled every card on return (~1 s on webOS).
        this.container.classList.add("home-dom-preserved");
        this.homeDomPreserved = true;
      } else {
        // Without a retained DOM the cards are about to be discarded: hand the
        // painted urls back, then drop the workers and every blob they produced.
        this.releaseAllHomeLazyImages();
        this.hydratedHomeLazyRows = null;
        resetHomeArtworkRescaler();
        resetHeroLogoRescaleCache();
        this.homeDomPreserved = false;
        this.container.classList.remove("home-dom-preserved");
        this.container.style.removeProperty("position");
        this.container.style.removeProperty("top");
        this.container.style.removeProperty("right");
        this.container.style.removeProperty("bottom");
        this.container.style.removeProperty("left");
        this.container.style.removeProperty("visibility");
        this.container.style.removeProperty("pointer-events");
        this.renderedMarkup = null;
        ScreenUtils.hide(this.container);
      }
    },
    resetForSignOut() {
      const hadActiveState = Boolean(
        this.boundHomeEventContainer ||
        this.homeRowWindow ||
        this.homeLazyImageHydrationRaf ||
        this.homeDomPreserved ||
        this.hasLoadedOnce ||
        this.container?.childNodes?.length
      );
      if (hadActiveState && this.container) {
        this.cleanup({ discardPreservedDom: true });
      } else {
        if (this.continueWatchingReleaseTimer) {
          clearTimeout(this.continueWatchingReleaseTimer);
          this.continueWatchingReleaseTimer = null;
        }
        this.homeLoadToken = (this.homeLoadToken || 0) + 1;
        this.releaseAllHomeLazyImages?.();
        resetHomeArtworkRescaler();
        resetHeroLogoRescaleCache();
      }
      this.hasLoadedOnce = false;
      this.hasAppliedInitialContinueWatchingFocus = false;
      this.homeDomPreserved = false;
      this.rows = [];
      this.heroCandidates = [];
      this.heroItemOrder = [];
      this.heroEnrichments = null;
      this.heroOnlyRows = [];
      this.heroItem = null;
      this.continueWatchingItems = [];
      this.sidebarProfile = null;
      this.savedFocusStates = {};
      this.clearStoredReturnFocusState?.();
      this.loadedProfileId = "";
      this.loadedWatchProgressSourceKey = "";
      this.loadedHomeRouteInputSignature = "";
      this.renderedMarkup = null;
      if (this.container) {
        this.container.classList?.remove?.("home-dom-preserved");
        if (this.container.style?.removeProperty) {
          this.container.style.removeProperty("position");
          this.container.style.removeProperty("top");
          this.container.style.removeProperty("right");
          this.container.style.removeProperty("bottom");
          this.container.style.removeProperty("left");
          this.container.style.removeProperty("visibility");
          this.container.style.removeProperty("pointer-events");
        }
        this.container.innerHTML = "";
        if (!hadActiveState) {
          ScreenUtils.hide(this.container);
        }
      }
    }
  };
}
