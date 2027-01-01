import { posterItemFromNode, PosterOptionsDialogController } from "../../components/posterOptionsMenu.js";
import * as internals from "./folderDetailScreen.js";

const GRID_HOLD_DELAY_MS = 650;

export function createFolderDetailScreenMethods05() {
  const { Router, ScreenUtils, HomeScreen, isBackEvent } = internals;

  const openDetail = (dataset) => {
    Router.navigate("detail", {
      itemId: dataset.itemId || "",
      itemType: dataset.itemType || dataset.catalogType || "movie",
      fallbackTitle: dataset.itemTitle || "Untitled",
      fallbackPoster: dataset.posterSrc || "",
      fallbackBackground: dataset.backdropSrc || "",
      addonBaseUrl: dataset.addonBaseUrl || "",
      addonId: dataset.addonId || "",
      addonName: dataset.addonName || "",
      catalogType: dataset.catalogType || dataset.itemType || "movie"
    });
  };

  return {
    async onKeyDown(event) {
      if (isBackEvent(event)) {
        event?.preventDefault?.();
        if (this.consumeBackRequest()) {
          return;
        }
        Router.back();
        return;
      }
      if (this.useHomeFollowLayout) {
        HomeScreen.onKeyDown.call(this, event);
        return;
      }
      const current = this.container?.querySelector(".focusable.focused") || null;
      if (!current) {
        return;
      }
      const code = Number(event?.keyCode || 0);
      if (code === 13) {
        event?.preventDefault?.();
        if (String(current.dataset.action || "") === "selectTab") {
          this.selectTab(Number(current.dataset.tabIndex || 0));
          this.tabStates[this.selectedTabIndex] = { scrollTop: 0, focusKey: "" };
          this.container.querySelector(".folder-tab-content").scrollTop = 0;
          return;
        }
        if (!event?.repeat && !this.gridHoldTimer) {
          this.gridHoldTimer = setTimeout(() => {
            this.gridHoldTimer = null;
            void this.openGridPosterOptions(current);
          }, GRID_HOLD_DELAY_MS);
        }
        return;
      }
      this.cancelGridHold();
      const direction = code === 37 ? -1 : code === 39 ? 1 : 0;
      if (direction !== 0 && current.matches(".folder-detail-tab.focusable")) {
        event?.preventDefault?.();
        const tabs = Array.from(this.container?.querySelectorAll(".folder-detail-tab.focusable") || []);
        const currentIndex = tabs.indexOf(current);
        this.focusNode(tabs[Math.max(0, Math.min(tabs.length - 1, currentIndex + direction))] || current);
        return;
      }
      if (code === 38 || code === 40 || code === 37 || code === 39) {
        event?.preventDefault?.();
        const onTabs = current.matches(".folder-detail-tab.focusable");
        if (onTabs && code === 40 && this.folderDetailRenderTimer) {
          // The grid of the tab just reached is still to be drawn.
          this.render();
        }
        const row = Number(current.dataset.navRow || 0);
        const col = Number(current.dataset.navCol || 0);
        if (code === 37 || code === 39) {
          const rowNodes = this.navModel.rows[row] || [];
          this.focusNode(rowNodes[Math.max(0, Math.min(rowNodes.length - 1, col + (code === 39 ? 1 : -1)))] || current);
          return;
        }
        const nextRowNodes = this.navModel.rows[row + (code === 40 ? 1 : -1)] || null;
        if (nextRowNodes?.length) {
          this.focusNode(
            (onTabs ? this.findTabEntryCard() : null) ||
              nextRowNodes.find((node) => node.matches(".folder-detail-tab.is-selected")) ||
              nextRowNodes[Math.max(0, Math.min(nextRowNodes.length - 1, col))]
          );
        } else if (code !== 40) {
          return;
        }
        // Prefetch only within two rows of the loaded grid's end. A Down press
        // near the top must not fetch every source and rebuild the entire grid.
        // Keep the last row eligible so a failed page can be retried with Down.
        const selected = this.getSelectedTab();
        if (code !== 40 || onTabs || row + 1 < this.navModel.rows.length - 2) {
          return;
        }
        const mounted = this.renderedGridCards?.length || 0;
        if (mounted < (selected?.items?.length || 0)) {
          selected.visibleItemCount = mounted * 2;
          this.scheduleRender();
          return;
        }
        const onLastRow = row >= this.navModel.rows.length - 1;
        const retryableSourceTabs = selected?.isAllTab
          ? this.tabs.slice(1).filter((tab) => tab.hasMore && !tab.loading && (!tab.nextPageFailed || onLastRow))
          : [];
        if (selected?.isAllTab) {
          if (!selected.hasMore && !retryableSourceTabs.length) {
            return;
          }
          await Promise.all(
            this.tabs.slice(1).map((tab, index) => {
              if (tab.hasMore && !tab.loading && (!tab.nextPageFailed || onLastRow)) {
                return this.loadTab(index + 1, { append: true, retryFailed: onLastRow });
              }
              return Promise.resolve();
            })
          );
        } else if (selected?.hasMore && !selected.loading && (!selected.nextPageFailed || onLastRow)) {
          await this.loadTab(this.selectedTabIndex, { append: true, retryFailed: onLastRow });
        }
      }
    },
    // Down from the tabs goes back to the title last focused in that tab.
    findTabEntryCard() {
      const focusKey = this.tabStates?.[this.selectedTabIndex]?.focusKey;
      return focusKey
        ? Array.from(this.container?.querySelectorAll(".seeall-card.focusable") || []).find((node) => node.dataset.focusKey === focusKey)
        : null;
    },
    cancelGridHold() {
      if (this.gridHoldTimer) {
        clearTimeout(this.gridHoldTimer);
        this.gridHoldTimer = null;
      }
    },
    async openGridPosterOptions(node) {
      if (!this.gridPosterOptions) {
        this.gridPosterOptions = new PosterOptionsDialogController({
          onDetails: (item) =>
            openDetail({
              itemId: item.id,
              itemType: item.type,
              itemTitle: item.title,
              posterSrc: item.poster,
              backdropSrc: item.background,
              addonBaseUrl: item.addonBaseUrl,
              addonId: item.addonId,
              addonName: item.addonName,
              catalogType: item.catalogType
            }),
          onDismiss: () => {
            if (Router.getCurrent() === "folderDetail") {
              this.restoreFocus();
            }
          },
          onChanged: () => {
            const token = this.folderLoadToken;
            void this.refreshWatchedTitleIds().then(() => {
              if (token === this.folderLoadToken) {
                this.scheduleRender();
              }
            });
          }
        });
      }
      return this.gridPosterOptions.open(posterItemFromNode(node), { itemIndex: Number(node.dataset.itemIndex || -1) });
    },
    onKeyUp(event) {
      if (this.useHomeFollowLayout) {
        HomeScreen.onKeyUp.call(this, event);
        return;
      }
      if (Number(event?.keyCode || 0) === 13 && this.gridHoldTimer) {
        this.cancelGridHold();
        openDetail(this.container.querySelector(".seeall-card.focused")?.dataset || {});
      }
    },
    prepareHomeReturnAnimation() {
      HomeScreen.pendingCollectionRouteReturnAnimation = true;
    },
    consumeBackRequest() {
      if (this.useHomeFollowLayout) {
        if (this._homeHoldDialog) {
          this._homeHoldDialog.destroy();
          if (this.continueWatchingMenu) {
            HomeScreen.dismissContinueWatchingMenu.call(this);
          } else if (this.posterHoldMenu || this.posterListPicker) {
            if (this.posterListPicker) {
              this.posterListPicker = null;
            }
            HomeScreen.dismissPosterHoldMenu.call(this);
          } else {
            this._homeHoldDialog = null;
            HomeScreen.unlockHomeHoldFocus.call(this);
          }
          this.suppressHoldMenuEnterUntilKeyUp = false;
          return true;
        }
        if (this.continueWatchingMenu) {
          HomeScreen.closeContinueWatchingMenu.call(this);
          this.suppressHoldMenuEnterUntilKeyUp = false;
          return true;
        }
        if (this.posterHoldMenu) {
          HomeScreen.closePosterHoldMenu.call(this);
          this.suppressHoldMenuEnterUntilKeyUp = false;
          return true;
        }
        if (this.posterListPicker) {
          this.posterListPicker = null;
          HomeScreen.unlockHomeHoldFocus.call(this);
          this.suppressHoldMenuEnterUntilKeyUp = false;
          return true;
        }
        if (HomeScreen.stopFullscreenHeroTrailer.call(this) || HomeScreen.focusRowStart.call(this)) {
          return true;
        }
      } else {
        if (this.gridPosterOptions?.dialog) {
          this.gridPosterOptions.destroy();
          return true;
        }
        // Back in the grid first returns to the selected tab.
        const selectedTab = this.container?.querySelector(".folder-detail-tab.is-selected");
        if (selectedTab && this.container.querySelector(".seeall-card.focused")) {
          this.focusNode(selectedTab);
          return true;
        }
      }
      this.prepareHomeReturnAnimation();
      return false;
    },
    cleanup() {
      this.folderLoadToken = (this.folderLoadToken || 0) + 1;
      this._trackPaginationInFlight?.clear?.();
      this.cancelScheduledRender();
      this.cancelGridHold();
      this.gridPosterOptions?.destroy({ restoreFocus: false });
      this.gridPosterOptions = null;
      if (this.useHomeFollowLayout) {
        this.homeRowWindow?.destroy?.();
        this.homeRowWindow = null;
        this.homeRowWindowRoot = null;
        this.rowMarkupCache = null;
        this.renderedRowMarkups = null;
        HomeScreen.cancelPendingContinueWatchingEnter?.call(this);
        HomeScreen.cancelPendingContinueWatchingHold?.call(this);
        this.suppressHoldMenuEnterUntilKeyUp = false;
        this.pointerHoldStartedAt = 0;
        this.pointerHoldDownStamp = 0;
        this.pointerHoldSwallowClick = false;
        HomeScreen.destroyHomeHoldDialog?.call(this);
        HomeScreen.unlockHomeHoldFocus?.call(this);
        this.continueWatchingMenu = null;
        this.posterHoldMenu = null;
        this.posterListPicker = null;
        this.sidebarExpanded = false;
        HomeScreen.cancelModernCameraFollow?.call(this, { stopAnimations: true });
        HomeScreen.cancelAllScrollAnimations?.call(this);
        if (this._mainVertRaf) {
          globalThis.cancelAnimationFrame?.(this._mainVertRaf);
          this._mainVertRaf = null;
        }
        if (this._mainClassicVertRaf) {
          globalThis.cancelAnimationFrame?.(this._mainClassicVertRaf);
          this._mainClassicVertRaf = null;
        }
        if (this._trackHorizRaf) {
          globalThis.cancelAnimationFrame?.(this._trackHorizRaf);
          this._trackHorizRaf = null;
        }
        HomeScreen.endModernVerticalFastScroll?.call(this, { land: false });
        HomeScreen.stopHeroRotation?.call(this);
        HomeScreen.cancelPendingHeroFocus?.call(this);
        HomeScreen.cancelFocusedPosterFlow?.call(this);
        HomeScreen.clearFocusedPosterFlowState?.call(this);
        HomeScreen.collapseFocusedPoster?.call(this);
        HomeScreen.clearHomeTrailerLayers?.call(this);
        HomeScreen.teardownModernTrackScrollPagination?.call(this);
        if (this.homeViewportFocusSyncTimer) {
          clearTimeout(this.homeViewportFocusSyncTimer);
          this.homeViewportFocusSyncTimer = null;
        }
        if (this.homeViewportScrollFrame) {
          globalThis.cancelAnimationFrame?.(this.homeViewportScrollFrame);
          this.homeViewportScrollFrame = 0;
        }
        if (this.boundHomeViewport && this.boundHomeViewportScrollHandler) {
          this.boundHomeViewport.removeEventListener("scroll", this.boundHomeViewportScrollHandler, true);
        }
        this.boundHomeViewport = null;
        if (this.boundHomeEventContainer) {
          if (this.boundHomeFocusInHandler) {
            this.boundHomeEventContainer.removeEventListener("focusin", this.boundHomeFocusInHandler);
          }
          if (this.boundHomeClickHandler) {
            this.boundHomeEventContainer.removeEventListener("click", this.boundHomeClickHandler);
          }
          if (this.boundHomeMouseDownHandler) {
            this.boundHomeEventContainer.removeEventListener("mousedown", this.boundHomeMouseDownHandler);
          }
          if (this.boundHomeMouseUpHandler) {
            this.boundHomeEventContainer.removeEventListener("mouseup", this.boundHomeMouseUpHandler);
          }
          if (this.boundHomeMouseOutHandler) {
            this.boundHomeEventContainer.removeEventListener("mouseout", this.boundHomeMouseOutHandler);
          }
          if (this.boundHomeMouseMoveHandler) {
            this.boundHomeEventContainer.removeEventListener("mousemove", this.boundHomeMouseMoveHandler);
            this.boundHomeEventContainer.removeEventListener("pointermove", this.boundHomeMouseMoveHandler);
          }
          if (this.boundHomeMouseOverHandler) {
            this.boundHomeEventContainer.removeEventListener("mouseover", this.boundHomeMouseOverHandler);
          }
          if (this.boundHomeWheelHandler) {
            this.boundHomeEventContainer.removeEventListener("wheel", this.boundHomeWheelHandler);
          }
          this.boundHomeEventContainer = null;
        }
      } else {
        this.navModel = { rows: [] };
      }
      ScreenUtils.hide(this.container);
    }
  };
}
