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
  const { Router, ScreenUtils, HomeScreen, normalizeItem, buildHeroDisplay, groupNodesByOffsetTop, fetchSourceItems } = internals;

  return {
    async loadTab(tabIndex, { append = false, background = false, loadToken = null } = {}) {
      const token = loadToken == null ? this.folderLoadToken : loadToken;
      if (token !== this.folderLoadToken || Router.getCurrent() !== "folderDetail") {
        return;
      }
      const tab = this.tabs[tabIndex];
      if (!tab || tab.isAllTab || (tab.loading && !background)) {
        return;
      }
      if (!background) {
        this.tabs[tabIndex] = { ...tab, loading: true, error: "" };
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
          error: ""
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
          error: errorMessage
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
      if (this.viewMode === "TABBED_GRID") {
        const tabNodes = Array.from(this.container?.querySelectorAll(".folder-detail-tab.focusable") || []);
        if (tabNodes.length) {
          rows.push(tabNodes);
        }
        const cardNodes = Array.from(this.container?.querySelectorAll(".seeall-card.focusable") || []);
        groupNodesByOffsetTop(cardNodes).forEach((rowNodes) => {
          if (rowNodes.length) {
            rows.push(rowNodes);
          }
        });
      } else {
        const rowTracks = Array.from(this.container?.querySelectorAll(".folder-row-track") || []);
        rowTracks.forEach((track) => {
          const cards = Array.from(track.querySelectorAll(".seeall-card.focusable"));
          if (cards.length) {
            rows.push(cards);
          }
        });
      }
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
      this.container?.querySelectorAll(".focusable.focused").forEach((node) => {
        if (node !== target) {
          node.classList.remove("focused");
        }
      });
      target.classList.add("focused");
      target.focus();
      if (String(target.dataset.action || "") === "openDetail") {
        const posterNode = target.querySelector(".seeall-card-poster-image");
        const posterSrc = target.dataset.posterSrc || posterNode?.dataset.artworkSrc || posterNode?.getAttribute("src") || "";
        const item = normalizeItem({
          id: target.dataset.itemId || "",
          type: target.dataset.itemType || "movie",
          name: target.dataset.itemTitle || "Untitled",
          poster: posterSrc,
          background: target.dataset.backdropSrc || posterSrc,
          logo: target.dataset.logoSrc || "",
          releaseInfo: target.dataset.releaseInfo || "",
          description: target.dataset.description || ""
        });
        if (item?.id) {
          this.heroItem = item;
          this.applyHeroToDom();
        }
      }
      const shell = this.container?.querySelector(".seeall-shell");
      const rowTrack = target.closest(".folder-row-track");
      if (rowTrack instanceof HTMLElement) {
        const left = target.offsetLeft;
        const right = left + target.offsetWidth;
        if (left < rowTrack.scrollLeft + 40) {
          rowTrack.scrollLeft = Math.max(0, left - 40);
        } else if (right > rowTrack.scrollLeft + rowTrack.clientWidth - 40) {
          rowTrack.scrollLeft = right - rowTrack.clientWidth + 40;
        }
      }
      const focusOnTab = target.closest(".folder-detail-tab");
      if (shell && (focusOnTab || target.closest(".seeall-grid") || target.closest(".folder-detail-rows"))) {
        // Android TV keeps the folder header and tab bar fully visible: the first
        // row and the tabs snap to the top instead of using the 100px scroll margin.
        if (focusOnTab || Number(target.dataset.navRow) === 0) {
          shell.scrollTop = 0;
          this.savedScrollTop = 0;
        } else {
          const top = target.offsetTop;
          const bottom = top + target.offsetHeight;
          if (top < shell.scrollTop + 100) {
            shell.scrollTop = Math.max(0, top - 100);
          } else if (bottom > shell.scrollTop + shell.clientHeight - 100) {
            shell.scrollTop = bottom - shell.clientHeight + 100;
          }
          this.savedScrollTop = shell.scrollTop;
        }
      }
      this.lastFocusedKey = String(target.dataset.focusKey || this.lastFocusedKey || "");
      return true;
    },
    applyHeroToDom() {
      if (this.useHomeFollowLayout) {
        return HomeScreen.applyHeroToDom.call(this);
      }
      const hero = buildHeroDisplay(this.heroItem);
      if (!hero) {
        return;
      }
      const root = this.container;
      const backdrop = root?.querySelector?.(".folder-follow-hero-backdrop");
      const logo = root?.querySelector?.(".folder-follow-hero-logo");
      const title = root?.querySelector?.(".folder-follow-hero-title");
      const meta = root?.querySelector?.(".folder-follow-hero-meta");
      const description = root?.querySelector?.(".folder-follow-hero-description");
      if (backdrop) {
        if (hero.backdrop) {
          backdrop.setAttribute("src", hero.backdrop);
        } else {
          backdrop.removeAttribute("src");
        }
      }
      if (logo) {
        if (hero.logo) {
          logo.setAttribute("src", hero.logo);
          logo.removeAttribute("hidden");
        } else {
          logo.setAttribute("hidden", "hidden");
        }
      }
      if (title) {
        title.textContent = hero.title || "Untitled";
        title.classList.toggle("is-hidden", Boolean(hero.logo));
      }
      if (meta) {
        meta.textContent = hero.meta.join("  •  ");
      }
      if (description) {
        description.textContent = hero.description || " ";
      }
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
          HomeScreen.restoreModernFocusState.call(this, savedState)
        ) {
          // Leaving mid-scroll saves an unfinished row position.
          HomeScreen.ensureTrackHorizontalVisibility.call(this, this.lastMainFocus);
          this.restoredFocusedItem = null;
          this.restoredFollowLayoutFocusState = null;
          return;
        }
        if (identityTarget) {
          HomeScreen.setFocusedNode.call(this, identityTarget);
          this.lastMainFocus = identityTarget;
          HomeScreen.rememberMainRowFocus.call(this, identityTarget);
          HomeScreen.ensureTrackHorizontalVisibility.call(this, identityTarget);
          HomeScreen.ensureMainVerticalVisibility.call(this, identityTarget, "down");
          HomeScreen.scheduleModernHeroUpdate.call(this, identityTarget);
          HomeScreen.scheduleFocusedPosterFlow.call(this, identityTarget);
          this.restoredFocusedItem = null;
          this.restoredFollowLayoutFocusState = null;
          return;
        }
        if (this.restoredFollowLayoutFocusState && HomeScreen.restoreModernFocusState.call(this, this.restoredFollowLayoutFocusState)) {
          this.restoredFollowLayoutFocusState = null;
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
        this.findRestoredFocusedItem() ||
        (escapedKey ? this.container?.querySelector(`.focusable[data-focus-key="${escapedKey}"]`) : null) ||
        this.container?.querySelector(".folder-detail-tab.focusable") ||
        this.container?.querySelector(".seeall-card.focusable") ||
        null;
      if (!target) {
        return;
      }
      const shell = this.container?.querySelector(".seeall-shell");
      if (shell) {
        shell.scrollTop = Number(this.savedScrollTop || 0);
      }
      Object.entries(this.restoredTrackScrollStates || {}).forEach(([rowKey, scrollLeft]) => {
        const track = Array.from(this.container?.querySelectorAll(".folder-row-track[data-row-key]") || []).find(
          (node) => String(node.dataset.rowKey || "") === String(rowKey)
        );
        if (track) {
          track.scrollLeft = Number(scrollLeft || 0);
        }
      });
      this.focusNode(target);
      this.restoredFocusedItem = null;
      if (shell) {
        shell.scrollTop = Number(this.savedScrollTop || 0);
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
