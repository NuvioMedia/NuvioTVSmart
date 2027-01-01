import { registerHomeDomNodes } from "./homeDomUpdate.js";
import {
  HOME_LAZY_IMAGE_LIFECYCLE_SELECTOR,
  HOME_LAZY_IMAGE_ROW_SELECTOR
} from "./homeScreenHelpers-01-modern-sidebar-pill-auto-collapse-ms.js";
import { renderModernCatalogRow } from "./modernHomeLayout.js";

// A cold Home mounted every card of every catalog before the viewer could see
// two rows of them, and each catalog that landed paid for the whole DOM again.
// Rows away from the focus mount one card, which already gives the row its real
// height, and get the rest before they can be seen: when focus or scrolling
// comes near, or one row at a time while the TV is idle.
export const HOME_COMPACT_CW_CARDS = 10;
const LEADING_FULL_ROWS = 3;
const ROWS_AROUND_FOCUS = 2;
const IDLE_START_DELAY_MS = 300;
const IDLE_INPUT_QUIET_MS = 500;
const IDLE_LOADING_WAIT_MS = 6000;
const FAR_ROWS_FLUSH_MS = 600;
const MIN_ROWS_BEFORE_BATCHING = 6;

function rowKeyOf(row) {
  return String(row?.homeCatalogKey || "");
}

function rowHasCards(row) {
  return Boolean(row?.result?.data?.items?.length || row?.loadingItems?.length);
}

export function selectCompactHomeRowKeys(rows, focusedRowKey, completedRowKeys) {
  // An empty catalog keeps its place in the list but draws nothing.
  const shownRows = rows.filter(rowHasCards);
  const focusedIndex = focusedRowKey
    ? shownRows.findIndex((row) => rowKeyOf(row) === focusedRowKey)
    : -1;
  const compact = new Set();
  shownRows.forEach((row, index) => {
    const key = rowKeyOf(row);
    const nearFocus = focusedIndex >= 0 && Math.abs(index - focusedIndex) <= ROWS_AROUND_FOCUS;
    if (key && index >= LEADING_FULL_ROWS && !nearFocus && !completedRowKeys?.has(key)) {
      compact.add(key);
    }
  });
  return compact;
}

export function createHomeRowCompletionMethods({ isHomeActive }) {
  return {
    resetHomeRowCompletion() {
      this.cancelHomeRowCompletion();
      this.homeCompletedRowKeys = new Set();
      this.homeCompactRowKeys = null;
      this.homeRowRenderContext = null;
      this.homeCwCompact = true;
      this.homeRowCompletionStartedAt = 0;
    },
    cancelHomeRowCompletion() {
      if (this.homeRowIdleTask) {
        globalThis.cancelIdleCallback?.(this.homeRowIdleTask.id);
        this.homeRowIdleTask = null;
      }
      clearTimeout(this.homeRowCompletionTimer);
      this.homeRowCompletionTimer = null;
      clearTimeout(this.homeFarRowsTimer);
      this.homeFarRowsTimer = null;
      this.homeFarRows = null;
    },
    // Adds the missing cards of one mounted row in place, leaving the DOM and the
    // remembered markup exactly as a full render of that row would.
    completeHomeRow(rowKey) {
      if (!this.homeCompactRowKeys?.has(rowKey)) {
        return false;
      }
      const context = this.homeRowRenderContext;
      const rowIndex = (this.rows || []).findIndex((row) => rowKeyOf(row) === rowKey);
      const compact =
        context && rowIndex >= 0
          ? renderModernCatalogRow(this.rows[rowIndex], rowIndex, context)
          : null;
      this.homeCompactRowKeys.delete(rowKey);
      this.homeCompletedRowKeys.add(rowKey);
      const section = this.navModel?.rowSectionByKey?.get(rowKey);
      const track = section?.querySelector(".home-track");
      const full =
        context && rowIndex >= 0
          ? renderModernCatalogRow(this.rows[rowIndex], rowIndex, context)
          : null;
      const mounted = full && this.renderedRowMarkups?.get(full.escapedRowKey);
      // The mounted card may come from data that a deferred render has yet to
      // replace: only that render can update it.
      if (!track?.isConnected || !mounted || mounted !== compact.markup) {
        this.requestRender();
        return true;
      }
      if (mounted === full.markup) {
        return true;
      }
      const template = document.createElement("template");
      template.innerHTML = full.markup;
      const cards = Array.from(template.content.querySelectorAll(".home-content-card"));
      const mountedCount = track.querySelectorAll(".home-content-card").length;
      // Its data changed since it was mounted (a skeleton that is now a catalog):
      // the regular in-place render reconciles it.
      if (track.querySelector(".home-poster-card-loading") || mountedCount >= cards.length) {
        this.requestRender();
        return true;
      }
      const added = cards.slice(mountedCount);
      const navRow = this.navModel.rows.indexOf(this.navModel.rowNodesByRowKey.get(rowKey));
      registerHomeDomNodes(added);
      const fragment = document.createDocumentFragment();
      added.forEach((card, index) => {
        card.dataset.navZone = "main";
        card.dataset.navRow = String(Math.max(0, navRow));
        card.dataset.navCol = String(mountedCount + index);
        card.dataset.navRowKey = rowKey;
        fragment.appendChild(card);
      });
      track.appendChild(fragment);
      // Read once mounted: the selector is relative to .home-main.
      const images = added.flatMap((card) =>
        Array.from(card.querySelectorAll(HOME_LAZY_IMAGE_LIFECYCLE_SELECTOR))
      );
      this.navModel.rowNodesByRowKey.get(rowKey).push(...added);
      const imageEntry = this.homeLazyImageEntriesByRow?.get(
        section.closest(HOME_LAZY_IMAGE_ROW_SELECTOR)
      );
      if (imageEntry) {
        imageEntry.images.push(...images);
      } else {
        this.homeLazyImageHydrationNeedsIndexRefresh = true;
      }
      this.renderedRowMarkups.set(full.escapedRowKey, full.markup);
      this.renderedMarkup = this.renderedMarkup.replace(mounted, () => full.markup);
      return true;
    },
    completeHomeRows(rowKeys) {
      if (!this.homeCompactRowKeys?.size) {
        return;
      }
      const completed = Array.from(rowKeys, (rowKey) => this.completeHomeRow(rowKey)).some(Boolean);
      if (completed) {
        this.scheduleHomeLazyImageHydration(null);
      }
    },
    // Focus moves one row at a time, so completing two rows each way keeps the
    // next one ready before it is on screen or its column is resolved.
    completeHomeRowsAround(node) {
      if (!this.homeCompactRowKeys?.size) {
        return;
      }
      const index = Number(node?.dataset?.navRow);
      if (Number.isFinite(index)) {
        const near =
          this.navModel?.rows?.slice(
            Math.max(0, index - ROWS_AROUND_FOCUS),
            index + ROWS_AROUND_FOCUS + 1
          ) || [];
        this.completeHomeRows(near.map((nodes) => String(nodes[0]?.dataset?.navRowKey || "")));
      }
    },
    // Wheel scrolling moves the viewport without moving focus.
    completeHomeRowsNearViewport(viewport) {
      if (!this.homeCompactRowKeys?.size || !viewport) {
        return;
      }
      const { top, bottom, height } = viewport.getBoundingClientRect();
      const near = Array.from(this.homeCompactRowKeys).filter((rowKey) => {
        const rect = this.navModel?.rowSectionByKey?.get(rowKey)?.getBoundingClientRect();
        return rect && rect.bottom >= top - height && rect.top <= bottom + height;
      });
      this.completeHomeRows(near);
    },
    scheduleHomeRowCompletion(delayMs = IDLE_START_DELAY_MS) {
      if (
        this.homeRowCompletionTimer ||
        this.homeRowIdleTask ||
        !(this.homeCompactRowKeys?.size || this.homeCwCompact)
      ) {
        return;
      }
      this.homeRowCompletionStartedAt = this.homeRowCompletionStartedAt || Date.now();
      this.homeRowCompletionTimer = setTimeout(() => {
        this.homeRowCompletionTimer = null;
        if (!this.container || !isHomeActive()) {
          return;
        }
        const busy = () => {
          const now = Date.now();
          if (
            now - Number(this.lastHomeInputAt || 0) < IDLE_INPUT_QUIET_MS ||
            this.isModernVerticalScrollActive?.() ||
            this._trackHorizRaf ||
            this.isScrollAnimationActive?.(this.modernCameraFollowLastHorizontalContainer, "x")
          ) {
            return true;
          }
          return (
            now - this.homeRowCompletionStartedAt < IDLE_LOADING_WAIT_MS &&
            (this.homeFarRows || (this.rows || []).some((row) => row?.result?.status === "loading"))
          );
        };
        if (busy()) {
          this.scheduleHomeRowCompletion();
          return;
        }
        const step = () => {
          if (!this.container || !isHomeActive()) {
            return;
          }
          if (this.homeCwCompact) {
            this.homeCwCompact = false;
            this.appendContinueWatchingBatch();
          } else {
            this.completeHomeRows(Array.from(this.homeCompactRowKeys || []).slice(0, 1));
          }
          this.scheduleHomeRowCompletion(16);
        };
        if (typeof globalThis.requestIdleCallback === "function") {
          // A key can arrive after the timer but before the idle callback.
          // Keep one outstanding task and ignore callbacks from a previous Home.
          const task = {};
          this.homeRowIdleTask = task;
          task.id = globalThis.requestIdleCallback(
            () => {
              if (this.homeRowIdleTask !== task) return;
              this.homeRowIdleTask = null;
              if (!this.container || !isHomeActive()) return;
              if (busy()) {
                this.scheduleHomeRowCompletion();
                return;
              }
              step();
            },
            { timeout: 1000 }
          );
        } else {
          step();
        }
      }, delayMs);
    },
    // Catalogs that land away from the focus wait for each other: painting them
    // one by one repeated the same work on rows nobody can see yet.
    queueLandedHomeRow(row, flush) {
      if (this.homeFarRowsLoadToken !== this.homeLoadToken) {
        // Left by a load that was replaced: its timer would discard these rows.
        clearTimeout(this.homeFarRowsTimer);
        this.homeFarRowsTimer = null;
        this.homeFarRows = null;
        this.homeFarRowsLoadToken = this.homeLoadToken;
      }
      this.homeFarRows = this.homeFarRows || new Map();
      this.homeFarRows.set(rowKeyOf(row), row);
      const rows = this.rows || [];
      const focusedKey = String(this.getCurrentFocusedNode?.()?.dataset?.navRowKey || "");
      const focusedIndex = rows.findIndex((entry) => rowKeyOf(entry) === focusedKey);
      const rowIndex = rows.findIndex((entry) => rowKeyOf(entry) === rowKeyOf(row));
      const nearFocus = rowIndex >= 0 && rowIndex <= Math.max(focusedIndex, 0) + ROWS_AROUND_FOCUS;
      const nearEnd = focusedIndex >= rows.length - 1 - ROWS_AROUND_FOCUS;
      const run = () => {
        const landed = this.homeFarRows;
        clearTimeout(this.homeFarRowsTimer);
        this.homeFarRowsTimer = null;
        this.homeFarRows = null;
        if (landed) {
          flush(landed);
        }
      };
      if (
        this.layoutMode !== "modern" ||
        rows.length < MIN_ROWS_BEFORE_BATCHING ||
        nearFocus ||
        nearEnd
      ) {
        run();
      } else if (!this.homeFarRowsTimer) {
        this.homeFarRowsTimer = setTimeout(run, FAR_ROWS_FLUSH_MS);
      }
    }
  };
}
