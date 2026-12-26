import { contentTextDirection } from "../../../core/util/contentTextDirection.js";
import { customPosterForItem, posterFallbackAttributes } from "../../../core/poster/customPoster.js";
import { cardSizedTmdbBackdropUrl } from "../../../core/tmdb/tmdbImageUrl.js";
import * as internals from "./discoverScreen.js";

export function createDiscoverScreenMethods01() {
  const {
    Router,
    ScreenUtils,
    addonRepository,
    watchedItemsRepository,
    watchedTitleStateRepository,
    LayoutPreferences,
    buildWatchedTitleIdSet,
    isTitleItemWatched,
    renderTitleStatusBadge,
    renderTitleWatchedBadge,
    updateRenderedTitleBadges,
    getSidebarProfileState,
    renderLoadingIndicator,
    catalogSkipStep,
    catalogSupportsExtra,
    PICKER_MENU_EXIT_MS,
    formatAddonTypeLabel,
    escapeHtml,
    t,
    extractReleaseYear
  } = internals;
  const DISCOVER_ITEM_WINDOW_SIZE = 40;
  const DISCOVER_ITEM_WINDOW_AHEAD = 8;

  return {
    clearClosingPicker() {
      if (this.closingPickerTimer) {
        clearTimeout(this.closingPickerTimer);
        this.closingPickerTimer = null;
      }
      this.closingPicker = null;
    },
    startClosingPicker(picker) {
      const pickerKey = String(picker || "");
      if (!pickerKey) {
        this.clearClosingPicker();
        return;
      }
      if (this.closingPicker === pickerKey && this.closingPickerTimer) {
        clearTimeout(this.closingPickerTimer);
      }
      this.closingPicker = pickerKey;
      this.closingPickerTimer = setTimeout(() => {
        this.closingPickerTimer = null;
        if (this.closingPicker === pickerKey) {
          this.closingPicker = null;
          this.requestRender();
        }
      }, PICKER_MENU_EXIT_MS);
    },
    cancelScheduledRender() {
      if (this.renderFrame) {
        cancelAnimationFrame(this.renderFrame);
        this.renderFrame = null;
      }
    },
    requestRender() {
      if (!this.container || Router.getCurrent() !== "discover") {
        return;
      }
      if (this.renderFrame) {
        return;
      }
      this.renderFrame = requestAnimationFrame(() => {
        this.renderFrame = null;
        if (!this.container || Router.getCurrent() !== "discover") {
          return;
        }
        this.render();
      });
    },
    async refreshWatchedTitleIds(items = this.items) {
      const refreshToken = (this.watchedRefreshToken = (this.watchedRefreshToken || 0) + 1);
      const watchedItems = await watchedItemsRepository.getAll(5000).catch(() => []);
      const projectedItems = await watchedTitleStateRepository
        .getTitleWatchedItems(Array.isArray(items) ? items : [], {
          baseWatchedItems: watchedItems,
          limit: 5000
        })
        .catch(() => watchedItems);
      // The first page may arrive before the history: the newest refresh knows more titles.
      if (refreshToken !== this.watchedRefreshToken) {
        return;
      }
      this.watchedTitleIds = buildWatchedTitleIdSet(projectedItems);
    },
    updateRenderedWatchedBadges() {
      updateRenderedTitleBadges(this.container, this.items, this.watchedTitleIds);
    },
    getRouteStateKey() {
      return "discover";
    },
    captureRouteState() {
      this.captureViewState();
      return {
        selectedType: String(this.selectedType || "movie"),
        catalogs: Array.isArray(this.catalogs) ? [...this.catalogs] : [],
        selectedCatalogKey: String(this.selectedCatalogKey || ""),
        selectedGenre: String(this.selectedGenre || "Default"),
        items: Array.isArray(this.items) ? [...this.items] : [],
        renderedItemsLimit: Number(this.renderedItemsLimit || DISCOVER_ITEM_WINDOW_SIZE),
        nextSkip: Number(this.nextSkip || 0),
        hasMore: Boolean(this.hasMore),
        lastFocusedAction: String(this.lastFocusedAction || "discoverFilterType"),
        lastFocusedKey: this.lastFocusedKey ? String(this.lastFocusedKey) : null,
        lastFocusedDiscoverItemId: this.lastFocusedDiscoverItemId ? String(this.lastFocusedDiscoverItemId) : "",
        savedScrollTop: Number(this.savedScrollTop || 0),
        rowFocusedIndexByRow:
          this.rowFocusedIndexByRow && typeof this.rowFocusedIndexByRow === "object" ? { ...this.rowFocusedIndexByRow } : {},
        focusZone: String(this.focusZone || "content"),
        sidebarExpanded: Boolean(this.sidebarExpanded),
        sidebarFocusIndex: Number(this.sidebarFocusIndex || 0),
        pillIconOnly: Boolean(this.pillIconOnly)
      };
    },
    hydrateFromRouteState(restoredState = null) {
      const snapshot = restoredState && typeof restoredState === "object" ? restoredState : null;
      if (!snapshot) {
        return false;
      }
      this.selectedType = String(snapshot.selectedType || "movie");
      this.catalogs = Array.isArray(snapshot.catalogs) ? [...snapshot.catalogs] : [];
      this.selectedCatalogKey = String(snapshot.selectedCatalogKey || "");
      this.selectedGenre = String(snapshot.selectedGenre || "Default");
      this.items = Array.isArray(snapshot.items) ? [...snapshot.items] : [];
      const restoredItemsLimit = Number(snapshot.renderedItemsLimit);
      this.renderedItemsLimit = Number.isFinite(restoredItemsLimit)
        ? Math.max(DISCOVER_ITEM_WINDOW_SIZE, restoredItemsLimit)
        : DISCOVER_ITEM_WINDOW_SIZE;
      this.nextSkip = Number(snapshot.nextSkip || 0);
      this.hasMore = Boolean(snapshot.hasMore);
      this.lastFocusedAction = String(snapshot.lastFocusedAction || "discoverFilterType");
      this.lastFocusedKey = snapshot.lastFocusedKey ? String(snapshot.lastFocusedKey) : null;
      this.lastFocusedDiscoverItemId = String(snapshot.lastFocusedDiscoverItemId || "");
      this.savedScrollTop = Number(snapshot.savedScrollTop || 0);
      this.rowFocusedIndexByRow =
        snapshot.rowFocusedIndexByRow && typeof snapshot.rowFocusedIndexByRow === "object" ? { ...snapshot.rowFocusedIndexByRow } : {};
      this.focusZone = String(snapshot.focusZone || "content");
      this.sidebarExpanded = Boolean(this.layoutPrefs?.modernSidebar && snapshot.sidebarExpanded);
      this.sidebarFocusIndex = Number(snapshot.sidebarFocusIndex || 0);
      this.pillIconOnly = Boolean(snapshot.pillIconOnly);
      this.loading = false;
      this.updateCatalogOptions();
      this.pendingRestoreFocus = true;
      this.preserveViewportOnNextRender = false;
      return true;
    },
    async mount(_params = {}, navigationContext = {}) {
      this.container = document.getElementById("discover");
      ScreenUtils.show(this.container);
      this.layoutPrefs = LayoutPreferences.get();
      const sidebarProfilePromise = getSidebarProfileState().catch((err) => {
        console.warn("Discover sidebar profile failed to load", err);
        return null;
      });
      try {
        this.sidebarProfile = await getSidebarProfileState({ cacheOnly: true });
      } catch (err) {
        console.warn("Discover cached sidebar profile failed to load", err);
        this.sidebarProfile = null;
      }
      this.sidebarExpanded = false;
      this.focusZone = "content";
      this.sidebarFocusIndex = 0;
      this.pillIconOnly = false;
      this.discoverRouteEnterPending = true;
      this.suppressInitialLoadingRenders = true;
      this.loadToken = (this.loadToken || 0) + 1;

      this.typeOptions = [];
      this.selectedType = "movie";
      this.catalogs = [];
      this.catalogOptions = [];
      this.selectedCatalogKey = "";
      this.genreOptions = ["Default"];
      this.selectedGenre = "Default";
      this.items = [];
      this.renderedItemsLimit = DISCOVER_ITEM_WINDOW_SIZE;
      this.loading = true;

      this.openPicker = null;
      this.closingPicker = null;
      this.closingPickerTimer = null;
      this.lastRenderedOpenPicker = null;
      this.posterOptionsMenu = null;
      this.posterOptionsController = null;
      this.pendingPosterOptionsFocusKey = "";
      this.pendingPosterHoldTarget = null;
      this.pendingPosterHoldTimer = null;
      this.pickerOptionIndex = 0;
      this.lastFocusedAction = "discoverFilterType";
      this.lastFocusedKey = null;
      this.savedScrollTop = 0;
      this.rowFocusedIndexByRow = {};
      this.pendingRestoreFocus = false;
      this.preserveViewportOnNextRender = false;
      this.discoverVerticalFastScrollState = null;
      this.discoverVerticalFastScrollEndTimer = null;
      this.nextSkip = 0;
      this.hasMore = true;
      const routeLoadToken = this.loadToken;
      const hasRestoredRouteState = Boolean(
        navigationContext?.isBackNavigation && this.hydrateFromRouteState(navigationContext?.restoredState || null)
      );

      // Android composes the Discover surface before watched-state and catalog
      // IO completes. Keep the Smart TV filters/focus surface responsive while
      // the initial content request continues asynchronously.
      this.render();

      void sidebarProfilePromise.then((profile) => {
        if (!profile || routeLoadToken !== this.loadToken || Router.getCurrent() !== "discover") {
          return;
        }
        // This is cosmetic state; defer repainting so a late avatar response
        // cannot replace the user's active picker or focused card.
        this.sidebarProfile = profile;
      });

      // Android watches the history next to the content load: a slow tracking service
      // only delays the badges.
      if (!hasRestoredRouteState) {
        this.watchedTitleIds = new Set();
      }
      const watchedTitleIdsPromise = this.refreshWatchedTitleIds();
      void (async () => {
        try {
          if (!hasRestoredRouteState) {
            await this.loadCatalogsAndContent();
            return;
          }
          await watchedTitleIdsPromise;
          if (routeLoadToken === this.loadToken && Router.getCurrent() === "discover") {
            this.suppressInitialLoadingRenders = false;
            this.requestRender();
          }
        } catch (err) {
          if (routeLoadToken !== this.loadToken || Router.getCurrent() !== "discover") {
            return;
          }
          console.error("discoverScreen: Failed to load content", err);
          this.loading = false;
          this.items = [];
          this.suppressInitialLoadingRenders = false;
          this.requestRender();
        } finally {
          this.suppressInitialLoadingRenders = false;
        }
      })();
    },
    async loadCatalogsAndContent() {
      const token = this.loadToken;
      const addons = await addonRepository.getInstalledAddons({ includeMediaServers: true });
      if (token !== this.loadToken) return;

      this.catalogs = [];
      addons.forEach((addon) => {
        addon.catalogs.forEach((catalog) => {
          // Skip catalogs that require an extra parameter Discover cannot supply
          // (such as search, calendarVideosIds, or similar). Discover only supplies
          // genre and skip extras, while catalogs with optional extras remain browsable.
          const hasUnsupportedRequiredExtra = (catalog.extra || []).some((extra) => {
            if (!extra?.isRequired) {
              return false;
            }
            const extraName = String(extra?.name || "")
              .trim()
              .toLowerCase();
            return extraName !== "genre" && extraName !== "skip";
          });
          if (hasUnsupportedRequiredExtra) return;
          const type = String(catalog.apiType || "").trim();
          if (!type) return;
          this.catalogs.push({
            key: `${addon.baseUrl}::${type}::${catalog.id}`,
            addonBaseUrl: addon.baseUrl,
            addonId: addon.id,
            addonName: addon.displayName || addon.name,
            catalogId: catalog.id,
            catalogName: catalog.name || catalog.id,
            type,
            extra: Array.isArray(catalog.extra) ? catalog.extra : [],
            supportsSkip: catalogSupportsExtra(catalog, "skip"),
            skipStep: catalogSkipStep(catalog)
          });
        });
      });

      this.updateCatalogOptions();
      await this.reloadItems();
    },
    updateCatalogOptions() {
      const dynamicTypes = [...new Set(this.catalogs.map((entry) => entry.type).filter(Boolean))];
      this.typeOptions = dynamicTypes.length ? dynamicTypes : ["movie", "series"];

      if (!this.typeOptions.includes(this.selectedType)) {
        this.selectedType = this.typeOptions[0] || "movie";
      }

      const forType = this.catalogs.filter((entry) => entry.type === this.selectedType);
      this.catalogOptions = forType;
      if (!forType.some((entry) => entry.key === this.selectedCatalogKey)) {
        this.selectedCatalogKey = forType[0]?.key || "";
      }
      this.updateGenreOptions();
    },
    updateGenreOptions() {
      const selectedCatalog = this.catalogOptions.find((entry) => entry.key === this.selectedCatalogKey) || null;
      const genreExtra = (selectedCatalog?.extra || []).find(
        (extra) =>
          String(extra?.name || "")
            .trim()
            .toLowerCase() === "genre"
      );
      const genres = Array.isArray(genreExtra?.options) ? genreExtra.options.filter(Boolean) : [];
      this.genreOptions = ["Default", ...genres];
      if (!this.genreOptions.includes(this.selectedGenre)) {
        this.selectedGenre = "Default";
      }
    },
    getSelectedCatalog() {
      return this.catalogOptions.find((entry) => entry.key === this.selectedCatalogKey) || null;
    },
    getDiscoverContextLabel(selectedCatalog = null) {
      return selectedCatalog
        ? `${selectedCatalog.addonName || "Addon"} • ${formatAddonTypeLabel(selectedCatalog.type)}`
        : "Choose a catalog to start browsing";
    },
    renderDiscoverCards(selectedCatalog = null, startIndex = 0) {
      // Android's Landscape Poster Mode applies to Discover too, not only Home.
      const forceLandscape = Boolean(this.layoutPrefs?.modernLandscapePostersEnabled);
      // Tizen fast path: paged catalogs accumulate hundreds of items across
      // loads. Render bounded windows and expand as focus or scrolling nears
      // the current end. Finite sets render fully.
      const allItems = Array.isArray(this.items) ? this.items : [];
      const currentRenderLimit = Number(this.renderedItemsLimit);
      const renderLimit = Number.isFinite(currentRenderLimit)
        ? Math.max(DISCOVER_ITEM_WINDOW_SIZE, currentRenderLimit)
        : DISCOVER_ITEM_WINDOW_SIZE;
      const renderItems =
        allItems.length > DISCOVER_ITEM_WINDOW_SIZE && this.hasMore && ScreenUtils.shouldSkipRouteEnter(this)
          ? allItems.slice(0, Math.min(allItems.length, renderLimit))
          : allItems;
      return renderItems.length
        ? renderItems
            .slice(startIndex)
            .map((item) => {
              const isLandscape =
                forceLandscape ||
                String(item.posterShape || "")
                  .trim()
                  .toLowerCase() === "landscape";
              return {
                isLandscape,
                item: customPosterForItem(item, "search", isLandscape ? "landscape" : "poster")
              };
            })
            .map(({ item, isLandscape }, offset) => {
              // Android uses the backdrop family when Landscape Poster Mode
              // forces a portrait item wide, and the addon's own poster when
              // only that item declares itself landscape.
              const cardImage = isLandscape
                ? forceLandscape
                  ? item.landscapePoster || item.background || item.backdrop || item.poster
                  : item.poster || item.landscapePoster || item.background || item.backdrop
                : item.poster;
              return `
                  <article class="discover-card seeall-card focusable${isLandscape ? " is-landscape" : ""}"
                            data-action="openDetail"
                            data-item-id="${escapeHtml(item.id || "")}"
                            data-item-type="${escapeHtml(item.type || selectedCatalog?.type || "movie")}"
                            data-item-title="${escapeHtml(item.name || "Untitled")}"
                            data-poster-src="${escapeHtml(item.poster || "")}"
                            data-backdrop-src="${escapeHtml(item.background || item.backdrop || "")}"
                            data-addon-base-url="${escapeHtml(selectedCatalog?.addonBaseUrl || item.addonBaseUrl || "")}"
                            data-addon-id="${escapeHtml(selectedCatalog?.addonId || item.addonId || "")}"
                            data-addon-name="${escapeHtml(selectedCatalog?.addonName || item.addonName || "")}"
                            data-catalog-type="${escapeHtml(selectedCatalog?.type || item.catalogType || "")}"
                            data-focus-key="${escapeHtml(`item:${item.id || startIndex + offset}`)}"
                            data-item-index="${startIndex + offset}">
                     <div class="seeall-card-poster-wrap">
                       ${
                         cardImage
                           ? `<img class="seeall-card-poster-image" ${posterFallbackAttributes(item, isLandscape && forceLandscape)} data-src="${escapeHtml(isLandscape ? cardSizedTmdbBackdropUrl(cardImage) : cardImage)}" alt="" loading="lazy" decoding="async" />`
                           : `<div class="seeall-card-poster placeholder"></div>`
                       }
                       ${
                         typeof renderTitleStatusBadge === "function"
                           ? renderTitleStatusBadge(item, this.watchedTitleIds)
                           : isTitleItemWatched(item, this.watchedTitleIds)
                             ? renderTitleWatchedBadge()
                             : ""
                       }
                     </div>
                     ${
                       this.layoutPrefs?.posterLabelsEnabled !== false
                         ? `
                       <div class="seeall-card-title" dir="${contentTextDirection(item.name)}">${escapeHtml(item.name || "Untitled")}</div>
                       <div class="seeall-card-year" dir="ltr">${escapeHtml(extractReleaseYear(item))}</div>
                     `
                         : ""
                     }
                   </article>
                 `;
            })
            .join("")
        : `<div class="seeall-empty">${escapeHtml(t("catalog_see_all_empty_title", {}, "No items available"))}</div>`;
    },
    maybeExpandRenderedItems(index) {
      if (!this.hasMore || !ScreenUtils.shouldSkipRouteEnter(this)) {
        return false;
      }
      const allItems = Array.isArray(this.items) ? this.items : [];
      const rawLimit = Number(this.renderedItemsLimit);
      const currentLimit = Number.isFinite(rawLimit) ? Math.max(DISCOVER_ITEM_WINDOW_SIZE, rawLimit) : DISCOVER_ITEM_WINDOW_SIZE;
      const focusedIndex = Number(index);
      if (allItems.length <= currentLimit || !Number.isFinite(focusedIndex) || focusedIndex < currentLimit - DISCOVER_ITEM_WINDOW_AHEAD) {
        return false;
      }
      const nextLimit = Math.min(allItems.length, currentLimit + DISCOVER_ITEM_WINDOW_SIZE);
      if (nextLimit <= currentLimit) {
        return false;
      }
      this.renderedItemsLimit = nextLimit;
      this.pendingRestoreFocus = true;
      this.preserveViewportOnNextRender = true;
      return true;
    },
    renderDiscoverLoadingMarkup() {
      return this.loading
        ? `
            <div class="seeall-loading">
              ${renderLoadingIndicator()}
              <span>${escapeHtml(t("discover_loading", {}, "Loading..."))}</span>
            </div>
          `
        : "";
    }
  };
}
