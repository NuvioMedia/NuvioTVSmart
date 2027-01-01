import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const { createHomeRowCompletionMethods, selectCompactHomeRowKeys } =
  await import("./homeRowCompletion.js");
const { renderModernCatalogRow } = await import("./modernHomeLayout.js");

const rows = Array.from({ length: 12 }, (_, i) => ({
  homeCatalogKey: `row-${i}`,
  result: { data: { items: [{}] } }
}));

test("only rows away from the start and the focus are left compact", () => {
  assert.deepEqual(
    [...selectCompactHomeRowKeys(rows, "", new Set())],
    rows.slice(3).map((row) => row.homeCatalogKey)
  );
  const focused = selectCompactHomeRowKeys(rows, "row-7", new Set());
  assert.deepEqual([...focused], ["row-3", "row-4", "row-10", "row-11"]);
});

test("a completed row never goes back to compact", () => {
  assert.equal(selectCompactHomeRowKeys(rows, "", new Set(["row-9"])).has("row-9"), false);
});

test("empty catalogs do not use up the rows that start complete", () => {
  const list = rows.map((row, i) => (i < 2 ? { ...row, result: { data: { items: [] } } } : row));
  const compact = selectCompactHomeRowKeys(list, "", new Set());
  assert.deepEqual([...compact][0], "row-5");
});

test("rows that land in a new load are not lost with the timer of the previous one", async () => {
  const published = [];
  const screen = {
    ...createHomeRowCompletionMethods({ isHomeActive: () => true }),
    layoutMode: "modern",
    rows,
    homeLoadToken: 1
  };
  screen.queueLandedHomeRow(rows[8], () => published.push("old"));
  screen.homeLoadToken = 2;
  screen.queueLandedHomeRow(rows[9], (landed) => published.push(...landed.keys()));
  await new Promise((resolve) => setTimeout(resolve, 700));
  assert.deepEqual(published, ["row-9"]);
});

test("the other layouts publish every catalog as it lands", () => {
  const published = [];
  const screen = {
    ...createHomeRowCompletionMethods({ isHomeActive: () => true }),
    layoutMode: "classic",
    rows,
    homeLoadToken: 1
  };
  screen.queueLandedHomeRow(rows[8], (landed) => published.push(...landed.keys()));
  assert.deepEqual(published, ["row-8"]);
});

function rowContext(compactRowKeys) {
  return {
    rowItemLimit: 15,
    compactRowKeys,
    escapeHtml: String,
    formatCatalogRowTitle: String,
    createPosterCardMarkup: (item) => `<article>${item.id}</article>`
  };
}
const catalogRow = (items) => ({
  homeCatalogKey: "row-5",
  catalogName: "Catalog",
  result: { data: { items } }
});
const cardCount = (markup) => markup.split("<article>").length - 1;

test("a row mixing card shapes is mounted whole, as one card would not give its height", () => {
  const compact = rowContext(new Set(["row-5"]));
  const same = [{ id: "a", posterShape: "poster" }, { id: "b" }];
  const mixed = [{ id: "a", posterShape: "landscape" }, { id: "b" }];
  const folders = [
    { id: "a", tileShape: "SQUARE" },
    { id: "b", tileShape: "LANDSCAPE" }
  ];
  assert.equal(cardCount(renderModernCatalogRow(catalogRow(same), 5, compact).markup), 1);
  assert.equal(cardCount(renderModernCatalogRow(catalogRow(mixed), 5, compact).markup), 2);
  const collection = { ...catalogRow(folders), rowKind: "collection" };
  assert.equal(cardCount(renderModernCatalogRow(collection, 5, compact).markup), 2);
});

test("a row whose data changed since it was mounted is left to the pending render", () => {
  const context = rowContext(new Set(["row-5"]));
  const mounted = renderModernCatalogRow(catalogRow([{ id: "old" }, { id: "b" }]), 0, context);
  let renders = 0;
  const screen = {
    ...createHomeRowCompletionMethods({ isHomeActive: () => true }),
    rows: [catalogRow([{ id: "new" }, { id: "old" }])],
    homeCompactRowKeys: context.compactRowKeys,
    homeCompletedRowKeys: new Set(),
    homeRowRenderContext: context,
    renderedRowMarkups: new Map([["row-5", mounted.markup]]),
    navModel: {
      rowSectionByKey: new Map([["row-5", { querySelector: () => ({ isConnected: true }) }]])
    },
    requestRender: () => (renders += 1)
  };
  assert.equal(screen.completeHomeRow("row-5"), true);
  assert.equal(renders, 1);
  assert.equal(screen.renderedRowMarkups.get("row-5"), mounted.markup);
  assert.equal(screen.homeCompletedRowKeys.has("row-5"), true);
});

test("idle row completion rechecks input and scrolling, then resumes once", (t) => {
  const timers = [];
  const idle = [];
  t.mock.method(globalThis, "setTimeout", (fn) => timers.push(fn));
  const previous = globalThis.requestIdleCallback;
  globalThis.requestIdleCallback = (fn) => idle.push(fn);
  t.after(() => {
    if (previous === undefined) delete globalThis.requestIdleCallback;
    else globalThis.requestIdleCallback = previous;
  });
  let horizontal = false;
  let vertical = false;
  let batches = 0;
  const screen = {
    ...createHomeRowCompletionMethods({ isHomeActive: () => true }),
    container: {},
    homeCwCompact: true,
    appendContinueWatchingBatch() {
      batches++;
    },
    isModernVerticalScrollActive: () => vertical,
    isScrollAnimationActive: () => horizontal
  };
  screen.scheduleHomeRowCompletion();
  timers.shift()();
  screen.scheduleHomeRowCompletion();
  assert.equal(timers.length, 0);
  screen.lastHomeInputAt = Date.now();
  idle.shift()();
  screen.lastHomeInputAt = 0;
  timers.shift()();
  horizontal = true;
  idle.shift()();
  horizontal = false;
  timers.shift()();
  vertical = true;
  idle.shift()();
  vertical = false;
  assert.equal(batches, 0);
  timers.shift()();
  screen.cancelHomeRowCompletion();
  screen.scheduleHomeRowCompletion();
  timers.shift()();
  idle.shift()();
  assert.equal(batches, 0);
  idle.shift()();
  assert.equal(batches, 1);
});
