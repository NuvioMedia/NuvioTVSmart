import { registerHomeDomNodes } from "../home/homeDomUpdate.js";
import * as internals from "./folderDetailScreen.js";

export function createFolderDetailScreenMethods04() {
  const {
    Router,
    ScreenUtils,
    TmdbService,
    TmdbSettingsStore,
    TmdbMetadataService,
    HomeScreen,
    LayoutPreferences,
    createPosterCardMarkup,
    firstNonEmpty,
    hasTmdbItemId,
    buildEnrichedTmdbItem,
    fetchSourceItems
  } = internals;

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
      if (this.appendFollowLayoutCards(rowIndex, track) || tab.loading || !tab.hasMore || (this.layoutMode !== "modern" && !requested)) {
        return;
      }
      this._trackPaginationInFlight = this._trackPaginationInFlight || new Set();
      this._trackPaginationInFlight.add(rowKey);
      const token = this.folderLoadToken;
      this.tabs[tabIndex] = { ...tab, loading: true, error: "" };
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
          error: ""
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
          error: String(error?.message || "Could not load source")
        };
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
    async enrichCurrentHeroAsync(hero, focusToken = Number(this.heroFocusToken || 0), options = {}) {
      if (!this.useHomeFollowLayout) {
        return;
      }
      if (!hero || !hero.id || hero.heroSource === "continueWatching" || hero.heroSource === "collection" || hero.heroMetaEnriched) {
        return;
      }
      if (!hasTmdbItemId(hero)) {
        return HomeScreen.enrichCurrentHeroAsync.call(this, hero, focusToken, {
          ...options,
          routeName: "folderDetail"
        });
      }

      const itemId = String(hero.id || "");
      const itemType = String(hero.type || hero.apiType || "movie");
      const deferCommit = Boolean(options?.deferCommit);
      const token = (this.heroEnrichmentToken = Number(this.heroEnrichmentToken || 0) + 1);
      const matchesHero = (candidate) => {
        return String(candidate?.id || "") === itemId && String(candidate?.type || candidate?.apiType || "movie") === itemType;
      };
      const canCommitHero = () => {
        if (Number(this.heroEnrichmentToken) !== token || Number(this.heroFocusToken || 0) !== Number(focusToken || 0)) {
          return false;
        }
        if (!deferCommit) {
          return matchesHero(this.heroItem);
        }
        return Router.getCurrent() === "folderDetail" && matchesHero(this.getNodeHeroSource(this.getCurrentFocusedNode()));
      };
      const commitHero = (resolvedHero, { merge = false } = {}) => {
        if (!canCommitHero()) {
          return false;
        }
        this.heroItem = resolvedHero;
        if (merge) {
          HomeScreen.mergeHeroIntoCatalogState.call(this, itemId, resolvedHero);
          this.mergeHeroIntoFolderTabs(itemId, resolvedHero);
        }
        HomeScreen.applyHeroToDom.call(this);
        return true;
      };
      try {
        const settings = TmdbSettingsStore.get();
        const tmdbId = await TmdbService.ensureTmdbId(firstNonEmpty(hero.tmdbId, hero.id), itemType);
        if (!tmdbId) {
          commitHero({
            ...(deferCommit ? hero : this.heroItem),
            heroMetaEnriched: true,
            heroMetaEnriching: false
          });
          return;
        }
        const enriched = await TmdbMetadataService.fetchEnrichment({
          tmdbId,
          contentType: itemType,
          language: settings.language
        });
        if (!canCommitHero()) {
          return;
        }
        const sourceHero = deferCommit ? hero : this.heroItem;
        const mergedHero = enriched
          ? {
              ...sourceHero,
              ...buildEnrichedTmdbItem(sourceHero, enriched, settings),
              heroMetaEnriched: true,
              heroMetaEnriching: false
            }
          : { ...sourceHero, heroMetaEnriched: true, heroMetaEnriching: false };
        commitHero(mergedHero, { merge: true });
      } catch (_error) {
        commitHero({
          ...(deferCommit ? hero : this.heroItem),
          heroMetaEnriched: true,
          heroMetaEnriching: false
        });
      }
    }
  };
}
