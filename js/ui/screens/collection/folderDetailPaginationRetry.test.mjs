import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const page = (start, count) =>
  Array.from({ length: count }, (_, index) => ({ id: `t${start + index}`, type: "movie" }));

async function load(file, factory, internals, scope = {}) {
  const source = (await readFile(new URL(file, import.meta.url), "utf8"))
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");
  return new Function("internals", ...Object.keys(scope), `${source}\nreturn ${factory}();`)(
    internals,
    ...Object.values(scope)
  );
}

async function setup(failures, { layoutMode = "modern", sources = 1 } = {}) {
  const requests = [];
  const internals = {
    Router: { getCurrent: () => "folderDetail" },
    ScreenUtils: {},
    HomeScreen: { teardownModernTrackScrollPagination() {} },
    LayoutPreferences: { get: () => ({}) },
    roundRobinMerge: (lists) => lists.flat(),
    isBackEvent: () => false,
    fetchSourceItems: async (source, _page, skip) => {
      requests.push(source.id);
      if (failures.has(source.id)) {
        throw new Error("boom");
      }
      return { items: page(skip, 5), hasMore: true, nextSkip: skip + 5 };
    }
  };
  const methods = await Promise.all([
    load(
      "./folderDetailScreenMethods-01-get-route-state-key.js",
      "createFolderDetailScreenMethods01",
      internals
    ),
    load(
      "./folderDetailScreenMethods-02-load-tab.js",
      "createFolderDetailScreenMethods02",
      internals
    ),
    load(
      "./folderDetailScreenMethods-03-render.js",
      "createFolderDetailScreenMethods03",
      internals,
      {
        HOME_ROW_PARKED_CLASS: "parked"
      }
    ),
    load(
      "./folderDetailScreenMethods-04-load-more-follow-layout-row.js",
      "createFolderDetailScreenMethods04",
      internals
    ),
    load(
      "./folderDetailScreenMethods-05-on-key-down.js",
      "createFolderDetailScreenMethods05",
      internals
    )
  ]);
  const sourceTabs = Array.from({ length: sources }, (_, index) => ({
    key: `s${index}`,
    source: { id: `s${index}` },
    items: page(index * 100, 10),
    hasMore: true,
    nextSkip: index * 100 + 10,
    page: 1,
    loading: false,
    error: ""
  }));
  const screen = Object.assign({}, ...methods, {
    folderLoadToken: 1,
    layoutMode,
    selectedTabIndex: 0,
    tabs: [{ key: "all", isAllTab: true, items: [], hasMore: true }, ...sourceTabs],
    rows: [{ homeCatalogKey: "row", folderTabIndex: 1, result: { data: {} } }],
    _trackPaginationInFlight: new Set(),
    _trackPaginationFailed: new Set(),
    appendFollowLayoutCards: () => false,
    render() {},
    scheduleRender() {},
    refreshWatchedTitleIds: async () => {}
  });
  return { screen, requests };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("a Modern row asks for a failed page again only after leaving its end", async () => {
  const { screen, requests } = await setup(new Set(["s0"]));
  let onScroll;
  const track = {
    dataset: { trackRowKey: "row" },
    closest: () => null,
    querySelectorAll: () => [],
    addEventListener: (_type, handler) => (onScroll = handler),
    scrollWidth: 5000,
    clientWidth: 1000,
    scrollLeft: 4000
  };
  screen.useHomeFollowLayout = true;
  screen.container = { querySelectorAll: () => [track] };
  const scrollTo = async (left) => {
    track.scrollLeft = left;
    onScroll();
    await settle();
  };

  screen.setupModernTrackScrollPagination();
  await settle();
  await scrollTo(3900);
  await scrollTo(4000);
  assert.equal(requests.length, 1);

  await scrollTo(0);
  await scrollTo(4000);
  await scrollTo(3900);
  assert.equal(requests.length, 2);
});

test("Load More on a Classic row asks for a failed page again", async () => {
  const failures = new Set(["s0"]);
  const { screen, requests } = await setup(failures, { layoutMode: "classic" });
  await screen.loadMoreFollowLayoutRow("row", {}, { requested: true });
  failures.clear();
  await screen.loadMoreFollowLayoutRow("row", {}, { requested: true });
  assert.equal(requests.length, 2);
  assert.equal(screen.tabs[1].items.length, 15);
});

test("Down in the grid skips the source whose next page failed, also after Back", async () => {
  const { screen, requests } = await setup(new Set(["s0"]), { sources: 2 });
  const focused = { dataset: { navRow: "0", navCol: "0" }, matches: () => false };
  screen.container = { querySelector: () => focused };
  screen.navModel = { rows: [[focused]] };
  const pressDown = async () => {
    screen.renderedGridCards = screen.tabs[0].items;
    await screen.onKeyDown({ keyCode: 40 });
  };

  screen.rebuildAllTab();
  await pressDown();
  assert.deepEqual(requests, ["s0", "s1"]);
  assert.deepEqual([screen.tabs[1].items.length, screen.tabs[1].error], [10, ""]);
  assert.equal(screen.tabs[0].hasMore, true);

  await pressDown();
  assert.deepEqual(requests, ["s0", "s1", "s1"]);

  const params = { collectionId: "c", folderId: "f" };
  const snapshot = { params, tabs: screen.tabs.map((tab) => ({ ...tab })) };
  screen.tabs = screen.tabs.map((tab) => ({ ...tab, nextPageFailed: undefined }));
  assert.equal(screen.hydrateFromRouteState(snapshot, params), true);
  screen.tabs[2].hasMore = false;
  screen.rebuildAllTab();
  assert.equal(screen.tabs[0].hasMore, false);
  await pressDown();
  screen.selectedTabIndex = 1;
  screen.renderedGridCards = screen.tabs[1].items;
  await screen.onKeyDown({ keyCode: 40 });
  assert.equal(requests.length, 3);
});
