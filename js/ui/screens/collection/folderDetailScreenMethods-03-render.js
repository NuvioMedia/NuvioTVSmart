import { renderClassicFocusBackdrop, syncClassicFocusGradient } from "../home/classicFocusGradient.js";
import { posterFallbackAttributes, customPosterForItem } from "../../../core/poster/customPoster.js";
import { cardSizedTmdbBackdropUrl } from "../../../core/tmdb/tmdbImageUrl.js";
import { LayoutPreferences } from "../../../data/local/layoutPreferences.js";
import { hasMountedHomeDom, updateHomeDom } from "../home/homeDomUpdate.js";
import { HOME_MAX_ITEMS_PER_ROW_DEFAULT } from "../home/homeConstants.js";
import { HOME_ROW_PARKED_CLASS } from "../home/homeRowWindow.js";
import { formatContentTypeLabel } from "../home/homeUtils.js";
import { renderLegacyCatalogRowsMarkup } from "../home/homeScreenHelpers-13-continue-watching-stream-params.js";
import * as internals from "./folderDetailScreen.js";

// PosterCardDefaults on Android, and the scale of posters on Classic Home.
const DEFAULT_POSTER_WIDTH_DP = 126;
const DEFAULT_POSTER_RADIUS_DP = 12;
const CLASSIC_POSTER_SCALE = 1.35;
const GRID_CARD_BATCH = 48;

export function createFolderDetailScreenMethods03() {
  const {
    ScreenUtils,
    HomeScreen,
    buildModernHomeSizingStyle,
    buildModernHeroPresentation,
    createPosterCardMarkup,
    createSeeAllCardMarkup,
    escapeAttribute,
    escapeHtml,
    formatCatalogRowTitle,
    renderContinueWatchingSection,
    renderModernHomeLayout,
    renderTitleStatusBadge,
    renderLoadingIndicator,
    folderPosterLoadingMode,
    sourceType,
    buildFolderSourceRows,
    I18n
  } = internals;

  return {
    render() {
      this.cancelScheduledRender();
      if (this.useHomeFollowLayout) {
        this.renderFollowLayout();
      } else {
        this.renderTabbedGrid();
      }
    },
    renderFolderTitle() {
      const cover = this.folder?.coverImageUrl;
      const shape = String(this.folder?.tileShape || "poster").toLowerCase();
      const icon = cover
        ? `<img class="folder-detail-icon is-${escapeAttribute(shape)}" src="${escapeAttribute(cover)}" alt="" />`
        : this.folder?.coverEmoji
          ? `<span class="folder-detail-emoji" aria-hidden="true">${escapeHtml(this.folder.coverEmoji)}</span>`
          : "";
      return `${icon}<h2 class="folder-detail-title" dir="auto">${escapeHtml(this.folder?.title || "")}</h2>`;
    },
    // Poster sizes in the 1920 px page: 1 dp is 2 px.
    buildFolderPosterStyle({ widthDp = DEFAULT_POSTER_WIDTH_DP, radiusDp = DEFAULT_POSTER_RADIUS_DP } = {}) {
      const dpToPx = 2 * (Number(globalThis.__NUVIO_WEBOS_UI_PLANE__?.scale) || 1);
      const landscape = Boolean(this.layoutPrefs?.modernLandscapePostersEnabled);
      const width = Math.round(widthDp * (landscape ? 1.5 : 1) * dpToPx);
      const height = Math.round(landscape ? width / 1.78 : width * 1.5);
      return `--home-poster-width:${width}px;--home-poster-height:${height}px;--home-poster-radius:${Math.round(radiusDp * dpToPx)}px`;
    },
    renderTabTypeLabel(tab) {
      if (this.layoutPrefs?.catalogTypeSuffixEnabled === false) {
        return "";
      }
      const label = tab.isAllTab
        ? I18n.t("collections_tab_combined", {}, { fallback: "Combined" })
        : formatContentTypeLabel(sourceType(tab.source || {}));
      return `<span class="folder-detail-tab-type">${escapeHtml(label)}</span>`;
    },
    renderGridCard(sourceItem, index, tab) {
      const landscape = Boolean(this.layoutPrefs?.modernLandscapePostersEnabled);
      const item = customPosterForItem(sourceItem, "collections", landscape ? "landscape" : "poster", this.gridPosterSettings);
      const landscapePoster = this.layoutPrefs?.alwaysShowLandscapeClearlogo ? "" : item.landscapePoster;
      const artwork = landscape ? cardSizedTmdbBackdropUrl(landscapePoster || item.background || item.poster) : item.poster;
      const logo = landscape && !landscapePoster ? item.logo : "";
      return `
        <article class="seeall-card focusable" tabindex="0"
                 data-action="openDetail"
                 data-item-id="${escapeAttribute(item.id || "")}"
                 data-item-type="${escapeAttribute(item.type || item.catalogType || "movie")}"
                 data-item-title="${escapeAttribute(item.name || "Untitled")}"
                 data-poster-src="${escapeAttribute(item.poster || "")}"
                 data-backdrop-src="${escapeAttribute(item.background || item.poster || "")}"
                 data-addon-base-url="${escapeAttribute(item.addonBaseUrl || tab.source?.addonBaseUrl || "")}"
                 data-addon-id="${escapeAttribute(item.addonId || tab.source?.addonId || "")}"
                 data-addon-name="${escapeAttribute(item.addonName || tab.source?.addonName || "")}"
                 data-catalog-type="${escapeAttribute(item.catalogType || sourceType(tab.source || {}) || "")}"
                 data-focus-key="item:${escapeAttribute(`${item.id || ""}_${index}`)}"
                 data-item-index="${index}">
          <div class="seeall-card-poster-wrap">
            ${
              artwork
                ? `<img class="seeall-card-poster-image" ${posterFallbackAttributes(item)} src="${escapeAttribute(artwork)}" alt="" loading="${folderPosterLoadingMode()}" decoding="async" />`
                : `<div class="seeall-card-poster placeholder"></div>`
            }
            ${logo ? `<img class="folder-grid-logo" src="${escapeAttribute(logo)}" alt="" loading="lazy" decoding="async" onerror="this.remove()" />` : ""}
            ${renderTitleStatusBadge(item, this.watchedTitleIds)}
          </div>
          <div class="seeall-card-title" dir="auto">${escapeHtml(item.name || "Untitled")}</div>
          ${item.releaseInfo ? `<div class="seeall-card-year" dir="auto">${escapeHtml(item.releaseInfo)}</div>` : ""}
        </article>
      `;
    },
    renderTabbedGrid() {
      if (!this.container.querySelector(".folder-tab-content")) {
        const enterClass = ScreenUtils.routeEnterClass(this, this.folderRouteEnterPending, " nuvio-route-slide-enter");
        this.folderRouteEnterPending = false;
        this.renderedTabIndex = -1;
        this.gridPosterSettings = LayoutPreferences.get();
        const sizing = this.buildFolderPosterStyle({
          widthDp: Number(this.layoutPrefs?.posterCardWidthDp ?? DEFAULT_POSTER_WIDTH_DP),
          radiusDp: Number(this.layoutPrefs?.posterCardCornerRadiusDp ?? DEFAULT_POSTER_RADIUS_DP)
        });
        const tabs = this.tabs
          .map((tab, index) => {
            const label = tab.isAllTab ? I18n.t("collections_tab_all", {}, { fallback: "All" }) : tab.label;
            return `
              <button type="button" class="folder-detail-tab focusable${index === this.selectedTabIndex ? " is-selected" : ""}"
                      data-action="selectTab" data-tab-index="${index}" data-focus-key="tab:${index}">
                <span dir="auto">${escapeHtml(label || "")}</span>${this.renderTabTypeLabel(tab)}
              </button>
            `;
          })
          .join("");
        this.container.innerHTML = `
          <div class="folder-detail-shell${enterClass}" style="${escapeAttribute(sizing)}">
            <header class="folder-detail-header">
              ${this.renderFolderTitle()}
              ${this.tabs.length > 1 ? `<div class="folder-detail-tabs">${tabs}</div>` : ""}
            </header>
            <div class="folder-tab-content">
              <section class="seeall-grid"></section>
              <div class="folder-detail-status"></div>
            </div>
          </div>
        `;
      }
      const tab = this.getSelectedTab();
      const content = this.container.querySelector(".folder-tab-content");
      const grid = content.querySelector(".seeall-grid");
      const status = content.querySelector(".folder-detail-status");
      const tabChanged = this.renderedTabIndex !== this.selectedTabIndex;
      const focusedKey = this.container.querySelector(".focusable.focused")?.dataset.focusKey || "";
      if (tabChanged) {
        this.renderedTabIndex = this.selectedTabIndex;
        this.renderedGridCards = [];
        grid.innerHTML = "";
      }

      const items = tab?.items || [];
      // The grid grows as focus gets near its end, so a long tab does not mount at once.
      const cards = items
        .slice(0, Math.max(GRID_CARD_BATCH, Number(tab?.visibleItemCount || 0)))
        .map((item, index) => this.renderGridCard(item, index, tab));
      const toNode = (markup) => document.createRange().createContextualFragment(markup.trim()).firstChild;
      const added = [];
      cards.forEach((markup, index) => {
        if (this.renderedGridCards[index] === markup) {
          return;
        }
        if (index < this.renderedGridCards.length) {
          grid.replaceChild(toNode(markup), grid.children[index]);
        } else {
          added.push(markup.trim());
        }
      });
      grid.querySelector(".folder-grid-loading")?.remove();
      while (grid.children.length > cards.length) {
        grid.lastElementChild.remove();
      }
      if (tab?.loading && items.length) {
        added.push(`<div class="folder-grid-loading"><div class="seeall-card-poster-wrap">${renderLoadingIndicator()}</div></div>`);
      }
      grid.insertAdjacentHTML("beforeend", added.join(""));
      this.renderedGridCards = cards;

      const statusMarkup = items.length ? "" : tab?.loading ? renderLoadingIndicator() : escapeHtml(tab?.error || "");
      status.classList.toggle("is-delayed", Boolean(tab?.loading));
      status.hidden = !statusMarkup;
      if (status.dataset.state !== `${this.selectedTabIndex}:${Boolean(tab?.loading)}:${tab?.error || ""}`) {
        status.dataset.state = `${this.selectedTabIndex}:${Boolean(tab?.loading)}:${tab?.error || ""}`;
        status.innerHTML = statusMarkup;
      }

      this.buildNavigationModel();
      if (tabChanged) {
        content.scrollTop = Number(this.tabStates[this.selectedTabIndex]?.scrollTop || 0);
      }
      const focused = this.container.querySelector(".focusable.focused");
      if (!focused) {
        const scrollTop = content.scrollTop;
        this.lastFocusedKey = focusedKey || this.lastFocusedKey;
        this.restoreFocus();
        content.scrollTop = scrollTop;
      }
    },
    renderFollowLayout() {
      const modern = this.layoutMode === "modern";
      this.renderedLayoutMode = this.layoutMode;
      // Catalog sources resolve independently: like Home, an arriving row patches the
      // mounted page. The live state is kept for when the focused card is replaced.
      const canUpdateInPlace = hasMountedHomeDom(this.container);
      const liveFocusedNode = HomeScreen.getCurrentFocusedNode.call(this);
      const liveFocusedRow = liveFocusedNode?.closest(".home-row") || null;
      const liveFocusedRowTop = liveFocusedRow?.offsetTop;
      const liveFocusState = liveFocusedNode ? HomeScreen.captureCurrentContentFocusState.call(this) : null;
      const enterClass = ScreenUtils.routeEnterClass(this, this.folderRouteEnterPending, " nuvio-route-slide-enter");
      this.folderRouteEnterPending = false;
      this.rows = buildFolderSourceRows(this.tabs || [], {
        classic: !modern,
        renderStatus: (tab) => `<div class="folder-row-status">${tab.loading ? renderLoadingIndicator() : escapeHtml(tab.error)}</div>`
      });
      const modernLandscapePostersEnabled = Boolean(this.layoutPrefs?.modernLandscapePostersEnabled);
      const heroItem = modern ? this.heroItem || null : null;
      // Modern hides the hero indicators: one per folder title was only hidden DOM.
      this.heroCandidates = [heroItem].filter(Boolean);
      const payload = modern
        ? renderModernHomeLayout({
            rows: this.rows,
            heroItem,
            heroCandidates: this.heroCandidates,
            continueWatchingItems: [],
            continueWatchingLoading: false,
            continueWatchingLoadingCount: 0,
            // Enough to stay clear of the pagination check below: a lower limit would add a second batch at once.
            rowItemLimit: HOME_MAX_ITEMS_PER_ROW_DEFAULT,
            showHeroSection: Boolean(heroItem),
            showPosterLabels: false,
            showCatalogTypeSuffix: this.layoutPrefs?.catalogTypeSuffixEnabled !== false,
            preferLandscapePosters: modernLandscapePostersEnabled,
            focusedRowKey: "",
            focusedItemIndex: -1,
            expandFocusedPoster: false,
            buildModernHeroPresentation,
            renderContinueWatchingSection,
            createPosterCardMarkup,
            createSeeAllCardMarkup,
            formatCatalogRowTitle,
            watchedTitleIds: this.watchedTitleIds,
            rowMarkupCache: (this.rowMarkupCache = this.rowMarkupCache || new WeakMap()),
            mountedRowMarkups: canUpdateInPlace ? this.renderedRowMarkups : null,
            escapeHtml,
            escapeAttribute
          })
        : renderLegacyCatalogRowsMarkup(this.rows, {
            layoutMode: "classic",
            showCatalogAddonName: false,
            showCatalogTypeSuffix: this.layoutPrefs?.catalogTypeSuffixEnabled !== false,
            rowItemLimit: this.getRowItemLimit(),
            preferLandscapePosters: modernLandscapePostersEnabled,
            deferImages: false,
            loadMoreLabel: I18n.t("action_load_more", {}, { fallback: "Load More" }),
            watchedTitleIds: this.watchedTitleIds,
            mountedRowMarkups: canUpdateInPlace ? this.renderedRowMarkups : null
          });
      this.catalogSeeAllMap = payload.catalogSeeAllMap;
      const followsHome = this.viewMode === "FOLLOW_LAYOUT";
      const sizingStyle = modern
        ? buildModernHomeSizingStyle(this.layoutPrefs)
        : this.buildFolderPosterStyle(
            followsHome
              ? {
                  widthDp: Number(this.layoutPrefs?.posterCardWidthDp ?? DEFAULT_POSTER_WIDTH_DP) * CLASSIC_POSTER_SCALE,
                  radiusDp: Number(this.layoutPrefs?.posterCardCornerRadiusDp ?? DEFAULT_POSTER_RADIUS_DP)
                }
              : {}
          );
      const layoutClass = [
        `home-layout-${this.layoutMode}`,
        modern && modernLandscapePostersEnabled ? "home-modern-landscape-posters" : "",
        modern && this.layoutPrefs?.modernHeroFullScreenBackdropEnabled ? "home-modern-fullscreen-backdrop" : "",
        modern ? "" : "folder-detail-rows-shell",
        !modern && this.layoutPrefs?.focusedPosterBackdropExpandEnabled ? "home-poster-expand-enabled" : "",
        !modern && this.layoutPrefs?.classicFocusGradientEnabled ? "home-classic-focus-gradient" : ""
      ]
        .filter(Boolean)
        .join(" ");
      const domMarkup = `
          <div class="home-shell home-screen-shell ${layoutClass} folder-detail-home-shell" style="${escapeAttribute(sizingStyle)}">
            ${!modern && this.layoutPrefs?.classicFocusGradientEnabled ? renderClassicFocusBackdrop() : ""}
            ${modern || followsHome ? "" : `<header class="folder-detail-header">${this.renderFolderTitle()}</header>`}
            <main class="home-main home-screen-main">
              <div class="home-route-content${enterClass}">
                ${payload.domMarkup}
              </div>
            </main>
          </div>
        `;
      const changedRowKeys = this.rows
        .map((row) => row.homeCatalogKey)
        .filter((rowKey) => {
          const markupKey = modern ? escapeHtml(rowKey) : rowKey;
          return payload.rowMarkups.get(markupKey) !== this.renderedRowMarkups?.get(markupKey);
        });
      this.renderedRowMarkups = payload.rowMarkups;
      if (canUpdateInPlace || this.tabs.some((tab) => tab.loading)) {
        updateHomeDom(this.container, domMarkup, { incremental: canUpdateInPlace, focusedNode: liveFocusedNode });
      } else {
        // Nothing left to patch in (Back to a loaded folder): skip the copy kept for comparing.
        this.container.innerHTML = domMarkup;
      }
      const focusSurvived = Boolean(liveFocusedNode?.isConnected && liveFocusedNode.classList.contains("focused"));
      if (!focusSurvived) {
        HomeScreen.cancelModernCameraFollow.call(this, { stopAnimations: true });
        HomeScreen.cancelFocusedPosterFlow.call(this);
        this.expandedPosterNode = null;
      }
      ScreenUtils.indexFocusables(this.container);
      HomeScreen.buildNavigationModel.call(this);
      // A row filled while parked needs its real box for the pagination check below.
      this.homeRowWindow?.ensureRowKeysReady(changedRowKeys);
      HomeScreen.bindHomeViewportEvents.call(this);
      if (modern && modernLandscapePostersEnabled) {
        HomeScreen.applyCachedModernLandscapePosterMetrics.call(
          this,
          this.container.querySelector(".home-screen-shell.home-modern-landscape-posters")
        );
      } else if (modern) {
        HomeScreen.applyCachedModernPortraitPosterMetrics.call(
          this,
          this.container.querySelector(".home-screen-shell.home-layout-modern:not(.home-modern-landscape-posters)")
        );
      }
      if (!focusSurvived) {
        if (!liveFocusState || !HomeScreen.restoreFocusState.call(this, liveFocusState)) {
          this.restoreFocus();
        }
      } else if (liveFocusedRow && liveFocusedRow.offsetTop !== liveFocusedRowTop) {
        // An empty source above the focused row went away: follow the row to its new place.
        HomeScreen.ensureMainVerticalVisibility.call(this, liveFocusedNode, "down");
      }
      syncClassicFocusGradient(this, this.container.querySelector(".home-main .focusable.focused"));
      HomeScreen.scheduleModernRowFadeUpdate.call(this, { refreshMetrics: true });
      this.setupModernTrackScrollPagination();
      HomeScreen.applyHeroToDom.call(this);
      HomeScreen.ensureHomeTruncationObservers.call(this);
      HomeScreen.scheduleHomeTruncationUpdate.call(this);
    },
    setupModernTrackScrollPagination() {
      HomeScreen.teardownModernTrackScrollPagination.call(this);
      if (!this.useHomeFollowLayout || !this.container) {
        return;
      }
      const tracks = Array.from(this.container.querySelectorAll(".home-row .home-track"));
      this._trackScrollHandlers = this._trackScrollHandlers || new Map();
      tracks.forEach((track) => {
        const rowKey = String(track.dataset.trackRowKey || "");
        if (!rowKey || this._trackScrollHandlers.has(track)) {
          return;
        }
        const handler = () => {
          // A parked track has no width to measure and would always look near its end.
          if (this._trackPaginationInFlight?.has(rowKey) || track.closest(`.${HOME_ROW_PARKED_CLASS}`)) {
            return;
          }
          const cards = track.querySelectorAll(".home-content-card:not(.home-poster-card-loading)");
          const firstCard = cards[0];
          const cardWidth = firstCard ? firstCard.offsetWidth : 230;
          const nearEndThreshold = (cardWidth + 24) * 4;
          const distanceFromEnd = track.scrollWidth - (track.scrollLeft + track.clientWidth);
          if (distanceFromEnd > nearEndThreshold) {
            return;
          }
          void this.loadMoreFollowLayoutRow(rowKey, track);
        };
        this._trackScrollHandlers.set(track, handler);
        track.addEventListener("scroll", handler, { passive: true });
        handler();
      });
    }
  };
}
