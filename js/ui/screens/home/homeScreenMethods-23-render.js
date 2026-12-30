import { renderClassicFocusBackdrop, syncClassicFocusGradient } from "./classicFocusGradient.js";
import { ARTWORK_BASE_MARKUP } from "../../components/artworkBackground.js";
import { homeBackgroundClass, homeBackgroundMode, syncHomeArtworkBackground } from "./homeArtworkBackground.js";
import { posterLabelsEnabledForLayout } from "../../../data/local/layoutPreferences.js";
import { homeCardDepthRingStyle } from "../../theme/cardDepthRing.js";
import { ensureHeroMdbListRatings } from "./homeHeroMdbListLoad.js";
import * as internals from "./homeScreenContext.js";
import { hasMountedHomeDom, shouldRefreshHomeDomDerivedSetup, updateHomeDom } from "./homeDomUpdate.js";
import { supportsHomeGridRowWindow } from "./homeRowWindow.js";
import { HOME_COMPACT_CW_CARDS, selectCompactHomeRowKeys } from "./homeRowCompletion.js";
import { hasMarkedFirstHomePaint, markFirstHomePaint } from "../../../core/diagnostics/bootTiming.js";

export function createHomeScreenMethods23() {
  const {
    ScreenUtils,
    renderModernHomeLayout,
    bindRootSidebarEvents,
    renderRootSidebar,
    HOME_GRID_DEFAULT_ROW_COUNT,
    HOME_GRID_SAFE_MAX_COLUMNS,
    HOME_MAX_ITEMS_PER_ROW_CLASSIC,
    HOME_PERF_DEBUG,
    escapeAttribute,
    escapeHtml,
    formatCatalogRowTitle,
    homePerfNow,
    logHomePerf,
    renderHeroBackdropImage,
    buildLegacyHomeSizingStyle,
    buildModernHomeSizingStyle,
    renderHomeLoadingState,
    shouldEnrichModernHero,
    isCollectionFolderItem,
    normalizeCollectionFolderItem,
    partitionContinueWatchingRows,
    normalizeCatalogItem,
    buildModernHeroPresentation,
    renderHeroMarkup,
    resolveContinueWatchingBlurNextUp,
    renderContinueWatchingSection,
    renderLegacyCatalogRowsMarkup,
    createSeeAllCardMarkup,
    getHomeGridRowCount,
    normalizeHomeGridCatalogSections,
    shouldDeferHomeRowImages,
    createPosterCardMarkup
  } = internals;

  return {
    render() {
      const renderStart = HOME_PERF_DEBUG ? homePerfNow() : 0;
      this.cancelScheduledRender();
      const liveFocusedNode = this.getCurrentFocusedNode();
      if (this.hasUserInteractedSinceHomePaint) {
        this.forceInitialContinueWatchingFocus = false;
      }
      const canUpdateInPlace = Boolean(
        hasMountedHomeDom(this.container) &&
        this.renderedLayoutMode === this.layoutMode &&
        !this.homeRouteEnterPending &&
        !this.isRestoringFocusFromBack &&
        !this.pendingBackFocusState
      );
      const backFocusState = this.isRestoringFocusFromBack ? this.pendingBackFocusState || this.readStoredReturnFocusState() || null : null;
      const liveFocusState = this.captureCurrentFocusState();
      const savedFocusState = this.savedFocusStates?.[this.layoutMode] || null;
      const rawRetainedFocusState = backFocusState || liveFocusState || savedFocusState || null;
      const retainedFocusState = rawRetainedFocusState;
      const backFocusHero = backFocusState ? this.getHeroSourceFromFocusState(backFocusState) : null;
      const shouldHoldHeroForContinueWatching =
        this.layoutMode === "modern" &&
        this.layoutPrefs?.continueWatchingEnabled !== false &&
        Boolean(this.continueWatchingLoading) &&
        !this.continueWatchingDisplay?.length &&
        !this.heroItem;
      let heroItem = null;
      if (!shouldHoldHeroForContinueWatching) {
        const rawHeroItem = backFocusHero || this.heroItem || this.heroCandidates?.[this.heroIndex] || this.pickHeroItem(this.rows);
        heroItem = isCollectionFolderItem(rawHeroItem)
          ? normalizeCollectionFolderItem(rawHeroItem)
          : normalizeCatalogItem(rawHeroItem, "movie");
        if (backFocusHero) {
          this.heroItem = heroItem;
        }
      }
      if (this.layoutMode === "modern" && shouldEnrichModernHero(heroItem)) {
        heroItem = { ...heroItem, heroMetaEnriching: true };
        this.heroItem = heroItem;
      }
      const modernCarouselHasContent = this.layoutMode === "modern" && Boolean(this.rows?.length || this.continueWatchingDisplay?.length);
      const showHeroSection = (modernCarouselHasContent || Boolean(this.layoutPrefs?.heroSectionEnabled)) && Boolean(heroItem);
      const modernLandscapePostersEnabled = this.layoutMode === "modern" && Boolean(this.layoutPrefs?.modernLandscapePostersEnabled);
      const legacyLandscapePostersEnabled = this.layoutMode !== "modern" && Boolean(this.layoutPrefs?.modernLandscapePostersEnabled);
      const modernLandscapeLayoutClass = modernLandscapePostersEnabled
        ? " home-modern-landscape-posters"
        : legacyLandscapePostersEnabled
          ? " home-landscape-posters"
          : "";
      const modernHeroFullScreenBackdropClass =
        this.layoutMode === "modern" && Boolean(this.layoutPrefs?.modernHeroFullScreenBackdropEnabled)
          ? " home-modern-fullscreen-backdrop"
          : "";
      const modernSidebarLayoutClass = this.layoutPrefs?.modernSidebar ? " home-modern-sidebar-enabled" : "";
      const depthClass = this.layoutPrefs?.cardDepthEnabled
        ? ` home-card-depth${this.layoutPrefs.cardDepthPostersEnabled !== false ? " depth-posters" : ""}${this.layoutPrefs.cardDepthContinueWatchingEnabled !== false ? " depth-continue-watching" : ""}`
        : "";
      const classicGradientClass =
        this.layoutMode === "classic" && this.layoutPrefs?.classicFocusGradientEnabled ? " home-classic-focus-gradient" : "";
      const backgroundMode = homeBackgroundMode(this.layoutMode, this.layoutPrefs);
      const artworkClass = backgroundMode === "NORMAL" ? "" : ` ${homeBackgroundClass(backgroundMode)}`;
      // Android keeps the Classic label at the expanded label's height so the row never shifts.
      const posterExpandClass = this.layoutPrefs?.focusedPosterBackdropExpandEnabled ? " home-poster-expand-enabled" : "";
      const layoutClass = `home-layout-${this.layoutMode}${posterExpandClass}${modernLandscapeLayoutClass}${modernHeroFullScreenBackdropClass}${modernSidebarLayoutClass}${depthClass}${classicGradientClass}${artworkClass}`;
      const sizingStyle = [
        this.layoutMode === "modern"
          ? buildModernHomeSizingStyle(this.layoutPrefs)
          : buildLegacyHomeSizingStyle(this.layoutPrefs, this.layoutMode),
        homeCardDepthRingStyle(this.layoutPrefs, this.layoutMode),
        `--card-depth-edge:${Number(this.layoutPrefs?.cardDepthEdgeStrength ?? 28) / 100}`,
        `--card-depth-sheen:${Number(this.layoutPrefs?.cardDepthSheenStrength ?? 10) / 100}`,
        `--card-depth-coverage:${Number(this.layoutPrefs?.cardDepthEdgeCoverage ?? 0)}%`
      ]
        .filter(Boolean)
        .join(";");
      const showPosterLabels = posterLabelsEnabledForLayout(this.layoutPrefs, this.layoutMode);
      const showCatalogAddonName = this.layoutPrefs?.catalogAddonNameEnabled !== false;
      const showCatalogTypeSuffix = this.layoutPrefs?.catalogTypeSuffixEnabled !== false;
      const pendingPosterFocusState = this.pendingPosterHoldFocus?.rowKey
        ? {
            rowKey: String(this.pendingPosterHoldFocus.rowKey),
            itemIndex: Number(this.pendingPosterHoldFocus.index || 0)
          }
        : null;
      // A focused Continue Watching card must reach the CW render limit below, or a
      // card past the first batch is not in the DOM when the return focus lands.
      const retainedMainFocusState =
        retainedFocusState && (retainedFocusState.focusKind === "continue" || retainedFocusState.focusKind === "item")
          ? retainedFocusState
          : null;
      const focusState = pendingPosterFocusState || (!this.homeHoldFocusLocked ? retainedMainFocusState : null);
      const continueWatchingEnabled = this.layoutPrefs?.continueWatchingEnabled !== false;
      const continueWatchingRows = continueWatchingEnabled
        ? partitionContinueWatchingRows(this.continueWatchingDisplay || [], this.layoutPrefs?.continueWatchingSortMode)
        : { main: [], upcoming: [] };
      this.continueWatchingRenderedItems = [...continueWatchingRows.main, ...continueWatchingRows.upcoming];
      const splitUpcomingEnabled = String(this.layoutPrefs?.continueWatchingSortMode || "") === "split_upcoming";
      const continueWatchingFocusIndex =
        String(focusState?.rowKey || "") === "continue_watching"
          ? Math.max(0, Number(focusState?.itemIndex || 0))
          : String(focusState?.rowKey || "") === "upcoming_section"
            ? continueWatchingRows.main.length + Math.max(0, Number(focusState?.itemIndex || 0))
            : -1;
      const continueWatchingRenderLimit = !continueWatchingEnabled
        ? 0
        : splitUpcomingEnabled
          ? continueWatchingRows.main.length
          : Math.min(
              Number(this.continueWatchingDisplay?.length || 0),
              Math.max(
                this.layoutMode === "modern" && this.homeCwCompact ? HOME_COMPACT_CW_CARDS : this.getContinueWatchingRenderBatchSize(),
                continueWatchingFocusIndex >= 0 ? continueWatchingFocusIndex + 1 : 0
              )
            );
      const focusedPosterFlowConfig = this.getFocusedPosterFlowConfig(this.layoutPrefs || {});
      const expandFocusedPoster =
        !canUpdateInPlace &&
        this.layoutMode === "modern" &&
        Boolean(focusedPosterFlowConfig.shouldExpand) &&
        Number(this.layoutPrefs?.focusedPosterBackdropExpandDelaySeconds ?? 3) <= 0 &&
        Boolean(focusState);
      const rowItemLimit = this.getRowItemLimit();
      const classicCatalogRowItemLimit =
        this.layoutMode === "classic" && !this.isPerformanceConstrained() && !this.isLegacyTvRuntime()
          ? HOME_MAX_ITEMS_PER_ROW_CLASSIC
          : rowItemLimit;
      const loadingRowItemCount = this.getLoadingRowItemCount();
      const continueWatchingLoadingCount = continueWatchingEnabled
        ? Math.min(
            Math.max(Number(this.continueWatching?.length || 0), Number(this.nextUpProgressCandidates?.length || 0)),
            loadingRowItemCount
          )
        : 0;
      const effectiveContinueWatchingLoadingCount =
        continueWatchingEnabled && this.continueWatchingLoading && continueWatchingLoadingCount === 0
          ? loadingRowItemCount
          : continueWatchingLoadingCount;
      const homeGridRowCount = this.layoutMode === "grid" ? getHomeGridRowCount(this.layoutPrefs) : HOME_GRID_DEFAULT_ROW_COUNT;
      const gridMaxDisplayItems =
        this.layoutMode === "grid" && !this.isPerformanceConstrained() && !this.isLegacyTvRuntime()
          ? HOME_GRID_SAFE_MAX_COLUMNS * homeGridRowCount
          : rowItemLimit;
      this.teardownGridStickyHeader();
      this.renderedWatchedTitleIds = this.watchedTitleIds;

      let mainContentMarkup = "";
      let modernLayoutPayload = null;
      let legacyRowsPayload = null;

      const homeGateReleased = this.updateHomeStableGate();
      if (!homeGateReleased) {
        const bootGuard = globalThis.NuvioBootGuard;
        mainContentMarkup = bootGuard?.isSplashVisible() && bootGuard.isStartupSplashEnabled?.() !== false ? "" : renderHomeLoadingState();
        this.catalogSeeAllMap = new Map();
      } else if (this.layoutMode === "modern") {
        this.homeCompletedRowKeys = this.homeCompletedRowKeys || new Set();
        const compactRowKeys = selectCompactHomeRowKeys(
          this.rows || [],
          // With the menu or a dialog open the viewport stays on the last card.
          focusState?.rowKey || this.lastMainFocus?.dataset?.navRowKey || "",
          this.homeCompletedRowKeys
        );
        (this.rows || []).forEach((row) => {
          if (!compactRowKeys.has(String(row.homeCatalogKey || ""))) {
            this.homeCompletedRowKeys.add(String(row.homeCatalogKey || ""));
          }
        });
        this.homeCompactRowKeys = compactRowKeys;
        modernLayoutPayload = renderModernHomeLayout({
          compactRowKeys,
          rows: this.rows,
          heroItem,
          heroCandidates: this.heroCandidates,
          continueWatchingItems: continueWatchingRows.main,
          upcomingItems: continueWatchingRows.upcoming,
          continueWatchingLoading: continueWatchingEnabled && Boolean(this.continueWatchingLoading),
          continueWatchingLoadingCount: effectiveContinueWatchingLoadingCount,
          continueWatchingRenderLimit,
          useEpisodeThumbnailsInCw: this.layoutPrefs?.useEpisodeThumbnailsInCw !== false,
          blurContinueWatchingNextUp: resolveContinueWatchingBlurNextUp(this.layoutPrefs),
          continueWatchingCardStyle: this.layoutPrefs?.continueWatchingCardStyle || "card",
          rowItemLimit,
          showHeroSection,
          showPosterLabels,
          showCatalogTypeSuffix,
          preferLandscapePosters: modernLandscapePostersEnabled,
          focusedRowKey: focusState?.rowKey || "",
          focusedItemIndex: Number.isFinite(focusState?.itemIndex) ? focusState.itemIndex : -1,
          expandFocusedPoster,
          artworkBackground: backgroundMode !== "NORMAL",
          buildModernHeroPresentation,
          renderHeroBackdropImage,
          renderContinueWatchingSection,
          createPosterCardMarkup,
          createSeeAllCardMarkup,
          formatCatalogRowTitle,
          shouldDeferRowImages: shouldDeferHomeRowImages,
          watchedTitleIds: this.watchedTitleIds,
          rowMarkupCache: (this.rowMarkupCache = this.rowMarkupCache || new WeakMap()),
          mountedRowMarkups: canUpdateInPlace ? this.renderedRowMarkups : null,
          escapeHtml,
          escapeAttribute
        });
        this.homeRowRenderContext = modernLayoutPayload.rowContext;
        this.catalogSeeAllMap = modernLayoutPayload.catalogSeeAllMap;
        mainContentMarkup = modernLayoutPayload.markup;
      } else {
        const continueHtml = continueWatchingEnabled
          ? renderContinueWatchingSection(continueWatchingRows.main, {
              rowKey: "continue_watching",
              loading: Boolean(this.continueWatchingLoading),
              loadingCount: effectiveContinueWatchingLoadingCount,
              itemLimit: continueWatchingRenderLimit,
              useEpisodeThumbnails: this.layoutPrefs?.useEpisodeThumbnailsInCw !== false,
              blurNextUp: resolveContinueWatchingBlurNextUp(this.layoutPrefs),
              cardStyle: this.layoutPrefs?.continueWatchingCardStyle || "card"
            })
          : "";
        const upcomingHtml = continueWatchingEnabled
          ? renderContinueWatchingSection(continueWatchingRows.upcoming, {
              rowKey: "upcoming_section",
              titleKey: "upcoming_section_title",
              title: "Upcoming",
              startIndex: continueWatchingRows.main.length,
              itemLimit: continueWatchingRows.upcoming.length,
              useEpisodeThumbnails: this.layoutPrefs?.useEpisodeThumbnailsInCw !== false,
              blurNextUp: resolveContinueWatchingBlurNextUp(this.layoutPrefs),
              cardStyle: this.layoutPrefs?.continueWatchingCardStyle || "card"
            })
          : "";
        legacyRowsPayload = renderLegacyCatalogRowsMarkup(this.rows, {
          layoutMode: this.layoutMode,
          showPosterLabels,
          showCatalogAddonName,
          showCatalogTypeSuffix,
          focusedRowKey: focusState?.rowKey || "",
          focusedItemIndex: Number.isFinite(focusState?.itemIndex) ? focusState.itemIndex : -1,
          expandFocusedPoster: false,
          rowItemLimit: classicCatalogRowItemLimit,
          gridMaxDisplayItems,
          preferLandscapePosters: legacyLandscapePostersEnabled,
          watchedTitleIds: this.watchedTitleIds,
          mountedRowMarkups: canUpdateInPlace ? this.renderedRowMarkups : null
        });
        this.catalogSeeAllMap = legacyRowsPayload.catalogSeeAllMap;
        mainContentMarkup = `
            ${showHeroSection ? renderHeroMarkup(this.layoutMode, heroItem, this.heroCandidates) : ""}
            ${continueHtml}
            ${upcomingHtml}
            ${this.layoutMode === "grid" ? '<div class="home-grid-sticky" id="homeGridSticky"></div>' : ""}
            <section class="home-catalogs${this.layoutMode === "grid" ? " home-grid-catalogs" : ""}" id="homeCatalogRows">${legacyRowsPayload.markup}</section>
          `;
      }

      const routeEnterClass = ScreenUtils.routeEnterClass(
        this,
        this.homeRouteEnterPending,
        this.pendingCollectionRouteReturnAnimation ? " nuvio-route-slide-enter" : " home-route-content-enter"
      );
      this.pendingCollectionRouteReturnAnimation = false;
      // On Back, only keep the sidebar expanded if the restored focus actually
      // belonged to the sidebar.
      if (this.isRestoringFocusFromBack && retainedFocusState?.focusKind !== "sidebar") {
        this.sidebarExpanded = false;
      }
      const sidebarFocusLocked = Boolean(this.sidebarExpanded && retainedFocusState?.focusKind === "sidebar");

      const nextMarkup = `
          <div class="home-shell home-screen-shell ${layoutClass}"${sizingStyle ? ` style="${escapeAttribute(sizingStyle)}"` : ""}>
            ${renderRootSidebar({
              selectedRoute: "home",
              profile: this.sidebarProfile,
              layout: this.layoutPrefs,
              expanded: Boolean(this.sidebarExpanded),
              pillIconOnly: Boolean(this.pillIconOnly)
            })}
            ${classicGradientClass ? renderClassicFocusBackdrop() : ""}
            ${artworkClass ? ARTWORK_BASE_MARKUP : ""}
            <main class="home-main home-screen-main">
              <div class="home-route-content${routeEnterClass}">
                ${mainContentMarkup}
              </div>
            </main>
          </div>
          ${this.renderActiveHoldMenu()}
        `;

      // Returning to Home re-renders several times as cached rows, the background
      // refresh and the catalog rows each land. When a pass produces markup the
      // DOM already holds, writing it back costs a full parse, layout and paint of
      // every card for no visible change - and it destroys the live nodes, which
      // is what forces focus and scroll to be re-derived afterwards.
      //
      // Keep the last generated markup itself: exact equality is required because
      // addon/catalog text is part of this string and fixed-width hashes can
      // collide, which could otherwise preserve stale DOM.
      const shellMounted = Boolean(this.container.querySelector(".home-shell"));
      const markupUnchanged = shellMounted && this.renderedMarkup === nextMarkup;

      let updatedInPlace = canUpdateInPlace && markupUnchanged;
      if (!markupUnchanged) {
        if (!canUpdateInPlace) {
          this.cancelModernCameraFollow({ stopAnimations: true });
          this.cancelFocusedPosterFlow();
          this.expandedPosterNode = null;
          this.hydratedHomeLazyRows = null;
          this.homeLazyImageEntriesByRow = null;
          this.homeLazyImageEntriesIndexRef = null;
        }
        // Rows whose markup is the one already mounted are not parsed again.
        const rowsPayload = modernLayoutPayload || legacyRowsPayload;
        const previousRowMarkups = this.renderedRowMarkups;
        const domMarkup = rowsPayload ? nextMarkup.replace(rowsPayload.markup, () => rowsPayload.domMarkup) : nextMarkup;
        this.renderedRowMarkups = rowsPayload?.rowMarkups || null;
        updatedInPlace = updateHomeDom(this.container, domMarkup, {
          incremental: canUpdateInPlace,
          focusedNode: liveFocusedNode
        });
        if (updatedInPlace && legacyRowsPayload && this.homeRowWindow) {
          // A parked row rewritten in place keeps its old pinned height (a Grid
          // section can change its number of lines): measure it again, the window
          // parks it back on the next frame.
          const changedRowKeys = [];
          legacyRowsPayload.rowMarkups.forEach((markup, rowKey) => {
            if (previousRowMarkups?.get(rowKey) !== markup) {
              changedRowKeys.push(rowKey);
            }
          });
          this.homeRowWindow.ensureRowKeysReady(changedRowKeys);
        }
        this.renderedMarkup = nextMarkup;
        if (!hasMarkedFirstHomePaint()) {
          // Boot timing only: the first Home DOM commit is about to paint.
          if (typeof globalThis.requestAnimationFrame === "function") {
            globalThis.requestAnimationFrame(() => markFirstHomePaint());
          } else {
            setTimeout(() => markFirstHomePaint(), 0);
          }
        }
      }
      // Android drops the startup splash in the composition that draws Home: releasing it any earlier
      // uncovers an empty Home until this commit. While the boot is active the router releases it.
      const splashGuard = globalThis.NuvioBootGuard;
      if (homeGateReleased && splashGuard?.isSplashVisible() && !splashGuard.isActive()) {
        splashGuard.ready();
      }
      this.applyHeroDescriptionAutoScroll?.();
      this.homeGridColumnCount = null;
      if (this.layoutMode === "grid") {
        const gridColumnCount = normalizeHomeGridCatalogSections(this.container, {
          maxDisplayItems: gridMaxDisplayItems,
          rowCount: homeGridRowCount
        });
        // The flex fallback (no CSS grid) can wrap unequal cards: it keeps the
        // geometric grouping and no row window.
        this.homeGridColumnCount = supportsHomeGridRowWindow() ? gridColumnCount : null;
      }
      // A Grid model is grouped by the measured column count, so it is only
      // reusable while that measurement (or the geometric fallback DOM) is the
      // one the model was built from.
      const gridModelStale =
        this.layoutMode === "grid" && (!this.homeGridColumnCount || this.navModel?.gridColumnCount !== this.homeGridColumnCount);
      // Read the model before the teardown below: an unchanged render must keep
      // the mounted model instead of invalidating it and rebuilding it.
      const navigationModelValid =
        Boolean(this.navModel) && this.navModel.domVersion === Number(this.navigationDomVersion || 0) && !gridModelStale;
      // Background updates often reproduce the mounted markup exactly. The DOM,
      // navigation model and image index are still valid then, so only a real
      // markup change or an invalidated model needs the DOM-derived setup.
      const refreshDomDerivedSetup = shouldRefreshHomeDomDerivedSetup({
        markupUnchanged: markupUnchanged && canUpdateInPlace,
        navigationModelValid
      });
      const focusSurvived = Boolean(
        updatedInPlace &&
        liveFocusedNode?.isConnected &&
        this.container.contains(liveFocusedNode) &&
        liveFocusedNode.classList.contains("focused")
      );
      if (updatedInPlace && !focusSurvived && !this.homeHoldFocusLocked) {
        this.cancelModernCameraFollow({ stopAnimations: true });
        this.cancelFocusedPosterFlow();
        this.expandedPosterNode = null;
      }

      if (modernLandscapePostersEnabled) {
        this.applyCachedModernLandscapePosterMetrics(this.container.querySelector(".home-screen-shell.home-modern-landscape-posters"));
      } else if (this.layoutMode === "modern") {
        this.applyCachedModernPortraitPosterMetrics(
          this.container.querySelector(".home-screen-shell.home-layout-modern:not(.home-modern-landscape-posters)")
        );
      }
      if (refreshDomDerivedSetup) {
        this.teardownModernTrackScrollPagination();
        this.teardownContinueWatchingProgressiveRendering();
        this.invalidateNavigationModel();
        bindRootSidebarEvents(this.container, {
          currentRoute: "home",
          onSelectedAction: () => this.closeSidebarToContent(),
          onExpandSidebar: () => this.openSidebar()
        });
        this.scheduleModernSidebarPillAutoCollapse();

        this.buildNavigationModel();
        this.bindHomeViewportEvents();
        this.setupContinueWatchingProgressiveRendering();
        if (this.layoutMode === "modern") {
          this.setupModernTrackScrollPagination();
        }
      }
      if (this.layoutMode === "modern") {
        this.scheduleModernRowFadeUpdate?.({ refreshMetrics: true });
      } else {
        this.resetModernRowFade?.();
      }
      const canAttemptRestore = Boolean(retainedFocusState);
      let restoredFocus = focusSurvived;
      const hasPendingFocusAction = Boolean(
        this.pendingPosterHoldFocus || Number.isFinite(this.pendingContinueWatchingFocusIndex) || this.forceInitialContinueWatchingFocus
      );
      if (!focusSurvived || hasPendingFocusAction) {
        restoredFocus = false;
        if (sidebarFocusLocked) {
          restoredFocus = this.restoreSidebarFocusState(retainedFocusState?.focusKind === "sidebar" ? retainedFocusState : null);
        }
        if (!sidebarFocusLocked && !this.homeHoldFocusLocked && !backFocusState && this.pendingPosterHoldFocus) {
          const pending = this.pendingPosterHoldFocus;
          const target = this.resolvePosterHoldRestoreTarget(pending);
          this.pendingPosterHoldFocus = null;
          if (target) {
            restoredFocus = true;
            this.setFocusedNode(target);
            this.lastMainFocus = target;
            this.rememberMainRowFocus(target);
            this.ensureTrackHorizontalVisibility(target);
            this.ensureMainVerticalVisibility(target);
          }
        }
        if (!restoredFocus && !sidebarFocusLocked && !this.homeHoldFocusLocked && this.isRestoringFocusFromBack && backFocusState) {
          restoredFocus = this.restoreFocusState(backFocusState);
          if (restoredFocus) {
            this.isRestoringFocusFromBack = false;
          }
        }
        if (
          !restoredFocus &&
          !sidebarFocusLocked &&
          !this.homeHoldFocusLocked &&
          !backFocusState &&
          Number.isFinite(this.pendingContinueWatchingFocusIndex)
        ) {
          const pendingRowKey = String(this.pendingContinueWatchingFocusRowKey || "continue_watching");
          const cards = this.getNavigationRowNodes(pendingRowKey);
          const target =
            cards[Math.max(0, Math.min(cards.length - 1, Number(this.pendingContinueWatchingFocusIndex || 0)))] ||
            cards[cards.length - 1] ||
            null;
          this.pendingContinueWatchingFocusIndex = null;
          this.pendingContinueWatchingFocusRowKey = null;
          if (target) {
            restoredFocus = true;
            this.setFocusedNode(target);
            this.lastMainFocus = target;
            this.rememberMainRowFocus(target);
            this.ensureTrackHorizontalVisibility(target);
            this.ensureMainVerticalVisibility(target);
          } else {
            ScreenUtils.setInitialFocus(this.container, this.getInitialFocusSelector());
            const current = this.container.querySelector(".home-main .focusable.focused");
            if (current && this.isMainNode(current)) {
              this.lastMainFocus = current;
              this.scheduleModernHeroUpdate(current);
              this.scheduleFocusedPosterFlow(current);
            }
          }
        } else if (
          !restoredFocus &&
          !sidebarFocusLocked &&
          !backFocusState &&
          !this.isRestoringFocusFromBack &&
          this.forceInitialContinueWatchingFocus &&
          this.layoutMode === "modern"
        ) {
          this.forceInitialContinueWatchingFocus = false;
          restoredFocus = this.focusInitialContinueWatchingCard();
          this.hasAppliedInitialContinueWatchingFocus = restoredFocus;
        } else if (!restoredFocus && !sidebarFocusLocked && canAttemptRestore && !this.homeHoldFocusLocked) {
          restoredFocus = this.restoreFocusState(retainedFocusState);
          if (restoredFocus) {
            this.isRestoringFocusFromBack = false;
          }
        }
        if (
          !restoredFocus &&
          !sidebarFocusLocked &&
          !this.homeHoldFocusLocked &&
          !backFocusState &&
          !this.isRestoringFocusFromBack &&
          shouldHoldHeroForContinueWatching &&
          this.layoutMode === "modern"
        ) {
          const currentFocusedNode = this.getCurrentFocusedNode();
          if (currentFocusedNode?.isConnected) {
            currentFocusedNode.classList.remove("focused");
          }
          this.setCurrentFocusedNode(null);
          this.lastMainFocus = null;
          this.hasAppliedInitialContinueWatchingFocus = this.focusInitialContinueWatchingCard();
        } else if (!restoredFocus && !sidebarFocusLocked && !this.homeHoldFocusLocked && !backFocusState) {
          ScreenUtils.setInitialFocus(this.container, this.getInitialFocusSelector());
          const current = this.container.querySelector(".home-main .focusable.focused");
          if (current && this.isMainNode(current)) {
            this.lastMainFocus = current;
            this.scheduleModernHeroUpdate(current);
            this.scheduleFocusedPosterFlow(current);
          }
          this.isRestoringFocusFromBack = false;
        }
      }
      if (focusSurvived && !hasPendingFocusAction && this.isMainNode(liveFocusedNode)) {
        this.lastMainFocus = liveFocusedNode;
        this.rememberMainRowFocus(liveFocusedNode);
      }
      if (restoredFocus && (backFocusState || this.isRestoringFocusFromBack)) {
        this.isRestoringFocusFromBack = false;
        this.clearStoredReturnFocusState();
      }
      if (!this.container?.querySelector(".home-poster-card.focused")) {
        this.clearFocusedPosterFlowState();
      }
      this.syncFocusedCollectionCardState();
      if (!this.layoutPrefs?.modernSidebar && !this.isSidebarFocusActive()) {
        this.setSidebarExpanded(false);
      }
      if (this.layoutMode === "grid") {
        this.setupGridStickyHeader(showHeroSection);
      }
      syncClassicFocusGradient(this, this.container?.querySelector(".home-main .focusable.focused"));
      syncHomeArtworkBackground(this);
      this.startHeroRotation();
      if (this.layoutMode === "modern" && heroItem && shouldEnrichModernHero(heroItem)) {
        void this.enrichCurrentHeroAsync(heroItem);
      }
      this.homeRouteEnterPending = false;
      this.renderedLayoutMode = this.layoutMode;
      if (refreshDomDerivedSetup) {
        this.ensureHomeTruncationObservers();
        this.scheduleHomeTruncationUpdate();
      }
      void ensureHeroMdbListRatings.call(this);
      if (refreshDomDerivedSetup) {
        this.scheduleHomeLazyImageHydration(null, { refreshIndex: true });
      }
      this.scheduleReturnFocusRestore();
      if (homeGateReleased && this.layoutMode === "modern") {
        this.scheduleHomeRowCompletion?.();
      }
      const mountedRows = Number(this.navModel?.rows?.length || 0);
      const mountedCards = Number((this.navModel?.rows || []).reduce((total, rowNodes) => total + rowNodes.length, 0));
      logHomePerf("render", {
        ms: Number((homePerfNow() - renderStart).toFixed(2)),
        domWrite: !markupUnchanged,
        domReplace: !markupUnchanged && !updatedInPlace,
        focusPreserved: focusSurvived,
        layoutMode: this.layoutMode,
        rows: Number(this.rows?.length || 0),
        mountedRows,
        mountedCards,
        continueWatching: Number(this.continueWatchingDisplay?.length || 0),
        focusables: Number(mountedCards + (this.navModel?.sidebar?.length || 0))
      });
    }
  };
}
