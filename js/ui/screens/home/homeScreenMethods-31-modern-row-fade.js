import {
  HOME_MODERN_ROW_FADE_DISTANCE_PX,
  HOME_MODERN_ROW_FADE_SELECTOR,
  computeModernRowFadeAlpha,
  formatModernRowFadeOpacity
} from "./homeRowFade.js";

function readRowOpacity(row) {
  const style = row?.style;
  if (!style) {
    return "";
  }
  return typeof style.opacity === "string" ? style.opacity : "";
}

function writeRowOpacity(row, value) {
  const style = row?.style;
  if (!style) {
    return;
  }
  if (value) {
    if (typeof style.setProperty === "function") {
      style.setProperty("opacity", value);
    } else {
      style.opacity = value;
    }
    return;
  }
  if (typeof style.removeProperty === "function") {
    style.removeProperty("opacity");
  } else if (style.opacity !== "") {
    style.opacity = "";
  }
}

export function createHomeScreenMethods31() {
  return {
    isModernRowsViewport(container) {
      if (!container || this.layoutMode !== "modern") {
        return false;
      }
      if (this.modernRowFadeViewport && container === this.modernRowFadeViewport) {
        return true;
      }
      return Boolean(container.classList?.contains?.("home-modern-rows-viewport"));
    },
    resetModernRowFade() {
      if (this.modernRowFadeRaf) {
        if (typeof globalThis.cancelAnimationFrame === "function") {
          globalThis.cancelAnimationFrame(this.modernRowFadeRaf);
        }
        this.modernRowFadeRaf = 0;
      }
      this.modernRowFadeEntries = null;
      this.modernRowFadeViewport = null;
      this.modernRowFadeMetricsDirty = false;
    },
    refreshModernRowFadeMetrics(viewport = null) {
      if (this.layoutMode !== "modern" || !this.container) {
        this.modernRowFadeEntries = [];
        this.modernRowFadeViewport = null;
        this.modernRowFadeMetricsDirty = false;
        return false;
      }
      const targetViewport = viewport || this.container.querySelector?.(".home-modern-rows-viewport");
      if (!targetViewport || targetViewport.isConnected === false) {
        this.modernRowFadeEntries = [];
        this.modernRowFadeViewport = null;
        this.modernRowFadeMetricsDirty = false;
        return false;
      }
      const nodes = Array.from(targetViewport.querySelectorAll?.(HOME_MODERN_ROW_FADE_SELECTOR) || []);
      const scrollTop = Number(targetViewport.scrollTop || 0);
      // Batch every geometry read before any row opacity is written so a
      // refresh costs at most one layout pass.
      const viewportRect = typeof targetViewport.getBoundingClientRect === "function" ? targetViewport.getBoundingClientRect() : null;
      const viewportTop = Number(viewportRect?.top);
      const hasViewportTop = Number.isFinite(viewportTop);
      const previousByNode = new Map((this.modernRowFadeEntries || []).map((entry) => [entry.node, entry]));
      const entries = [];
      for (const node of nodes) {
        if (!node) {
          continue;
        }
        let bottom = Number.NaN;
        let height = Number.NaN;
        if (typeof node.getBoundingClientRect === "function") {
          const rect = node.getBoundingClientRect();
          const rectTop = Number(rect?.top);
          const rectBottom = Number(rect?.bottom);
          const rectHeight = Number(rect?.height);
          if (Number.isFinite(rectBottom) && hasViewportTop) {
            bottom = rectBottom - viewportTop + scrollTop;
            height = Number.isFinite(rectHeight) ? rectHeight : Number.isFinite(rectTop) ? rectBottom - rectTop : 0;
          } else if (Number.isFinite(rectTop) && Number.isFinite(rectHeight) && hasViewportTop) {
            bottom = rectTop + rectHeight - viewportTop + scrollTop;
            height = rectHeight;
          }
        }
        if (!Number.isFinite(bottom)) {
          const offsetTop = Number(node.offsetTop);
          const offsetHeight = Number(node.offsetHeight);
          if (Number.isFinite(offsetTop) && Number.isFinite(offsetHeight)) {
            bottom = offsetTop + offsetHeight;
            height = offsetHeight;
          }
        }
        if (!Number.isFinite(bottom)) {
          continue;
        }
        const previous = previousByNode.get(node);
        entries.push({
          node,
          bottom,
          height: Number.isFinite(height) ? height : 0,
          opacity: previous ? previous.opacity : readRowOpacity(node)
        });
      }
      this.modernRowFadeEntries = entries;
      this.modernRowFadeViewport = targetViewport;
      this.modernRowFadeMetricsDirty = false;
      this.applyModernRowFade({ scrollTop, viewport: targetViewport });
      return true;
    },
    scheduleModernRowFadeUpdate({ refreshMetrics = false } = {}) {
      if (this.layoutMode !== "modern") {
        return;
      }
      if (refreshMetrics) {
        this.modernRowFadeMetricsDirty = true;
      }
      if (this.modernRowFadeRaf) {
        return;
      }
      const raf = typeof globalThis.requestAnimationFrame === "function" ? globalThis.requestAnimationFrame.bind(globalThis) : null;
      if (!raf) {
        this.updateModernRowFade({ refreshMetrics: Boolean(this.modernRowFadeMetricsDirty) });
        return;
      }
      this.modernRowFadeRaf = raf(() => {
        this.modernRowFadeRaf = 0;
        if (this.layoutMode !== "modern" || !this.container) {
          return;
        }
        this.updateModernRowFade({ refreshMetrics: Boolean(this.modernRowFadeMetricsDirty) });
      });
    },
    updateModernRowFade({ refreshMetrics = false, scrollTop = null, viewport = null } = {}) {
      if (this.layoutMode !== "modern" || !this.container) {
        return false;
      }
      const targetViewport = viewport || this.modernRowFadeViewport || this.container.querySelector?.(".home-modern-rows-viewport");
      if (!targetViewport || targetViewport.isConnected === false) {
        return false;
      }
      const needsRefresh =
        refreshMetrics ||
        this.modernRowFadeMetricsDirty ||
        this.modernRowFadeViewport !== targetViewport ||
        !Array.isArray(this.modernRowFadeEntries);
      if (needsRefresh) {
        // Animation frames must stay layout-read free; coalesce the measure
        // into the next scheduled rAF instead.
        if (scrollTop !== null) {
          this.modernRowFadeMetricsDirty = true;
          this.scheduleModernRowFadeUpdate();
          return false;
        }
        return this.refreshModernRowFadeMetrics(targetViewport);
      }
      return this.applyModernRowFade({ scrollTop, viewport: targetViewport });
    },
    applyModernRowFade({ scrollTop = null, viewport = null } = {}) {
      if (this.layoutMode !== "modern") {
        return false;
      }
      const entries = this.modernRowFadeEntries;
      if (!Array.isArray(entries) || !entries.length) {
        return false;
      }
      const targetViewport = viewport || this.modernRowFadeViewport;
      const resolvedScrollTop =
        scrollTop !== null && scrollTop !== undefined && Number.isFinite(Number(scrollTop))
          ? Number(scrollTop)
          : Number(targetViewport?.scrollTop || 0);
      const configuredDistance = Number(this.modernRowFadeDistancePx);
      const fadeDistance =
        Number.isFinite(configuredDistance) && configuredDistance > 0 ? configuredDistance : HOME_MODERN_ROW_FADE_DISTANCE_PX;
      const focusedNode = typeof this.getCurrentFocusedNode === "function" ? this.getCurrentFocusedNode() : null;
      const focusedSection =
        focusedNode && typeof focusedNode.closest === "function" ? focusedNode.closest(HOME_MODERN_ROW_FADE_SELECTOR) : null;
      let changed = false;
      for (const entry of entries) {
        const row = entry.node;
        const isFocused = row === focusedSection || row?.classList?.contains?.("focused");
        const rowBottom = entry.bottom - resolvedScrollTop;
        // Keep the focused row opaque at rest, but let it fade if it is
        // wheel/pointer-scrolled far enough to be cut by the top edge.
        const focusedAtRest = isFocused && rowBottom - entry.height >= 0;
        const alpha = focusedAtRest ? 1 : computeModernRowFadeAlpha(rowBottom, fadeDistance);
        const opacity = formatModernRowFadeOpacity(alpha);
        if (opacity === entry.opacity) {
          continue;
        }
        writeRowOpacity(row, opacity);
        entry.opacity = opacity;
        changed = true;
      }
      return changed;
    },
    onHomeViewportVerticalScrollFrame(container, scrollTop = null) {
      if (!this.isModernRowsViewport(container)) {
        return;
      }
      this.updateModernRowFade({ scrollTop, viewport: container });
    }
  };
}
