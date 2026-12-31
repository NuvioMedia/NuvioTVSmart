import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

// Issue #2863: a Home refresh while the next page of a row was loading left the
// row marked as loading, so it never showed another title.

const source = await readFile(
  new URL("./homeScreenMethods-29-setup-modern-track-scroll-pagination.js", import.meta.url),
  "utf8"
);
const flush = () => new Promise((resolve) => setImmediate(resolve));
const page = (start, count = 50) =>
  Array.from({ length: count }, (_, index) => ({ id: `tt${start + index}` }));

function createHome() {
  const requests = [];
  const timers = [];
  let cardCount = 50;
  const track = {
    isConnected: true,
    dataset: { trackRowKey: "row" },
    querySelectorAll: () => Array.from({ length: cardCount }, () => ({ offsetWidth: 200 })),
    appendChild: ({ count }) => (cardCount += count),
    addEventListener() {},
    removeEventListener() {}
  };
  const context = vm.createContext({
    console: { warn() {} },
    posterLabelsEnabledForLayout: () => true,
    registerHomeDomNodes() {},
    setTimeout: (callback) => timers.push(callback),
    clearTimeout: (id) => (timers[id - 1] = null),
    document: {
      createRange: () => ({
        createContextualFragment: (markup) => ({ count: markup.length, querySelectorAll: () => [] })
      })
    },
    internals: {
      Router: { getCurrent: () => "home" },
      LayoutPreferences: { get: () => ({}) },
      buildModernRowKey: () => "row",
      createPosterCardMarkup: () => "x",
      catalogRepository: {
        getCatalog: ({ skip }) =>
          new Promise((resolve, reject) => requests.push({ skip, resolve, reject }))
      },
      MODERN_HOME_CONSTANTS: {},
      HOME_MAX_ITEMS_PER_ROW_DEFAULT: 25
    }
  });
  vm.runInContext(source.replace(/^import [^;]+;/gm, "").replace(/^export /gm, ""), context);
  const freshRow = () => ({
    result: { status: "success", data: { items: page(0), hasMore: true, nextSkip: 50 } }
  });
  const screen = {
    ...vm.runInContext("createHomeScreenMethods29()", context),
    homeLoadToken: 1,
    layoutMode: "modern",
    container: { querySelectorAll: () => [track] },
    rows: [freshRow()],
    navModel: { rows: [] },
    getNavigationRowSection: () => ({ querySelector: () => track }),
    invalidateNavigationModel() {},
    buildNavigationModel() {},
    scheduleAppendedHomeCardHydration() {}
  };
  screen.setupModernTrackScrollPagination();
  const runTimers = () => {
    while (timers.some(Boolean)) {
      timers.splice(0).forEach((callback) => callback?.());
    }
  };
  return {
    screen,
    requests,
    cardCount: () => cardCount,
    requestAhead() {
      screen._trackScrollHandlers.get(track).requestAhead();
      runTimers();
    },
    refresh({ rebind }) {
      screen.homeLoadToken += 1;
      screen.rows = [freshRow()];
      if (rebind) screen.setupModernTrackScrollPagination();
    },
    async settle(request, outcome = {}) {
      if (outcome.error) request.reject(outcome.error);
      else
        request.resolve({
          status: "success",
          data: { items: page(request.skip), hasMore: true, nextSkip: request.skip + 50 }
        });
      await flush();
      runTimers();
    }
  };
}

for (const rebind of [true, false]) {
  test(`a page that lands after a refresh still reaches the row (handler ${rebind ? "replaced" : "kept"})`, async () => {
    const home = createHome();
    home.requestAhead();
    home.refresh({ rebind });
    await home.settle(home.requests[0]);
    assert.equal(home.requests.length, 2, "the refreshed row asks for the page again");
    assert.equal(home.requests[1].skip, 50);
    await home.settle(home.requests[1]);
    assert.equal(home.cardCount(), 75);
    home.requestAhead();
    assert.equal(home.cardCount(), 100, "titles already loaded are appended");
    assert.equal(home.requests.length, 2);
  });
}

test("a page that fails after a refresh is asked for once more, then the row stays usable", async () => {
  const home = createHome();
  home.requestAhead();
  home.refresh({ rebind: true });
  await home.settle(home.requests[0], { error: new Error("offline") });
  await home.settle(home.requests[1], { error: new Error("offline") });
  assert.equal(home.requests.length, 2, "no retry loop");
  home.requestAhead();
  assert.equal(home.requests.length, 3);
});

test("a request from before Home was left does not release the one started after the return", async () => {
  const home = createHome();
  home.requestAhead();
  home.screen._trackPaginationInFlight = null; // cleanup()
  home.refresh({ rebind: true });
  home.requestAhead();
  assert.equal(home.requests.length, 2);
  await home.settle(home.requests[0]);
  assert.equal(home.requests.length, 2, "the current request still owns the row");
  await home.settle(home.requests[1]);
  assert.equal(home.cardCount(), 75);
});
