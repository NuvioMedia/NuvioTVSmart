import { focusWithoutAutoScroll } from "../../components/sidebarNavigation.js";
import * as internals from "./folderDetailScreen.js";

// A source that resolves to nothing drops its row without a trace, so the
// Debug Console needs provider, type and catalog to tell which request failed.
function folderSourceLogLabel(source = {}) {
  return [
    source.provider || source.addonId || "addon",
    source.tmdbSourceType || source.type || source.apiType || "",
    source.catalogId || source.tmdbId || ""
  ]
    .map((part) => String(part || ""))
    .filter(Boolean)
    .join(":");
}

export function createFolderDetailScreenMethods02() {
  const { Router, ScreenUtils, HomeScreen, groupNodesByOffsetTop, fetchSourceItems } = internals;

  return {
    async loadTab(tabIndex, { append = false, background = false, loadToken = null, retryFailed = false } = {}) {
      const token = loadToken == null ? this.folderLoadToken : loadToken;
      if (token !== this.folderLoadToken || Router.getCurrent() !== "folderDetail") {
        return;
      }
      const tab = this.tabs[tabIndex];
      if (!tab || tab.isAllTab || (tab.loading && !background) || (append && tab.nextPageFailed && !retryFailed)) {
        return;
      }
      if (!background) {
        this.tabs[tabIndex] = { ...tab, loading: true, error: "", nextPageFailed: false };
        this.rebuildAllTab();
        if (append) {
          this.scheduleRender();
        } else {
          this.render();
        }
      }
      try {
        const nextPage = append ? Math.max(1, Number(tab.page || 1) + 1) : 1;
        const requestSkip = append ? Number(tab.nextSkip || 0) : 0;
        const result = await fetchSourceItems(tab.source, nextPage, requestSkip);
        if (token !== this.folderLoadToken || Router.getCurrent() !== "folderDetail") {
          return;
        }
        const existing = append ? this.tabs[tabIndex].items || [] : [];
        const seen = new Set(existing.map((item) => `${item.type}:${item.id}`));
        const incoming = (result.items || []).filter((item) => {
          const key = `${item.type}:${item.id}`;
          if (!item.id || seen.has(key)) {
            return false;
          }
          seen.add(key);
          return true;
        });
        if (!append && !incoming.length) {
          console.warn("Folder source returned no items", folderSourceLogLabel(tab.source));
        }
        this.tabs[tabIndex] = {
          ...this.tabs[tabIndex],
          items: append ? [...existing, ...incoming] : incoming,
          hasMore: Boolean(result.hasMore && incoming.length),
          supportsSkip: result.supportsSkip !== false,
          skipStep: Number(result.skipStep || this.tabs[tabIndex].skipStep || 100),
          page: Number(result.page || nextPage),
          nextSkip: Number.isFinite(Number(result.nextSkip))
            ? Math.max(0, Math.trunc(Number(result.nextSkip)))
            : append
              ? Number(this.tabs[tabIndex].nextSkip || 0)
              : 0,
          loading: false,
          error: "",
          nextPageFailed: false
        };
        if (!this.heroItem) {
          this.heroItem = this.tabs[tabIndex].items[0] || null;
        }
      } catch (error) {
        if (token !== this.folderLoadToken || Router.getCurrent() !== "folderDetail") {
          return;
        }
        const errorMessage = String(error?.message || "Could not load source");
        console.warn("Folder source failed", folderSourceLogLabel(tab.source), errorMessage);
        this.tabs[tabIndex] = {
          ...this.tabs[tabIndex],
          loading: false,
          error: errorMessage,
          nextPageFailed: append
        };
      }
      if (token !== this.folderLoadToken || Router.getCurrent() !== "folderDetail") {
        return;
      }
      this.rebuildAllTab();
      const refreshWatchedPromise = background ? null : this.refreshWatchedTitleIds();
      if (background || append) {
        this.scheduleRender();
      } else {
        this.render();
      }
      void refreshWatchedPromise?.then(() => {
        if (token !== this.folderLoadToken || Router.getCurrent() !== "folderDetail") {
          return;
        }
        if (background || append) {
          this.scheduleRender();
        } else {
          this.render();
        }
      });
    },
    getSelectedTab() {
      return this.tabs[this.selectedTabIndex] || null;
    },
    buildNavigationModel() {
      if (this.useHomeFollowLayout) {
        return HomeScreen.buildNavigationModel.call(this);
      }
      const rows = [];
      const tabNodes = Array.from(this.container?.querySelectorAll(".folder-detail-tab.focusable") || []);
      if (tabNodes.length) {
        rows.push(tabNodes);
      }
      rows.push(...groupNodesByOffsetTop(Array.from(this.container?.querySelectorAll(".seeall-card.focusable") || [])));
      rows.forEach((rowNodes, rowIndex) => {
        rowNodes.forEach((node, colIndex) => {
          node.dataset.navRow = String(rowIndex);
          node.dataset.navCol = String(colIndex);
        });
      });
      this.navModel = { rows };
    },
    focusNode(target) {
      if (this.useHomeFollowLayout && arguments.length > 1) {
        return HomeScreen.focusNode.call(this, ...arguments);
      }
      if (!target) {
        return false;
      }
      if (target.closest(".folder-detail-tab")) {
        this.rememberTabState();
      }
      this.container?.querySelectorAll(".focusable.focused").forEach((node) => {
        if (node !== target) {
          node.classList.remove("focused");
        }
      });
      target.classList.add("focused");
      focusWithoutAutoScroll(target);
      this.lastFocusedKey = String(target.dataset.focusKey || this.lastFocusedKey || "");
      const tab = target.closest(".folder-detail-tab");
      const tabBar = this.container?.querySelector(".folder-detail-tabs");
      tabBar?.classList.toggle("has-focus", Boolean(tab));
      if (tab) {
        const left = tab.offsetLeft;
        if (left < tabBar.scrollLeft || left + tab.offsetWidth > tabBar.scrollLeft + tabBar.clientWidth) {
          tabBar.scrollLeft = left - (tabBar.clientWidth - tab.offsetWidth) / 2;
        }
        this.selectTab(Number(tab.dataset.tabIndex || 0));
        return true;
      }
      const content = this.container?.querySelector(".folder-tab-content");
      if (content) {
        const top = target.offsetTop;
        const bottom = top + target.offsetHeight;
        if (target.dataset.navRow === this.navModel?.rows.find((row) => row[0]?.matches(".seeall-card"))?.[0].dataset.navRow) {
          content.scrollTop = 0;
        } else if (top < content.scrollTop + 100) {
          content.scrollTop = Math.max(0, top - 100);
        } else if (bottom > content.scrollTop + content.clientHeight - 100) {
          content.scrollTop = bottom - content.clientHeight + 100;
        }
      }
      return true;
    },
    // Android keeps the focused title at the start of a classic row.
    ensureTrackHorizontalVisibility(target, direction = null, layoutAdjustment = 0) {
      const track = this.layoutMode === "classic" ? target?.closest?.(".home-track") : null;
      if (!track) {
        HomeScreen.ensureTrackHorizontalVisibility.call(this, target, direction, layoutAdjustment);
        return;
      }
      this.animateScroll(track, "x", target.offsetLeft - this.getTrackViewportMetrics(track).leftPadding, this.getScrollDuration(160));
    },
    // Each tab keeps its own scroll position and focused title.
    rememberTabState() {
      const content = this.container?.querySelector(".folder-tab-content");
      if (!content || this.renderedTabIndex < 0) {
        return;
      }
      const focusedKey = this.container.querySelector(".seeall-card.focused")?.dataset.focusKey;
      const previous = this.tabStates[this.renderedTabIndex];
      this.tabStates[this.renderedTabIndex] = {
        scrollTop: Number(content.scrollTop || 0),
        focusKey: focusedKey || previous?.focusKey || ""
      };
    },
    // Android opens a tab as soon as it gets focus. The grid follows on the
    // shared render timer, so running along the tabs does not build each one.
    selectTab(tabIndex) {
      if (tabIndex === this.selectedTabIndex) {
        return;
      }
      this.selectedTabIndex = tabIndex;
      this.container?.querySelectorAll(".folder-detail-tab").forEach((node, index) => {
        node.classList.toggle("is-selected", index === tabIndex);
      });
      this.scheduleRender();
    },
    restoreFocus() {
      if (this.useHomeFollowLayout) {
        const current = this.container?.querySelector(".home-main .focusable.focused") || null;
        if (current) {
          return;
        }
        const identityTarget = this.findRestoredFocusedItem();
        // With the same card still in its row, restore the page and row scroll too. Setting only the
        // focus leaves the page at the top, and the next key starts from the rows shown there.
        const savedState = this.restoredFollowLayoutFocusState;
        if (
          identityTarget &&
          savedState?.rowKey &&
          HomeScreen.getNodeRowKey.call(this, identityTarget) === savedState.rowKey &&
          HomeScreen.restoreFocusState.call(this, savedState)
        ) {
          // Leaving mid-scroll saves an unfinished row position.
          this.ensureTrackHorizontalVisibility(this.lastMainFocus);
          this.restoredFocusedItem = null;
          this.restoredFollowLayoutFocusState = null;
          return;
        }
        if (identityTarget) {
          HomeScreen.setFocusedNode.call(this, identityTarget);
          this.lastMainFocus = identityTarget;
          HomeScreen.rememberMainRowFocus.call(this, identityTarget);
          this.ensureTrackHorizontalVisibility(identityTarget);
          HomeScreen.ensureMainVerticalVisibility.call(this, identityTarget, "down");
          HomeScreen.scheduleModernHeroUpdate.call(this, identityTarget);
          HomeScreen.scheduleFocusedPosterFlow.call(this, identityTarget);
          this.restoredFocusedItem = null;
          this.restoredFollowLayoutFocusState = null;
          return;
        }
        if (this.restoredFollowLayoutFocusState && HomeScreen.restoreFocusState.call(this, this.restoredFollowLayoutFocusState)) {
          this.restoredFollowLayoutFocusState = null;
          return;
        }
        // Android focuses the first row, whichever source answers first.
        const firstCard = this.container?.querySelector(".home-poster-card.focusable");
        const rowsAbove = (this.rows || []).slice(0, Number(firstCard?.dataset.rowIndex || 0));
        if (!this.hasUserInteractedSinceHomePaint && rowsAbove.some((row) => row.result?.status === "loading")) {
          return;
        }
        ScreenUtils.setInitialFocus(this.container, HomeScreen.getInitialFocusSelector.call(this));
        const target = this.container?.querySelector(".home-main .focusable.focused") || null;
        if (target) {
          this.lastMainFocus = target;
          HomeScreen.scheduleModernHeroUpdate.call(this, target);
          HomeScreen.scheduleFocusedPosterFlow.call(this, target);
        }
        return;
      }
      const escapedKey = this.lastFocusedKey ? String(this.lastFocusedKey).replace(/["\\]/g, "\\$&") : "";
      const target =
        (escapedKey ? this.container?.querySelector(`.focusable[data-focus-key="${escapedKey}"]`) : null) ||
        this.container?.querySelector(".folder-detail-tab.is-selected") ||
        this.container?.querySelector(".seeall-card.focusable") ||
        null;
      if (target) {
        this.focusNode(target);
      }
    },
    findRestoredFocusedItem() {
      const descriptor = this.restoredFocusedItem;
      if (!descriptor?.itemId || !this.container) {
        return null;
      }
      const candidates = Array.from(this.container.querySelectorAll(".focusable[data-item-id]")).filter(
        (node) =>
          String(node.dataset.itemId || "") === descriptor.itemId &&
          (!descriptor.itemType || String(node.dataset.itemType || "") === descriptor.itemType)
      );
      if (!candidates.length) {
        return null;
      }
      if (descriptor.rowKey) {
        const sameRow = candidates.find((node) => String(node.closest("[data-row-key]")?.dataset?.rowKey || "") === descriptor.rowKey);
        if (sameRow) {
          return sameRow;
        }
      }
      return candidates[0];
    }
  };
}
