import assert from "node:assert/strict";
import test from "node:test";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.HTMLElement = class HTMLElement {};
const classList = { add() {}, remove() {}, toggle: () => false, contains: () => false };
globalThis.document = {
  documentElement: { dataset: {}, style: { setProperty() {} }, classList },
  body: { classList: { ...classList, contains: (name) => name === "performance-constrained" } },
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {}
};
globalThis.window = { addEventListener() {}, removeEventListener() {} };

const { Router } = await import("../../navigation/routerState.js");
const { catalogRepository } = await import("../../../data/repository/catalogRepository.js");
const { CatalogSeeAllScreen } = await import("./catalogSeeAllScreen.js");
const { DiscoverScreen } = await import("../search/discoverScreen.js");

const items = (start, count) =>
  Array.from({ length: count }, (_, index) => ({ id: `tt${start + index}`, type: "movie" }));

const cases = [
  {
    name: "See All",
    route: "catalogSeeAll",
    screen: CatalogSeeAllScreen,
    windowSize: 48,
    state: { params: { addonBaseUrl: "a", catalogId: "top", type: "movie" } }
  },
  {
    name: "Discover",
    route: "discover",
    screen: DiscoverScreen,
    windowSize: 40,
    state: { getSelectedCatalog: () => ({ type: "movie" }), getContentScroller: () => shell }
  }
];
let shell;

// The grid only accepts appended markup: replacing it has no fake to land on and fails the test.
function createScreen({ screen, state, windowSize }, remaining) {
  const appended = [];
  let count = windowSize;
  shell = Object.assign(new HTMLElement(), { scrollTop: 0, clientHeight: 0 });
  Object.defineProperty(shell, "scrollHeight", { get: () => remaining(count) });
  const grid = {
    querySelectorAll: () => ({ length: count }),
    insertAdjacentHTML(position, html) {
      assert.equal(position, "beforeend");
      const indices = Array.from(html.matchAll(/data-item-index="(\d+)"/g), (match) => +match[1]);
      appended.push(...indices);
      count += indices.length;
    }
  };
  const nodes = { ".seeall-grid": grid, "#discoverGridMount": grid, ".seeall-shell": shell };
  const loadingMount = { innerHTML: "stale" };
  const fullRender = () => assert.fail("the grid was rebuilt");
  return {
    appended,
    loadingMount,
    instance: {
      ...screen,
      ...state,
      items: items(0, windowSize),
      renderedItemsLimit: windowSize,
      nextSkip: windowSize,
      hasMore: true,
      loading: false,
      loadToken: 1,
      container: {
        querySelector: (selector) =>
          nodes[selector] || (/loading/i.test(selector) ? loadingMount : null),
        querySelectorAll: () => []
      },
      refreshWatchedTitleIds: async () => {},
      scheduleDiscoverPosterHydration() {},
      render: fullRender,
      requestRender: fullRender,
      updateRenderedDiscoverResults: fullRender
    }
  };
}

for (const entry of cases) {
  const { name, route, windowSize } = entry;

  test(`${name} adds only the next window of cards`, () => {
    const { instance, appended, loadingMount } = createScreen(entry, () => 5000);
    instance.items = items(0, 300);
    assert.equal(instance.maybeExpandRenderedItems(windowSize - 1), true);
    const append = instance.appendRenderedCards || instance.appendRenderedDiscoverCards;
    assert.equal(append.call(instance), true);
    assert.deepEqual(
      appended,
      Array.from({ length: windowSize }, (_, index) => windowSize + index)
    );
    assert.equal(instance.pendingRestoreFocus, false);
    assert.equal(loadingMount.innerHTML, "");
  });

  test(`${name} shows a page that arrives while the last row is focused`, async (t) => {
    t.mock.method(catalogRepository, "getCatalog", async ({ skip }) => ({
      status: "success",
      data: { items: items(skip, 100), nextSkip: skip + 100, hasMore: true }
    }));
    Router.getCurrent = () => route;
    const { instance, appended } = createScreen(entry, (count) => (count > windowSize ? 5000 : 0));
    await instance.loadNextPage({ preserveViewport: true });
    assert.equal(appended[0], windowSize);
    assert.equal(appended.length, windowSize);
  });
}
