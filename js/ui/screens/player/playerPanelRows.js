import {
  buildSubtitleVirtualModel,
  getSubtitleScrollTopForIndex,
  getSubtitleVirtualWindow
} from "./subtitleVirtualizer.js";

// Only used until the first rows are measured.
const DEFAULT_ROW_EXTENT = 200;
// Viewports mounted on each side, and how close to the edge the next rows are added.
const OVERSCAN = 1;
const REFILL_MARGIN = 0.25;

const spacerMarkup = (side, height) =>
  `<div data-panel-spacer="${side}" style="height:${height}px" aria-hidden="true"></div>`;

/** Mounts only the rows near the viewport of a player side panel, like Android's LazyColumn. */
export class PlayerPanelRows {
  constructor() {
    this.items = [];
    this.key = null;
    this.list = null;
    this.model = null;
    this.moved = false;
    this.start = 0;
    this.end = -1;
    this.viewport = 0;
    this.gap = 0;
    this.heights = new WeakMap();
    this.heightSum = 0;
    this.heightCount = 0;
  }

  /**
   * Returns the rows to place in the scrolling list; call attach() once they are in the DOM.
   * The scroll position is kept while `key` stays the same.
   */
  markup({ items, renderRow, focusIndex = -1, key = "" }) {
    this.scrollTop = this.key === key ? this.list?.scrollTop || 0 : 0;
    this.key = key;
    this.items = items;
    this.renderRow = renderRow;
    this.focusIndex = focusIndex;
    this.model = null;
    if (!items.length) {
      this.start = 0;
      this.end = -1;
      return "";
    }
    this.scrollTop = this.getFocusScrollTop(this.scrollTop);
    const range = this.getWindow(this.scrollTop, OVERSCAN);
    this.start = range.start;
    this.end = range.end;
    return (
      spacerMarkup("top", range.topSpacer) +
      this.renderRange(range.start, range.end) +
      spacerMarkup("bottom", range.bottomSpacer)
    );
  }

  attach(list) {
    this.list = list;
    this.moved = false;
    if (!list || !this.items.length) {
      return;
    }
    this.viewport = list.clientHeight;
    // sync() keeps the visible rows in place; the browser must not correct the scroll as well.
    list.style.overflowAnchor = "none";
    list.addEventListener("scroll", () => {
      if (this.list === list) {
        this.sync();
      }
    });
    this.measure();
    list.scrollTop = this.getFocusScrollTop(this.scrollTop);
    this.sync();
  }

  /** Moves the mounted rows after a scroll. The rows that stay keep their DOM nodes. */
  sync() {
    const { list, start, end } = this;
    if (!list || !this.items.length) {
      return;
    }
    const needed = this.getWindow(list.scrollTop, REFILL_MARGIN);
    if (needed.start >= start && needed.end <= end) {
      return;
    }
    const next = this.getWindow(list.scrollTop, OVERSCAN);
    const rows = this.getRows();
    let anchor = rows[Math.max(start, next.start) - start];
    if (next.start > end || next.end < start) {
      anchor = null;
    }
    let anchorTop = anchor?.offsetTop;
    rows.forEach((row, offset) => {
      const index = start + offset;
      if (index < next.start || index > next.end) {
        row.remove();
      }
    });
    const top = this.getSpacer("top");
    const bottom = this.getSpacer("bottom");
    if (anchor) {
      top.insertAdjacentHTML("afterend", this.renderRange(next.start, start - 1));
      bottom.insertAdjacentHTML("beforebegin", this.renderRange(end + 1, next.end));
    } else {
      top.insertAdjacentHTML("afterend", this.renderRange(next.start, next.end));
      top.style.height = `${next.topSpacer}px`;
      bottom.style.height = `${next.bottomSpacer}px`;
      anchor = top.nextElementSibling;
      anchorTop = anchor.offsetTop;
    }
    this.start = next.start;
    this.end = next.end;
    this.moved = true;
    this.measure();
    // Rows above can differ from their estimate: keep the visible ones where they are.
    const shift = anchor.offsetTop - anchorTop;
    if (shift) {
      list.scrollTop += shift;
    }
  }

  measure() {
    const rows = this.getRows();
    this.gap = parseFloat(getComputedStyle(rows[0]).marginBottom) || 0;
    rows.forEach((row, offset) => {
      const item = this.items[this.start + offset];
      const height = row.offsetHeight;
      const previous = this.heights.get(item) || 0;
      if (height && height !== previous) {
        this.heights.set(item, height);
        this.heightSum += height - previous;
        this.heightCount += previous ? 0 : 1;
      }
    });
    this.model = null;
    const { offsets, totalExtent } = this.getModel();
    this.getSpacer("top").style.height = `${offsets[this.start]}px`;
    this.getSpacer("bottom").style.height = `${totalExtent - offsets[this.end + 1]}px`;
  }

  getModel() {
    if (!this.model) {
      const { items, heights, heightCount, gap } = this;
      this.model = buildSubtitleVirtualModel(
        items.map((_, index) => index),
        { get: (index) => heights.get(items[index]) },
        heightCount ? this.heightSum / heightCount + gap : DEFAULT_ROW_EXTENT,
        { rowGap: gap }
      );
    }
    return this.model;
  }

  getViewport() {
    return this.viewport || globalThis.innerHeight || 1080;
  }

  getWindow(scrollTop, overscan) {
    const viewportHeight = this.getViewport();
    return getSubtitleVirtualWindow(this.getModel(), {
      scrollTop,
      viewportHeight,
      overscanPx: viewportHeight * overscan,
      minWindow: 1
    });
  }

  getFocusScrollTop(currentScrollTop) {
    return this.focusIndex < 0
      ? currentScrollTop
      : getSubtitleScrollTopForIndex(this.getModel(), this.focusIndex, {
          currentScrollTop,
          viewportHeight: this.getViewport(),
          padding: 0
        });
  }

  getSpacer(side) {
    return this.list.querySelector(`[data-panel-spacer="${side}"]`);
  }

  getRows() {
    const children = Array.from(this.list.children);
    return children.slice(
      children.indexOf(this.getSpacer("top")) + 1,
      children.indexOf(this.getSpacer("bottom"))
    );
  }

  renderRange(start, end) {
    return this.items
      .slice(start, end + 1)
      .map((item, offset) => this.renderRow(item, start + offset))
      .join("");
  }
}
