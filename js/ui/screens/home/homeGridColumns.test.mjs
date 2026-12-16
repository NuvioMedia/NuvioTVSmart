import assert from "node:assert/strict";
import test from "node:test";

const store = new Map();
globalThis.localStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key)
};
const { getHomeGridColumnCount, chunkHomeGridCards, normalizeHomeGridCatalogSections } =
  await import("./homeScreenHelpers-14-get-home-grid-column-count.js");

function withStyle(style, run) {
  const previous = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => style;
  try {
    return run();
  } finally {
    globalThis.getComputedStyle = previous;
  }
}

// Measured in Chromium with the app CSS: a 1728px track, 12px gap, 236.5625px cells.
const track = { clientWidth: 1728, getBoundingClientRect: () => ({ width: 1728 }) };
const card = { offsetWidth: 237, getBoundingClientRect: () => ({ width: 236.5625 }) };

test("a CSS grid track counts its resolved columns", () => {
  const style = {
    display: "grid",
    columnGap: "12px",
    gridTemplateColumns: Array(7).fill("236.562px").join(" ")
  };
  assert.equal(
    withStyle(style, () => getHomeGridColumnCount(track, [card])),
    7
  );
});

test("the width fallback uses the fractional card width, not the rounded one", () => {
  const style = { display: "flex", columnGap: "12px", gridTemplateColumns: "none" };
  assert.equal(
    withStyle(style, () => getHomeGridColumnCount(track, [card])),
    7
  );
});

test("a track without layout (parked on webOS 6) gives no count", () => {
  const hidden = { clientWidth: 0, getBoundingClientRect: () => ({ width: 0 }) };
  const hiddenCard = { offsetWidth: 0, offsetTop: 0, getBoundingClientRect: () => ({ width: 0 }) };
  const style = { display: "none", columnGap: "12px", gridTemplateColumns: "none" };
  assert.equal(
    withStyle(style, () => getHomeGridColumnCount(hidden, [hiddenCard, hiddenCard])),
    null
  );
});

test("grid cards are grouped into rows of the column count", () => {
  const cards = Array.from({ length: 10 }, (_, index) => index);
  assert.deepEqual(chunkHomeGridCards(cards, 7), [
    [0, 1, 2, 3, 4, 5, 6],
    [7, 8, 9]
  ]);
  assert.deepEqual(chunkHomeGridCards(cards.slice(0, 3), 7), [[0, 1, 2]]);
});


function gridSection(rowKind, contentCount, { seeAll = false } = {}) {
  const card = (isSeeAll = false) => ({
    isSeeAll,
    removed: false,
    classList: {
      contains: (name) =>
        name === "home-content-card" ||
        name === "focusable" ||
        (isSeeAll && name === "home-seeall-card")
    },
    remove() {
      this.removed = true;
    }
  });
  const contentCards = Array.from({ length: contentCount }, () => card());
  const cards = seeAll ? [...contentCards, card(true)] : contentCards;
  const track = {
    querySelectorAll: (selector) =>
      selector === ".home-content-card.focusable" ? cards : []
  };
  const section = {
    dataset: rowKind ? { rowKind } : {},
    getAttribute: (name) => (name === "data-row-kind" ? rowKind : null),
    querySelector: (selector) => (selector === ".home-grid-track" ? track : null)
  };
  return { section, contentCards, cards };
}

test("grid normalization trims catalog sections but keeps every collection folder", () => {
  const catalog = gridSection("catalog", 6);
  const collection = gridSection("collection", 6);
  const container = {
    querySelectorAll: (selector) =>
      selector === ".home-grid-section" ? [catalog.section, collection.section] : []
  };
  const style = { display: "grid", columnGap: "12px", gridTemplateColumns: "236.5px 236.5px" };
  const columns = withStyle(style, () =>
    normalizeHomeGridCatalogSections(container, { maxDisplayItems: 4, rowCount: 2 })
  );
  assert.equal(columns, 2);
  assert.deepEqual(
    catalog.contentCards.map((card) => card.removed),
    [false, false, false, false, true, true]
  );
  assert.deepEqual(
    collection.contentCards.map((card) => card.removed),
    [false, false, false, false, false, false]
  );
});
