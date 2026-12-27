import * as internals from "./searchScreen.js";

export function createSearchScreenMethods01() {
  const {
    searchPosterStyle,
    Router,
    ScreenUtils,
    watchedItemsRepository,
    watchedTitleStateRepository,
    LayoutPreferences,
    SearchHistoryStore,
    Platform,
    getSidebarProfileState,
    renderRootSidebar,
    buildWatchedTitleIdSet,
    isTitleItemWatched,
    renderTitleStatusBadge,
    renderTitleWatchedBadge,
    renderLoadingIndicator,
    escapeHtml,
    t,
    getInputSelectionSnapshot,
    restoreInputSelection,
    buildRowStateKey,
    getHomeTrackScrollLeft
  } = internals;

  return {
    getRouteStateKey() {
      return "route:search";
    },
    clearRouteStateOnMount(params = {}) {
      const incomingQuery = String(params.query || "").trim();
      if (!incomingQuery) {
        return false;
      }
      const previousQuery = String(this.query || "").trim();
      return Boolean(previousQuery && previousQuery !== incomingQuery);
    },
    captureRouteState() {
      this.captureLiveViewState();
      const content = this.container?.querySelector(".search-content");
      const rowScrollLeftByKey = {};
      Array.from(this.container?.querySelectorAll(".search-results-row") || []).forEach((rowNode) => {
        const rowKey = String(rowNode.dataset.rowKey || "").trim();
        const track = rowNode.querySelector(".search-results-track");
        if (rowKey && track) {
          rowScrollLeftByKey[rowKey] = getHomeTrackScrollLeft(track);
        }
      });
      const focused = this.container?.querySelector(".focusable.focused");
      return {
        query: String(this.query || ""),
        mode: String(this.mode || "idle"),
        rows: Array.isArray(this.rows)
          ? this.rows.map((row, index) => ({
              ...row,
              stateKey: row.stateKey || buildRowStateKey(row, index)
            }))
          : [],
        searchError: String(this.searchError || ""),
        focusZone: String(this.focusZone || "content"),
        lastContentFocus: this.lastContentFocus ? { ...this.lastContentFocus } : null,
        sidebarExpanded: Boolean(this.sidebarExpanded),
        sidebarFocusIndex: Number.isFinite(this.sidebarFocusIndex) ? this.sidebarFocusIndex : 0,
        pillIconOnly: Boolean(this.pillIconOnly),
        contentScrollTop: Number(content?.scrollTop || 0),
        rowScrollLeftByKey,
        rowFocusedIndexByKey: this.rowFocusedIndexByKey ? { ...this.rowFocusedIndexByKey } : {},
        pendingAutoFocusResults: false,
        voiceSearchSupported: Boolean(this.voiceSearchSupported),
        focusedAction: String(focused?.dataset?.action || ""),
        focusedRowKey: String(focused?.dataset?.rowKey || ""),
        focusedItemId: String(focused?.dataset?.itemId || ""),
        focusedNavZone: String(focused?.dataset?.navZone || ""),
        focusedNavRow: Number(focused?.dataset?.navRow || 0),
        focusedNavCol: Number(focused?.dataset?.navCol || 0)
      };
    },
    hydrateFromRouteState(restoredState = null, params = {}) {
      const incomingQuery = String(params.query || "").trim();
      const hasExplicitQuery = Boolean(incomingQuery);
      const snapshot = restoredState && typeof restoredState === "object" ? restoredState : null;
      this.query = hasExplicitQuery ? incomingQuery : String(snapshot?.query || "").trim();
      this.mode = hasExplicitQuery
        ? incomingQuery.length >= 2
          ? "search"
          : "idle"
        : String(snapshot?.mode || (this.query.length >= 2 ? "search" : "idle"));
      this.rows = Array.isArray(snapshot?.rows)
        ? snapshot.rows.map((row, index) => ({
            ...row,
            stateKey: row.stateKey || buildRowStateKey(row, index)
          }))
        : [];
      this.searchError = String(snapshot?.searchError || "");
      this.focusZone = String(snapshot?.focusZone || this.focusZone || "content");
      this.lastContentFocus = snapshot?.lastContentFocus ? { ...snapshot.lastContentFocus } : this.lastContentFocus || null;
      this.sidebarExpanded = Boolean(this.layoutPrefs?.modernSidebar && snapshot?.sidebarExpanded);
      this.sidebarFocusIndex = Number.isFinite(snapshot?.sidebarFocusIndex) ? snapshot.sidebarFocusIndex : 0;
      this.pillIconOnly = Boolean(snapshot?.pillIconOnly);
      this.contentScrollTop = Number(snapshot?.contentScrollTop || 0);
      this.rowScrollLeftByKey =
        snapshot?.rowScrollLeftByKey && typeof snapshot.rowScrollLeftByKey === "object" ? { ...snapshot.rowScrollLeftByKey } : {};
      this.rowFocusedIndexByKey =
        snapshot?.rowFocusedIndexByKey && typeof snapshot.rowFocusedIndexByKey === "object" ? { ...snapshot.rowFocusedIndexByKey } : {};
      this.pendingAutoFocusResults = false;
      this.resultsQuery = null;
      this.restoredFocusedDescriptor = snapshot
        ? {
            action: String(snapshot.focusedAction || ""),
            rowKey: String(snapshot.focusedRowKey || ""),
            itemId: String(snapshot.focusedItemId || ""),
            navZone: String(snapshot.focusedNavZone || ""),
            navRow: Number(snapshot.focusedNavRow || 0),
            navCol: Number(snapshot.focusedNavCol || 0)
          }
        : null;
    },
    cancelScheduledRender() {
      if (this.renderFrame) {
        cancelAnimationFrame(this.renderFrame);
        this.renderFrame = null;
      }
    },
    cancelScheduledInputSearch() {
      if (this.inputSearchTimer) {
        clearTimeout(this.inputSearchTimer);
        this.inputSearchTimer = null;
      }
    },
    requestRender() {
      if (!this.container || Router.getCurrent() !== "search") {
        return;
      }
      if (this.renderFrame) {
        return;
      }
      this.renderFrame = requestAnimationFrame(() => {
        this.renderFrame = null;
        if (!this.container || Router.getCurrent() !== "search") {
          return;
        }
        this.render();
      });
    },
    async refreshWatchedTitleIds(items = null) {
      const refreshToken = (this.watchedRefreshToken = (this.watchedRefreshToken || 0) + 1);
      const watchedItems = await watchedItemsRepository.getAll(5000).catch(() => []);
      const catalogItems = Array.isArray(items) ? items : (this.rows || []).flatMap((row) => (Array.isArray(row?.items) ? row.items : []));
      const projectedItems = await watchedTitleStateRepository
        .getTitleWatchedItems(catalogItems, {
          baseWatchedItems: watchedItems,
          limit: 5000
        })
        .catch(() => watchedItems);
      // The first page may arrive before the history: the newest refresh knows more titles.
      if (refreshToken !== this.watchedRefreshToken) {
        return;
      }
      const nextIds = buildWatchedTitleIdSet(projectedItems);
      const previousIds = this.watchedTitleIds;
      let changed = !previousIds || previousIds.size !== nextIds.size;
      if (!changed) {
        for (const id of nextIds) {
          if (!previousIds.has(id)) {
            changed = true;
            break;
          }
        }
      }
      this.watchedTitleIds = nextIds;
      if (changed) {
        this.watchedBadgesDirty = true;
      }
    },
    captureLiveViewState() {
      const content = this.container?.querySelector(".search-content");
      if (content) {
        this.contentScrollTop = Number(content.scrollTop || 0);
      }
      const nextRowScroll = {};
      Array.from(this.container?.querySelectorAll(".search-results-row") || []).forEach((rowNode) => {
        const rowKey = String(rowNode.dataset.rowKey || "");
        const track = rowNode.querySelector(".search-results-track");
        if (rowKey && track) {
          nextRowScroll[rowKey] = getHomeTrackScrollLeft(track);
        }
      });
      if (Object.keys(nextRowScroll).length) {
        this.rowScrollLeftByKey = {
          ...(this.rowScrollLeftByKey || {}),
          ...nextRowScroll
        };
      }
    },
    async mount(params = {}, navigationContext = {}) {
      this.container = document.getElementById("search");
      ScreenUtils.show(this.container);
      this.searchRouteEnterPending = true;
      this.activationGuardUntil = Date.now() + 220;
      this.lastSearchInputWasVoice = false;
      this.searchBackToFieldLatched = false;
      this.layoutPrefs = LayoutPreferences.get();
      const sidebarProfilePromise = getSidebarProfileState().catch((err) => {
        console.warn("Search sidebar profile failed to load", err);
        return null;
      });
      try {
        this.sidebarProfile = await getSidebarProfileState({ cacheOnly: true });
      } catch (err) {
        console.warn("Search cached sidebar profile failed to load", err);
        this.sidebarProfile = null;
      }
      this.sidebarExpanded = false;
      this.focusZone = "content";
      this.sidebarFocusIndex = 0;
      this.rows = [];
      this.recentSearches = SearchHistoryStore.list();
      this.lastContentFocus = null;
      this.contentScrollTop = 0;
      this.rowScrollLeftByKey = {};
      this.rowFocusedIndexByKey = {};
      this.restoredFocusedDescriptor = null;
      // TV platforms provide voice input through their native keyboard/IME, not
      // through a supported Web Speech API that an in-app button can start.
      this.voiceSearchSupported =
        Platform.isBrowser() &&
        typeof window !== "undefined" &&
        (typeof window.SpeechRecognition === "function" || typeof window.webkitSpeechRecognition === "function");
      this.voiceSearchActive = false;
      this.voiceRecognition = this.voiceRecognition || null;
      this.searchToastTimer = null;
      this.inputSearchTimer = null;
      this.imeDismissed = false;
      this.posterOptionsMenu = null;
      this.posterOptionsController = null;
      this.pendingPosterOptionsFocusId = "";
      this.pendingPosterHoldTarget = null;
      this.pendingPosterHoldTimer = null;
      this.hydrateFromRouteState(navigationContext?.restoredState || null, params);
      if (!navigationContext?.isBackNavigation) {
        this.focusZone = "content";
        this.sidebarExpanded = false;
        this.sidebarFocusIndex = 0;
        this.pillIconOnly = false;
      }
      this.loadToken = (this.loadToken || 0) + 1;
      this.cancelActiveSearchRequests();
      const routeLoadToken = this.loadToken;
      const watchedTitleIdsPromise = this.refreshWatchedTitleIds();
      const hasExplicitQuery = Boolean(String(params.query || "").trim());
      const restoredQuery = String(navigationContext?.restoredState?.query || "").trim();
      const shouldUseRestoredState = Boolean(
        navigationContext?.restoredState && (!hasExplicitQuery || restoredQuery === String(params.query || "").trim())
      );
      if (this.mode === "search" && !shouldUseRestoredState) {
        this.pendingSearchToken = routeLoadToken;
      }
      if (!shouldUseRestoredState) {
        this.watchedTitleIds = new Set();
      }
      // Android composes the search surface before catalog and watched-state IO
      // completes. Paint the Smart TV shell now so the native input and sidebar
      // remain usable while the row request runs in the background.
      this.render();

      void sidebarProfilePromise.then((profile) => {
        if (!profile || routeLoadToken !== this.loadToken || Router.getCurrent() !== "search") {
          return;
        }
        // The profile/avatar is cosmetic. Do not replace the search DOM after
        // the user starts typing; the next render will use the refreshed value.
        this.sidebarProfile = profile;
      });

      // Android watches the history next to the content load: a slow tracking service
      // only delays the badges.
      void watchedTitleIdsPromise.then(() => {
        if (
          !shouldUseRestoredState &&
          this.watchedBadgesDirty &&
          this.rows.length &&
          routeLoadToken === this.loadToken &&
          Router.getCurrent() === "search"
        ) {
          this.updateResultsView();
        }
      });
      void (async () => {
        try {
          if (!shouldUseRestoredState) {
            await this.reloadRows();
            return;
          }
          await watchedTitleIdsPromise;
          if (routeLoadToken === this.loadToken && Router.getCurrent() === "search") {
            this.requestRender();
          }
        } catch (err) {
          if (routeLoadToken !== this.loadToken || Router.getCurrent() !== "search") {
            return;
          }
          console.error("searchScreen: Failed to load rows", err);
          this.rows = [];
          this.render();
        }
      })();
    },
    renderLoading() {
      this.container.innerHTML = `
          <div class="home-shell search-screen-shell${this.searchRouteEnterPending ? " search-route-enter" : ""}" style="${searchPosterStyle(this.layoutPrefs)}">
            ${renderRootSidebar({
              selectedRoute: "search",
              profile: this.sidebarProfile,
              layout: this.layoutPrefs,
              expanded: Boolean(this.sidebarExpanded),
              pillIconOnly: Boolean(this.pillIconOnly)
            })}
            <main class="home-main search-content search-loading-shell">
              <div class="search-loading">
                ${renderLoadingIndicator()}
                <span>${escapeHtml(t("discover_loading", {}, "Loading..."))}</span>
              </div>
            </main>
          </div>
        `;
      this.searchRouteEnterPending = false;
    },
    async reloadRows() {
      const token = this.loadToken;
      const query = this.query;
      this.searchError = "";
      let rows;
      if (this.mode === "search" && this.query.length >= 2) {
        this.pendingSearchToken = token;
        this.syncSearchPending();
        try {
          rows = await this.searchRows(query, {
            token,
            onRowsPublished: (rows) => {
              if (token !== this.loadToken) return;
              this.rows = rows;
              this.resultsQuery = query;
              this.updateResultsView();
            }
          });
        } catch (err) {
          if (token === this.loadToken) {
            this.searchError = t("search_error_load_addons_failed", {}, "Failed to load addons");
            this.pendingSearchToken = null;
            this.syncSearchPending();
          }
          throw err;
        }
      } else if (this.mode === "discover") {
        rows = await this.loadDiscoverRows();
      } else {
        rows = [];
      }
      if (token !== this.loadToken) return;
      this.pendingSearchToken = null;
      this.rows = rows;
      this.resultsQuery = query;
      void this.refreshWatchedTitleIds().then(() => {
        if (token === this.loadToken && Router.getCurrent() === "search") {
          this.updateResultsView();
        }
      });
      this.updateResultsView();
    },
    /** Covers the typing debounce and the catalogs still answering, as on Android TV. */
    isSearchPending() {
      const isWaitingToRun = Boolean(this.inputSearchTimer) && String(this.query || "").trim().length >= 2;
      return isWaitingToRun || (this.pendingSearchToken != null && this.pendingSearchToken === this.loadToken);
    },
    /** Adds or removes the skeleton rows without touching the input, the focus or the rows on screen. */
    syncSearchPending() {
      const content = this.container?.querySelector(".search-content");
      const header = content?.querySelector(".search-header");
      if (!header) return;
      const pending = this.isSearchPending();
      const skeletons = Array.from(content.querySelectorAll(".search-skeleton-row"));
      if (pending === skeletons.length > 0) return;
      if ((this.rows || []).length) {
        if (pending) {
          content.insertAdjacentHTML("beforeend", this.renderSkeletonRows(1));
        } else {
          skeletons.forEach((node) => node.remove());
        }
        return;
      }
      if (!this.isSearchInputEditingActive()) {
        this.requestRender();
        return;
      }
      while (header.nextSibling) {
        header.nextSibling.remove();
      }
      content.insertAdjacentHTML("beforeend", this.renderRows());
      ScreenUtils.indexFocusables(this.container);
      this.buildNavigationModel();
      this.bindActionEvents();
    },
    shouldPatchResultsWithoutReplacingInput() {
      return this.isSearchInputEditingActive() && !this.pendingAutoFocusResults;
    },
    hasFocusedResultCard() {
      const focused = this.container?.querySelector?.(".focusable.focused");
      return Boolean(focused?.classList?.contains("search-result-card"));
    },
    updateResultsView() {
      if (this.shouldPatchResultsWithoutReplacingInput() || this.hasFocusedResultCard()) {
        this.renderResultsOnly();
        return;
      }
      this.captureLiveViewState();
      this.requestRender();
    },
    updateRenderedResultBadges() {
      const rows = Array.isArray(this.rows) ? this.rows : [];
      const rowByKey = new Map();
      rows.forEach((row, index) => {
        rowByKey.set(row.stateKey || buildRowStateKey(row, index), row);
      });
      const rowNodes = Array.from(this.container?.querySelectorAll?.(".search-results-row") || []);
      rowNodes.forEach((rowNode) => {
        const row = rowByKey.get(String(rowNode.dataset?.rowKey || ""));
        if (!row) return;
        const items = Array.isArray(row.items) ? row.items : [];
        const cards = Array.from(rowNode.querySelectorAll?.(".search-result-card[data-action='openDetail']") || []);
        cards.forEach((card, index) => {
          const item = items[index];
          const wrap = card.querySelector?.(".search-result-poster-wrap");
          if (!item || !wrap) return;
          const badge =
            typeof renderTitleStatusBadge === "function"
              ? renderTitleStatusBadge(item, this.watchedTitleIds)
              : isTitleItemWatched(item, this.watchedTitleIds)
                ? renderTitleWatchedBadge()
                : "";
          const existing = wrap.querySelector?.(".title-watched-badge, .title-library-badge") || null;
          const existingHtml = existing?.outerHTML || "";
          if (badge === existingHtml) return;
          existing?.remove?.();
          if (badge) {
            wrap.insertAdjacentHTML?.("beforeend", badge);
          }
        });
      });
    },
    renderResultsOnly() {
      const content = this.container?.querySelector(".search-content");
      const header = content?.querySelector(".search-header");
      const input = this.container?.querySelector("#searchInput");
      if (!content || !header || !input) {
        this.requestRender();
        return;
      }
      const preserveInputEditing =
        document.activeElement === input || Boolean(this.imeDismissed && this.container?.querySelector(".focusable.focused") === input);
      const selectionSnapshot = preserveInputEditing ? null : getInputSelectionSnapshot(input);
      const focusedBefore = this.container?.querySelector(".focusable.focused") || null;
      const rows = Array.isArray(this.rows) ? this.rows : [];
      const resultsQuery = String(this.resultsQuery || "");
      const canReconcile =
        rows.length > 0 &&
        typeof content.querySelectorAll === "function" &&
        typeof content.insertAdjacentHTML === "function" &&
        typeof this.renderRow === "function";
      let focusedResultPreserved = false;
      if (canReconcile) {
        let sibling = header.nextSibling;
        while (sibling) {
          const next = sibling.nextSibling;
          if (!sibling.classList?.contains?.("search-results-row")) {
            sibling.remove?.();
          }
          sibling = next;
        }
        const existingRows = Array.from(content.querySelectorAll(".search-results-row"));
        const existingByKey = new Map();
        existingRows.forEach((node) => {
          const key = String(node.dataset?.rowKey || "");
          if (key && String(node.dataset?.resultsQuery || "") === resultsQuery) {
            existingByKey.set(key, node);
          }
        });
        const desired = rows.map((row, index) => ({
          row,
          index,
          key: row.stateKey || buildRowStateKey(row, index)
        }));
        const desiredKeys = new Set(desired.map((entry) => entry.key));
        existingRows.forEach((node) => {
          const key = String(node.dataset?.rowKey || "");
          const matchesQuery = String(node.dataset?.resultsQuery || "") === resultsQuery;
          if (!matchesQuery || !desiredKeys.has(key)) {
            node.remove?.();
          }
        });
        desired.forEach((entry, index) => {
          if (existingByKey.has(entry.key)) return;
          const html = this.renderRow(entry.row, entry.index);
          let anchor = null;
          for (let next = index + 1; next < desired.length; next += 1) {
            const candidate = existingByKey.get(desired[next].key);
            if (candidate && candidate.isConnected !== false && content.contains?.(candidate) !== false) {
              anchor = candidate;
              break;
            }
          }
          if (anchor?.insertAdjacentHTML) {
            anchor.insertAdjacentHTML("beforebegin", html);
          } else {
            content.insertAdjacentHTML("beforeend", html);
          }
        });
        if (this.isSearchPending()) {
          content.insertAdjacentHTML("beforeend", this.renderSkeletonRows(1));
        }
        if (this.watchedBadgesDirty) {
          this.updateRenderedResultBadges();
        }
        this.watchedBadgesDirty = false;
        const focusedAfter = this.container?.querySelector(".focusable.focused") || null;
        focusedResultPreserved = Boolean(
          focusedBefore &&
          focusedBefore === focusedAfter &&
          focusedBefore.isConnected !== false &&
          this.container?.contains?.(focusedBefore) !== false &&
          focusedBefore.classList?.contains("search-result-card")
        );
      } else {
        while (header.nextSibling) {
          header.nextSibling.remove();
        }
        content.insertAdjacentHTML("beforeend", this.renderRows());
        this.watchedBadgesDirty = false;
      }
      ScreenUtils.indexFocusables(this.container);
      this.updateSearchClearButton?.();
      this.buildNavigationModel();
      this.bindActionEvents();
      // Keep the live IME value untouched while only the result siblings are refreshed.
      // `this.query` is normalized for catalog requests and may omit a trailing space
      // that the user has just entered and is still editing.
      // Re-focusing an input that is already being edited can interrupt the TV IME
      // composition even though this results-only update leaves the input in place.
      if (!preserveInputEditing && !focusedResultPreserved) {
        input.focus?.();
        this.focusNode(this.container?.querySelector(".focusable.focused") || null, input);
        restoreInputSelection(input, selectionSnapshot);
      }
      this.pendingAutoFocusResults = false;
    }
  };
}
