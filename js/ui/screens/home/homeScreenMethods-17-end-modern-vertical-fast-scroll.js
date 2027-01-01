import * as internals from "./homeScreenContext.js";

function scaleUiPx(value) {
  return Number(value) * (Number(globalThis.__NUVIO_WEBOS_UI_PLANE__?.scale) || 1);
}

// Android NuvioFocus.tokens.scrollViewportTarget
const GRID_FOCUS_VIEWPORT_TARGET = 0.42;
// Android CLASSIC_ROW_HEADER_FOCUS_INSET (85 dp): room for the row title above the focused card.
const CLASSIC_ROW_HEADER_FOCUS_INSET = 170;

export function createHomeScreenMethods17() {
  const { MODERN_HOME_CONSTANTS } = internals;

  return {
    getModernVerticalFastScrollMaxScrollTop(main) {
      const scrollHeight = Number(main?.scrollHeight || 0);
      const clientHeight = Number(main?.clientHeight || 0);
      const rawMax = Math.max(0, scrollHeight - clientHeight);
      if (rawMax <= 0) {
        return 0;
      }
      const rows = this.navModel?.rows;
      const lastRow = Array.isArray(rows) && rows.length ? rows[rows.length - 1] : null;
      const lastAnchor = lastRow?.[0] && typeof this.getMainFocusAnchor === "function" ? this.getMainFocusAnchor(lastRow[0]) : null;
      if (!lastAnchor || typeof lastAnchor.getBoundingClientRect !== "function" || typeof main?.getBoundingClientRect !== "function") {
        return rawMax;
      }
      const mainRect = main.getBoundingClientRect();
      const lastRect = lastAnchor.getBoundingClientRect();
      const mainTop = Number(mainRect?.top);
      const anchorTop = Number(lastRect?.top);
      if (!Number.isFinite(mainTop) || !Number.isFinite(anchorTop)) {
        return rawMax;
      }
      const scrollTop = Number(main.scrollTop || 0);
      const lastRowTop = anchorTop - mainTop + scrollTop;
      const anchorBottom = Number(lastRect?.bottom);
      if (Number.isFinite(anchorBottom)) {
        const lastRowBottom = anchorBottom - mainTop + scrollTop;
        if (rawMax - lastRowBottom > Math.max(clientHeight, 200)) {
          return rawMax;
        }
      }
      return Math.min(rawMax, Math.max(0, lastRowTop - 8));
    },
    endModernVerticalFastScroll({ land = true } = {}) {
      const state = this.modernVerticalFastScrollState || null;
      if (state?.raf) {
        cancelAnimationFrame(state.raf);
      }
      if (this.modernVerticalFastScrollEndTimer) {
        clearTimeout(this.modernVerticalFastScrollEndTimer);
        this.modernVerticalFastScrollEndTimer = null;
      }
      state?.container?.classList?.remove?.("is-camera-scrolling");
      this.modernVerticalFastScrollState = null;
      if (land && state?.direction) {
        this.landModernVerticalFastScroll(state.direction);
        this.scheduleHomeLazyImageHydration(this.getCurrentFocusedNode?.() || null, {
          deferUntilVerticalSettle: true,
          viewportChanged: true
        });
      }
    },
    canModernFastScroll(main, direction) {
      if (!main) {
        return false;
      }
      const scrollTop = Number(main.scrollTop || 0);
      if (direction > 0) {
        return scrollTop < this.getModernVerticalFastScrollMaxScrollTop(main) - 1;
      }
      return scrollTop > 1;
    },
    startModernVerticalFastScroll(direction) {
      const main = this.container?.querySelector(".home-modern-rows-viewport");
      if (this.layoutMode !== "modern" || !main || !direction || this.shouldUseImmediateFocusScroll()) {
        // Constrained TV runtimes cannot sustain a frame-by-frame scrollTop write
        // over the fully mounted Home DOM. Let the throttled focus path handle
        // repeated D-pad input with its bounded focus tween instead.
        return false;
      }
      // Every row can cross the screen within a second.
      this.completeHomeRows?.(this.homeCompactRowKeys || []);
      this.cancelModernCameraFollow({ stopAnimations: true });
      if (this._mainVertRaf) {
        cancelAnimationFrame(this._mainVertRaf);
        this._mainVertRaf = null;
      }
      this.cancelScrollAnimation(main, "y");
      if (!this.canModernFastScroll(main, direction)) {
        this.endModernVerticalFastScroll({ land: true });
        return true;
      }

      const existing = this.modernVerticalFastScrollState;
      if (existing?.raf && existing.direction === direction) {
        this.armModernVerticalFastScrollEndTimer();
        return true;
      }
      this.endModernVerticalFastScroll({ land: false });
      if (this.homeViewportFocusSyncTimer) {
        clearTimeout(this.homeViewportFocusSyncTimer);
        this.homeViewportFocusSyncTimer = null;
      }
      if (this.homeLazyImageHydrationRaf) {
        cancelAnimationFrame(this.homeLazyImageHydrationRaf);
        this.homeLazyImageHydrationRaf = 0;
      }

      const state = {
        container: main,
        direction,
        raf: null,
        lastTime: performance.now()
      };
      const tick = (now) => {
        if (this.modernVerticalFastScrollState !== state || !main.isConnected) {
          return;
        }
        const dtMs = Math.min(MODERN_HOME_CONSTANTS.verticalFastScrollMaxFrameMs, Math.max(0, now - state.lastTime));
        state.lastTime = now;
        const maxScrollTop = this.getModernVerticalFastScrollMaxScrollTop(main);
        const current = Number(main.scrollTop || 0);
        const delta = direction * MODERN_HOME_CONSTANTS.verticalFastScrollVelocityPxPerSec * (dtMs / 1000);
        const next = Math.max(0, Math.min(maxScrollTop, current + delta));
        main.scrollTop = next;
        this.onHomeViewportVerticalScrollFrame?.(main, next);
        // The first frame can be stamped before the key press: no movement is not an edge.
        if (direction > 0 ? next >= maxScrollTop : next <= 0) {
          this.endModernVerticalFastScroll({ land: true });
          return;
        }
        state.raf = requestAnimationFrame(tick);
      };
      main.classList?.add?.("is-camera-scrolling");
      this.modernVerticalFastScrollState = state;
      state.raf = requestAnimationFrame(tick);
      this.armModernVerticalFastScrollEndTimer();
      return true;
    },
    armModernVerticalFastScrollEndTimer() {
      if (this.modernVerticalFastScrollEndTimer) {
        clearTimeout(this.modernVerticalFastScrollEndTimer);
      }
      this.modernVerticalFastScrollEndTimer = setTimeout(() => {
        this.modernVerticalFastScrollEndTimer = null;
        this.endModernVerticalFastScroll({ land: true });
      }, MODERN_HOME_CONSTANTS.verticalFastScrollEndTimeoutMs);
    },
    landModernVerticalFastScroll(direction) {
      const main = this.container?.querySelector(".home-modern-rows-viewport");
      if (!main || !this.navModel?.rows?.length) {
        return false;
      }
      const mainRect = main.getBoundingClientRect();
      const measureVisibleRows = (includeParked) =>
        this.navModel.rows
          .map((rowNodes) => {
            const anchor = this.getMainFocusAnchor(rowNodes[0]);
            if (!anchor) {
              return null;
            }
            if (!includeParked) {
              const section = anchor.closest?.(".home-modern-row, .home-row, .home-row-continue");
              if (section?.classList?.contains?.("home-row-parked")) {
                return null;
              }
            }
            const rect = anchor.getBoundingClientRect();
            const overlap = Math.min(rect.bottom, mainRect.bottom) - Math.max(rect.top, mainRect.top);
            if (overlap <= 0) {
              return null;
            }
            const edgeDistance = direction > 0 ? Math.abs(rect.top - mainRect.top) : Math.abs(rect.bottom - mainRect.bottom);
            return { rowNodes, overlap, edgeDistance };
          })
          .filter(Boolean)
          .sort((left, right) => {
            if (right.overlap !== left.overlap) {
              return right.overlap - left.overlap;
            }
            return left.edgeDistance - right.edgeDistance;
          });
      let visibleRows = measureVisibleRows(false);
      if (!visibleRows.length) {
        visibleRows = measureVisibleRows(true);
      }
      const chosenRow =
        visibleRows[0]?.rowNodes || (direction > 0 ? this.navModel.rows[this.navModel.rows.length - 1] : this.navModel.rows[0]) || [];
      if (chosenRow[0]) {
        this.homeRowWindow?.ensureReady?.(chosenRow[0]);
      }
      const target = this.resolveBestVisibleNodeForRow(chosenRow);
      const current = this.container?.querySelector(".home-main .focusable.focused") || null;
      const moveDirection = direction > 0 ? "down" : "up";
      if (target && current !== target) {
        const moved = this.focusNode(current, target, moveDirection, { repeat: true });
        return moved !== false;
      }
      if (target) {
        this.syncMainFocusToViewport({ suppressFlows: false });
        return false;
      }
      return false;
    },
    ensureMainVerticalVisibility(target, direction = null, current = null, layoutAdjustment = 0) {
      if (this.layoutMode === "modern") {
        if (
          (direction === "left" || direction === "right") &&
          current &&
          this.getMainFocusAnchor(current) === this.getMainFocusAnchor(target)
        ) {
          // Preserve a pending vertical move when the next key only changes
          // cards in that row; it still needs to bring the row into view.
          return;
        }
        if (this._mainVertRaf) {
          cancelAnimationFrame(this._mainVertRaf);
        }
        const _target = target;
        const _direction = direction;
        const _current = current;
        const _adj = layoutAdjustment;
        this._mainVertRaf = requestAnimationFrame(() => {
          this._mainVertRaf = null;
          if (!_target.isConnected) {
            return;
          }
          const next = this.getModernMainAlignedScrollTarget(_target, _direction, _current, _adj);
          if (!next?.container) {
            return;
          }
          const delta = Math.abs(Number(next.container.scrollTop || 0) - Number(next.value || 0));
          // A running animation may only be passing by on its way to the old target.
          if (delta <= 1 && !this.isScrollAnimationActive(next.container, "y")) {
            return;
          }
          this.modernCameraFollowLastVerticalContainer = next.container;
          this.animateSpringScroll(next.container, "y", next.value);
        });
        return;
      }

      if ((direction === "up" || direction === "down") && this.isPerformanceConstrained()) {
        if (this._mainClassicVertRaf) {
          cancelAnimationFrame(this._mainClassicVertRaf);
        }
        const _target = target;
        const _direction = direction;
        const _current = current;
        const _adj = layoutAdjustment;
        this._mainClassicVertRaf = requestAnimationFrame(() => {
          this._mainClassicVertRaf = null;
          if (!_target?.isConnected) {
            return;
          }
          this.applyClassicMainVerticalVisibility(_target, _direction, _current, _adj);
        });
        return;
      }

      this.applyClassicMainVerticalVisibility(target, direction, current, layoutAdjustment);
    },
    applyClassicMainVerticalVisibility(target, direction = null, current = null, layoutAdjustment = 0) {
      void current;
      const main =
        this.layoutMode === "modern"
          ? this.container?.querySelector(".home-modern-rows-viewport")
          : this.container?.querySelector(".home-main");
      if (!main || !target || !this.container?.contains(target)) {
        return;
      }
      if (this.layoutMode === "grid") {
        // Android follows the focused card: a grid section can be taller than
        // the screen, so aligning its edges would alternate between the two.
        const card = target.querySelector(".home-poster-frame, .home-seeall-card-inner") || target;
        const viewportRect = main.getBoundingClientRect();
        const cardRect = card.getBoundingClientRect();
        const cardCenter = (cardRect.top + cardRect.bottom) / 2 - viewportRect.top + main.scrollTop;
        this.animateScroll(main, "y", cardCenter - main.clientHeight * GRID_FOCUS_VIEWPORT_TARGET, this.getScrollDuration(150));
        return;
      }
      if (this.layoutMode === "classic" && direction && this.viewMode !== "ROWS") {
        const cardTop = target.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop;
        this.animateScroll(main, "y", cardTop - scaleUiPx(CLASSIC_ROW_HEADER_FOCUS_INSET), this.getScrollDuration(150));
        return;
      }
      const anchor = this.getMainFocusAnchor(target);
      const mainRect = main.getBoundingClientRect();
      const anchorRect = anchor.getBoundingClientRect();
      const inset = this.getRowFocusInset();
      const visibleTop = mainRect.top + inset;
      const visibleBottom = mainRect.bottom - scaleUiPx(24);
      const anchorTop = anchorRect.top - mainRect.top + main.scrollTop - Number(layoutAdjustment || 0);
      const anchorBottom = anchorRect.bottom - mainRect.top + main.scrollTop - Number(layoutAdjustment || 0);

      if (anchorRect.top < visibleTop) {
        this.animateScroll(main, "y", anchorTop - inset, this.getScrollDuration(150));
        return;
      }

      if (anchorRect.bottom > visibleBottom) {
        const targetScrollTop = anchorBottom - main.clientHeight + scaleUiPx(24);
        this.animateScroll(main, "y", targetScrollTop, this.getScrollDuration(150));
      }
    },
    ensureTrackHorizontalVisibility(target, direction = null, layoutAdjustment = 0) {
      if (this.layoutMode === "modern") {
        if (this._trackHorizRaf) {
          cancelAnimationFrame(this._trackHorizRaf);
          this._trackHorizRaf = null;
        }
        const _target = target;
        const _adj = layoutAdjustment;
        this._trackHorizRaf = requestAnimationFrame(() => {
          this._trackHorizRaf = null;
          if (!_target.isConnected) {
            return;
          }
          const next = this.getModernTrackAlignedScrollTarget(_target, _adj);
          if (!next?.container) {
            return;
          }
          const delta = Math.abs(Number(next.container.scrollLeft || 0) - Number(next.value || 0));
          // A running animation may only be passing by on its way to the old target.
          if (delta <= 1 && !this.isScrollAnimationActive(next.container, "x")) {
            return;
          }
          this.modernCameraFollowLastHorizontalContainer = next.container;
          // Only explicit left/right input opts in. Keep restore and vertical alignment unchanged.
          const motion = globalThis.document?.documentElement?.dataset?.vidaaHomeMotion;
          if (motion && (direction === "left" || direction === "right")) {
            if (motion === "balanced") {
              const now = performance.now();
              const repeated = now - next.container.lastHomeSlideAt < 190;
              next.container.lastHomeSlideAt = now;
              this.animateScroll(next.container, "x", next.value, repeated ? 90 : 150, {
                startInFrame: true,
                easing: (t) => t * (2 - t)
              });
              return;
            }
            if (motion === "full") {
              this.animateSpringScroll(next.container, "x", next.value, { startInFrame: true, allowFullSpring: true });
              return;
            }
          }
          this.animateSpringScroll(next.container, "x", next.value, { startInFrame: true });
        });
        return;
      }

      const track = target?.closest?.(".home-track, .home-grid-track");
      if (!track) {
        return;
      }
      const metrics = this.getTrackViewportMetrics(track);
      const targetLeft = target.offsetLeft;
      const targetRight = targetLeft + target.offsetWidth;
      const visibleLeft = metrics.visibleLeft;
      const visibleRight = metrics.visibleRight;

      if (targetLeft < visibleLeft) {
        this.animateScroll(track, "x", targetLeft - metrics.leftPadding, this.getScrollDuration(160));
        return;
      }
      if (targetRight > visibleRight) {
        this.animateScroll(track, "x", targetRight - track.clientWidth + metrics.safeRightPadding, this.getScrollDuration(160));
        return;
      }
      if (this.layoutMode !== "modern" && !direction) {
        const targetCenter = targetLeft + target.offsetWidth / 2;
        const centeredLeft = targetCenter - track.clientWidth / 2;
        this.animateScroll(track, "x", centeredLeft, this.getScrollDuration(160));
      }
    }
  };
}
