import { registerHomeDomNodes } from "../home/homeDomUpdate.js";
import { fetchModernHeroTmdbEnrichment } from "../home/homeScreenHelpers-06-resolve-trailer-source.js";
import * as internals from "./folderDetailScreen.js";

export function createFolderDetailScreenMethods04() {
  const { Router, ScreenUtils, TmdbSettingsStore, HomeScreen, LayoutPreferences, createPosterCardMarkup, fetchSourceItems } = internals;

  return {
    appendFollowLayoutCards(rowIndex, track) {
      const rowData = this.rows?.[rowIndex];
      const items = rowData?.result?.data?.items || [];
      const startIndex = track?.isConnected ? track.querySelectorAll(".home-poster-card:not(.home-poster-card-loading)").length : 0;
      if (!startIndex || startIndex >= items.length) {
        return false;
      }
      const nextItems = items.slice(startIndex, startIndex + this.getRowItemLimit());
      const posterSettings = LayoutPreferences.get();
      const newMarkup = nextItems
        .map((item, index) =>
          createPosterCardMarkup(
            item,
            rowIndex,
            startIndex + index,
            rowData.type || "movie",
            rowData,
            this.layoutMode !== "modern",
            this.layoutMode,
            false,
            Boolean(this.layoutPrefs?.modernLandscapePostersEnabled),
            false,
            this.watchedTitleIds,
            posterSettings
          )
        )
        .join("");
      const fragment = document.createRange().createContextualFragment(newMarkup);
      registerHomeDomNodes(Array.from(fragment.children));
      track.insertBefore(fragment, track.querySelector(".home-seeall-card"));
      this.tabs[rowData.folderTabIndex].visibleItemCount = startIndex + nextItems.length;
      ScreenUtils.indexFocusables(track);
      HomeScreen.buildNavigationModel.call(this);
      return true;
    },
    async loadMoreFollowLayoutRow(rowKey, track, { requested = false } = {}) {
      const rowIndex = (this.rows || []).findIndex((row) => String(row?.homeCatalogKey || "") === String(rowKey || ""));
      const rowData = rowIndex >= 0 ? this.rows[rowIndex] : null;
      const tabIndex = Number(rowData?.folderTabIndex ?? -1);
      const tab = this.tabs?.[tabIndex] || null;
      if (!rowData || !tab || tab.isAllTab) {
        return;
      }
      // Android keeps every loaded title in the row and asks for the next page
      // near the end of all of them, so show what is already loaded first.
      if (
        this.appendFollowLayoutCards(rowIndex, track) ||
        tab.loading ||
        !tab.hasMore ||
        (tab.nextPageFailed && !requested) ||
        (this.layoutMode !== "modern" && !requested)
      ) {
        return;
      }
      this._trackPaginationInFlight = this._trackPaginationInFlight || new Set();
      this._trackPaginationInFlight.add(rowKey);
      const token = this.folderLoadToken;
      this.tabs[tabIndex] = { ...tab, loading: true, error: "", nextPageFailed: false };
      try {
        const nextPage = Math.max(1, Number(tab.page || 1) + 1);
        const result = await fetchSourceItems(tab.source, nextPage, Number(tab.nextSkip || 0));
        if (token !== this.folderLoadToken || Router.getCurrent() !== "folderDetail") {
          return;
        }
        const existing = Array.isArray(tab.items) ? tab.items : [];
        const seen = new Set(existing.map((item) => `${item.type}:${item.id}`));
        const incoming = (result.items || []).filter((item) => {
          const key = `${item.type}:${item.id}`;
          if (!item.id || seen.has(key)) {
            return false;
          }
          seen.add(key);
          return true;
        });
        const merged = [...existing, ...incoming];
        const hasMore = Boolean(result.hasMore && incoming.length);
        this.tabs[tabIndex] = {
          ...this.tabs[tabIndex],
          items: merged,
          hasMore,
          supportsSkip: result.supportsSkip !== false,
          skipStep: Number(result.skipStep || tab.skipStep || 100),
          page: Number(result.page || nextPage),
          nextSkip: Number.isFinite(Number(result.nextSkip)) ? Math.max(0, Math.trunc(Number(result.nextSkip))) : Number(tab.nextSkip || 0),
          loading: false,
          error: "",
          nextPageFailed: false
        };
        this.rebuildAllTab();
        // The track outlives a render that lands while the page loads, its row object does not.
        const liveRowData = this.rows?.[rowIndex]?.result?.data;
        if (liveRowData) {
          liveRowData.items = merged;
          liveRowData.hasMore = hasMore;
          liveRowData.supportsSkip = result.supportsSkip !== false;
          liveRowData.skipStep = Number(result.skipStep || tab.skipStep || 100);
          liveRowData.currentPage = Number(result.page || nextPage);
          liveRowData.nextSkip = Number.isFinite(Number(result.nextSkip))
            ? Math.max(0, Math.trunc(Number(result.nextSkip)))
            : Number(tab.nextSkip || 0);
        }
        this.appendFollowLayoutCards(rowIndex, track);
      } catch (error) {
        if (token !== this.folderLoadToken || Router.getCurrent() !== "folderDetail") {
          return;
        }
        this.tabs[tabIndex] = {
          ...this.tabs[tabIndex],
          loading: false,
          error: String(error?.message || "Could not load source"),
          nextPageFailed: true
        };
        this.rebuildAllTab();
        if (rowData?.result) {
          rowData.result.status = "error";
        }
        console.warn("Folder track pagination failed", rowKey, error);
      } finally {
        this._trackPaginationInFlight?.delete(rowKey);
      }
    },
    // The last card of a classic row: Android loads the next page into the row.
    async openCatalogSeeAllFromNode(node) {
      const track = node?.closest?.(".home-track");
      const rowKey = String(track?.dataset.trackRowKey || "");
      const token = this.folderLoadToken;
      if (!rowKey || this._trackPaginationInFlight?.has(rowKey)) {
        return;
      }
      const firstNewIndex = track.querySelectorAll(".home-poster-card").length;
      await this.loadMoreFollowLayoutRow(rowKey, track, { requested: true });
      if (token !== this.folderLoadToken || Router.getCurrent() !== "folderDetail") {
        return;
      }
      const target = track.querySelectorAll(".home-poster-card")[firstNewIndex];
      if (target && node.classList.contains("focused")) {
        HomeScreen.focusNode.call(this, node, target, "right");
      }
      this.render();
    },
    mergeHeroIntoFolderTabs(itemId, mergedHero) {
      const mergeItems = (items = []) =>
        (Array.isArray(items) ? items : []).map((item) => {
          return String(item?.id || "") === String(itemId || "") ? { ...item, ...mergedHero } : item;
        });
      this.tabs = (this.tabs || []).map((tab) => ({
        ...tab,
        items: mergeItems(tab.items)
      }));
      this.sourceTabs = (this.sourceTabs || []).map((tab) => ({
        ...tab,
        items: mergeItems(tab.items)
      }));
    },
    mergeHeroIntoCatalogState(itemId, mergedHero) {
      HomeScreen.mergeHeroIntoCatalogState.call(this, itemId, mergedHero);
      this.mergeHeroIntoFolderTabs(itemId, mergedHero);
    },
    // Unlike Home, Android's folder asks the addons only for what TMDB lacks: the
    // whole title, or its artwork when the TMDB one is off and it has no logo.
    async fetchHeroMetadata(hero, itemType, { focused = false } = {}) {
      const tmdbEnrichment = await fetchModernHeroTmdbEnrichment(hero, itemType);
      const artworkOnly = Boolean(tmdbEnrichment) && !TmdbSettingsStore.get().useArtwork && !hero.logo;
      if ((tmdbEnrichment && !artworkOnly) || LayoutPreferences.get().preferExternalMetaAddonDetail === false) {
        return [tmdbEnrichment, null];
      }
      const [, result] = await HomeScreen.fetchHeroMetadata.call(this, hero, itemType, { focused, tmdb: false });
      if (result?.status !== "success" || !result.data) {
        // Android asks once per focused title: an empty answer keeps the list data.
        return [tmdbEnrichment, focused ? { status: "success", data: {} } : null];
      }
      const { name, description, background, logo, genres, imdbRating, releaseInfo } = result.data;
      const data = artworkOnly
        ? { background, logo }
        : { localizedName: name === "Untitled" ? "" : name, description, background, logo, genres, imdbRating, releaseInfo };
      return [tmdbEnrichment, { status: "success", data }];
    },
    async enrichCurrentHeroAsync(hero, focusToken = Number(this.heroFocusToken || 0), options = {}) {
      if (!this.useHomeFollowLayout || hero?.heroMetaEnriched) {
        return;
      }
      return HomeScreen.enrichCurrentHeroAsync.call(this, hero, focusToken, { ...options, routeName: "folderDetail" });
    }
  };
}
