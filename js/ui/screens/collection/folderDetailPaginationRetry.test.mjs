import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const strip = (source) =>
  source.replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "").replace(/^export /gm, "");

const [methods01Src, methods02Src, methods04Src, methods05Src] = await Promise.all(
  [
    "./folderDetailScreenMethods-01-get-route-state-key.js",
    "./folderDetailScreenMethods-02-load-tab.js",
    "./folderDetailScreenMethods-04-load-more-follow-layout-row.js",
    "./folderDetailScreenMethods-05-on-key-down.js"
  ].map(async (file) => strip(await readFile(new URL(file, import.meta.url), "utf8")))
);

const page = (start, count) =>
  Array.from({ length: count }, (_, index) => ({ id: `t${start + index}`, type: "movie" }));

function createDocumentStub() {
  return {
    createRange: () => ({
      createContextualFragment: (markup) => ({
        children: markup.trim().split(" ").filter(Boolean)
      })
    })
  };
}

function makeAllAndSourceScreen({ fetchSourceItems, layoutMode = "modern" }) {
  const items = page(0, 10);
  const cards = items.map((item) => item.id);
  const track = {
    isConnected: true,
    querySelectorAll: () => cards,
    querySelector: () => null,
    insertBefore: ({ children }) => cards.push(...children)
  };
  const roundRobinMerge = (lists) => lists.flat();
  const internals = {
    Router: { getCurrent: () => "folderDetail" },
    ScreenUtils: { indexFocusables() {} },
    HomeScreen: { buildNavigationModel() {} },
    LayoutPreferences: { get: () => ({}) },
    createPosterCardMarkup: (item, _row, index) => `${item.id}@${index} `,
    fetchSourceItems,
    groupNodesByOffsetTop: () => [],
    roundRobinMerge,
    isBackEvent: () => false
  };
  const m1 = new Function(
    "internals",
    "roundRobinMerge",
    "renderLoadingIndicator",
    "TmdbSettingsStore",
    "escapeHtml",
    "escapeAttribute",
    "firstNonEmpty",
    "normalizeCollectionFolderItem",
    "isCollectionFolderItem",
    "resolveCollectionTileShape",
    "buildModernRowKey",
    `${methods01Src}\nreturn createFolderDetailScreenMethods01();`
  )(
    internals,
    roundRobinMerge,
    () => "",
    {},
    (s) => s,
    (s) => s,
    (a) => a,
    (x) => x,
    () => false,
    () => "poster",
    () => "k"
  );
  const m2 = new Function(
    "internals",
    "focusWithoutAutoScroll",
    `${methods02Src}\nreturn createFolderDetailScreenMethods02();`
  )(internals, () => {});
  const m4 = new Function(
    "internals",
    "registerHomeDomNodes",
    "document",
    "fetchModernHeroTmdbEnrichment",
    `${methods04Src}\nreturn createFolderDetailScreenMethods04();`
  )(
    internals,
    () => {},
    createDocumentStub(),
    async () => null
  );
  const m5 = new Function(
    "internals",
    "Platform",
    "HomeScreen",
    "Router",
    `${methods05Src}\nreturn createFolderDetailScreenMethods05();`
  )(internals, { isBackEvent: () => false }, internals.HomeScreen, internals.Router);

  const screen = Object.assign({}, m1, m2, m4, m5, {
    folderLoadToken: 1,
    layoutMode,
    useHomeFollowLayout: false,
    selectedTabIndex: 0,
    renderedGridCards: items,
    tabs: [
      { isAllTab: true, items: [...items], hasMore: true, loading: false, error: "" },
      {
        isAllTab: false,
        source: { provider: "test" },
        items: [...items],
        hasMore: true,
        nextSkip: 10,
        page: 1,
        loading: false,
        error: ""
      }
    ],
    rows: [
      {
        homeCatalogKey: "row",
        folderTabIndex: 1,
        result: { data: { items: [...items] } }
      }
    ],
    navModel: {
      rows: [[{ matches: () => false }], [{ matches: () => false }], [{ matches: () => false }]]
    },
    getRowItemLimit: () => 15,
    focusNode() {},
    render() {},
    scheduleRender() {},
    refreshWatchedTitleIds: async () => {},
    getSelectedTab() {
      return this.tabs[this.selectedTabIndex];
    },
    container: {
      querySelector: () => null,
      querySelectorAll: () => []
    }
  });
  return { screen, track, cards };
}

test("follow-layout pagination stops automatic retries after failure and allows manual retry", async () => {
  let attempts = 0;
  const { screen, track } = makeAllAndSourceScreen({
    fetchSourceItems: async (_source, _page, skip) => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error("boom");
      }
      return { items: page(skip, 5), hasMore: false, nextSkip: skip + 5 };
    }
  });

  await screen.loadMoreFollowLayoutRow("row", track);
  assert.equal(attempts, 1);
  assert.equal(screen.tabs[1].nextPageFailed, true);
  assert.equal(screen.tabs[0].hasMore, false, "All tab excludes failed source from hasMore");

  await screen.loadMoreFollowLayoutRow("row", track);
  assert.equal(attempts, 1, "automatic retry must be skipped after failure");

  await screen.loadMoreFollowLayoutRow("row", track, { requested: true });
  assert.equal(attempts, 2, "manual requested retry must run");
  assert.equal(screen.tabs[1].nextPageFailed, false);
  assert.equal(screen.tabs[1].items.length, 15);
});

test("loadTab skips automatic failed append retries while keeping manual last-row Down retry", async () => {
  let attempts = 0;
  const { screen } = makeAllAndSourceScreen({
    fetchSourceItems: async (_source, _page, skip) => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error("temporary failure");
      }
      return { items: page(skip, 5), hasMore: false, nextSkip: skip + 5 };
    }
  });

  // First append fails and marks nextPageFailed.
  await screen.loadTab(1, { append: true });
  assert.equal(attempts, 1);
  assert.equal(screen.tabs[1].nextPageFailed, true);
  assert.equal(screen.tabs[0].hasMore, false);

  // Automatic append without retryFailed does not hit the network.
  await screen.loadTab(1, { append: true });
  assert.equal(attempts, 1);

  // Down from row 1 onto the last row is prefetch, not a manual retry.
  const focusedMid = {
    dataset: { navRow: "1", navCol: "0" },
    matches: () => false,
    classList: { contains: () => false }
  };
  screen.container.querySelector = (sel) => (sel === ".focusable.focused" ? focusedMid : null);
  await screen.onKeyDown({ keyCode: 40, preventDefault() {} });
  assert.equal(attempts, 1);

  // Manual Down while already on the last row retries and clears nextPageFailed.
  const focusedLast = {
    dataset: { navRow: "2", navCol: "0" },
    matches: () => false,
    classList: { contains: () => false }
  };
  screen.container.querySelector = (sel) => (sel === ".focusable.focused" ? focusedLast : null);
  await screen.onKeyDown({ keyCode: 40, preventDefault() {} });
  assert.equal(attempts, 2);
  assert.equal(screen.tabs[1].nextPageFailed, false);
  assert.equal(screen.tabs[1].items.length, 15);
});
