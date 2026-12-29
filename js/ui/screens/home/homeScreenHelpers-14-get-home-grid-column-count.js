import { getTvRuntimePerformanceProfile } from "../../../platform/tvRuntimePerformance.js";

import { HOME_GRID_DEFAULT_ROW_COUNT, HOME_GRID_SAFE_MAX_COLUMNS } from "./homeConstants.js";

import { escapeAttribute, parseCssPx } from "./homeUtils.js";

import { groupNodesByOffsetTop } from "./homeScreenHelpers-13-continue-watching-stream-params.js";

export function getHomeGridColumnCount(track, cards = []) {
  if (!track || !cards.length) {
    return null;
  }
  const styles = typeof getComputedStyle === "function" ? getComputedStyle(track) : null;
  // The resolved track list is the exact column count, the same as Android's
  // GridCells.Adaptive for the same minimum width and spacing. Widths are only a
  // fallback: offsetWidth rounds a 236.56px cell up to 237 and lost a column.
  if (styles?.display === "grid") {
    const columns = String(styles.gridTemplateColumns || "")
      .trim()
      .split(/\s+/)
      .filter((value) => value && value !== "none").length;
    if (columns > 0) {
      return columns;
    }
  }
  const columnGap = parseCssPx(styles?.columnGap, 12);
  const trackRect = track.getBoundingClientRect?.();
  const trackWidth = Number(track.clientWidth || trackRect?.width || 0);
  const firstCardRect = cards[0]?.getBoundingClientRect?.();
  const cardWidth = Number(firstCardRect?.width || cards[0]?.offsetWidth || 0);
  // Without grid and flex gap every card carries the gap as a margin, the last one included.
  const cardStyles = typeof getComputedStyle === "function" ? getComputedStyle(cards[0]) : null;
  const cardMargin = parseCssPx(cardStyles?.marginRight, 0) || parseCssPx(cardStyles?.marginLeft, 0);
  if (trackWidth > 0 && cardWidth > 0 && cardMargin > 0) {
    return Math.max(1, Math.floor(trackWidth / (cardWidth + cardMargin) + 0.001));
  }
  if (trackWidth > 0 && cardWidth > 0) {
    return Math.max(1, Math.floor((trackWidth + columnGap) / (cardWidth + columnGap) + 0.001));
  }

  // The flex fallback used by older Tizen engines still exposes row offsets
  // after layout. If dimensions are unavailable, only trust it when more than
  // one visual row is observable; a single group could simply be a hidden track.
  const visualRows = groupNodesByOffsetTop(cards);
  return visualRows.length > 1 ? Math.max(1, visualRows[0].length) : null;
}

// Returns the column count shared by the Grid tracks (null when none could be
// measured). Every track has the same width and --home-poster-width, so a
// section parked by homeRowWindow.js uses the count of a measured one: its
// cards leave layout (display:none without content-visibility, e.g. webOS 6 /
// Chromium 79) and cannot be measured themselves.
export function normalizeHomeGridCatalogSections(
  container,
  { maxDisplayItems = HOME_GRID_SAFE_MAX_COLUMNS * HOME_GRID_DEFAULT_ROW_COUNT, rowCount = 3 } = {}
) {
  if (!container || typeof container.querySelectorAll !== "function") {
    return null;
  }
  const safeMaxDisplayItems = Math.max(1, Number(maxDisplayItems) || 1);
  const safeRowCount = Math.max(1, Number(rowCount) || 1);
  // Every read happens before the first removal, so the pass costs one layout
  // instead of one per section.
  const plans = [];
  let sharedColumnCount = null;
  Array.from(container.querySelectorAll(".home-grid-section")).forEach((section) => {
    const track = section.querySelector?.(".home-grid-track");
    if (!track) {
      return;
    }
    const cards = Array.from(track.querySelectorAll(".home-content-card.focusable"));
    const contentCards = cards.filter((card) => !card.classList.contains("home-seeall-card"));
    if (!contentCards.length) {
      return;
    }
    const columnCount = getHomeGridColumnCount(track, cards);
    if (columnCount && !sharedColumnCount) {
      sharedColumnCount = columnCount;
    }
    const isCollectionSection = section.dataset?.rowKind === "collection" || section.getAttribute?.("data-row-kind") === "collection";
    // Catalog sections keep the rest behind See All; collection folders have
    // no See All card, so they must not be trimmed to the grid viewport.
    plans.push({ cards, contentCards, columnCount, trim: !isCollectionSection });
  });

  plans.forEach(({ cards, contentCards, columnCount: measuredColumnCount, trim }) => {
    const columnCount = measuredColumnCount || sharedColumnCount;
    if (!columnCount || columnCount <= 1 || !trim) {
      return;
    }

    const seeAllCard = cards.find((card) => card.classList.contains("home-seeall-card")) || null;
    const maxDisplaySlots = Math.min(safeMaxDisplayItems, columnCount * safeRowCount);
    const maxContentCards = seeAllCard ? Math.max(0, maxDisplaySlots - 1) : maxDisplaySlots;
    let visibleContentCards = contentCards.slice(0, maxContentCards);

    // Android removes one content card when See All would otherwise be the
    // only item on the last row. This keeps D-pad row geometry identical to
    // GridHomeContent while retaining the full row in the route state.
    if (
      seeAllCard &&
      columnCount > 1 &&
      visibleContentCards.length >= columnCount &&
      (visibleContentCards.length + 1) % columnCount === 1
    ) {
      visibleContentCards = visibleContentCards.slice(0, -1);
    }

    const visibleSet = new Set(visibleContentCards);
    contentCards.forEach((card) => {
      if (!visibleSet.has(card)) {
        card.remove();
      }
    });
  });
  return sharedColumnCount;
}

// CSS grid places equal cells in reading order, so a track's visual rows are
// consecutive runs of columnCount cards, as LazyVerticalGrid lays them out.
export function chunkHomeGridCards(cards = [], columnCount = 0) {
  const size = Math.max(1, Math.floor(Number(columnCount) || 0));
  const rows = [];
  for (let index = 0; index < cards.length; index += size) {
    rows.push(cards.slice(index, index + size));
  }
  return rows;
}

export function shouldDeferHomeRowImages(rowIndex = 0, rowKey = "", focusedRowKey = "") {
  const safeRowIndex = Math.max(0, Number(rowIndex || 0));
  const focused = String(focusedRowKey || "").trim();
  if (focused && String(rowKey || "") === focused) {
    return false;
  }
  const eagerRows = getTvRuntimePerformanceProfile().isPerformanceConstrained ? 3 : 5;
  return safeRowIndex >= eagerRows;
}

export function buildLazyImageAttributes(src = "", { defer = false, highPriority = false } = {}) {
  const safeSrc = escapeAttribute(src);
  const priority = highPriority ? ' fetchpriority="high"' : "";
  // Tizen fast path: the old branch forced loading="eager" on constrained
  // runtimes, firing a decode storm for every mounted poster mid-transition.
  // Lazy everywhere except explicit hero priority; near-viewport images
  // still resolve immediately via the hydration pass.
  const loadingMode = highPriority ? "eager" : "lazy";
  if (defer) {
    return `data-src="${safeSrc}" loading="${loadingMode}" decoding="async"${priority}`;
  }
  return `src="${safeSrc}" loading="${loadingMode}" decoding="async"${priority}`;
}
