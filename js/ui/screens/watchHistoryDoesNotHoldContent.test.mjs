import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

globalThis.document ??= { getElementById: () => ({ innerHTML: "", querySelector: () => null }) };

const tick = () => new Promise((resolve) => setImmediate(resolve));
const titles = [{ id: "tt1", type: "movie" }];

async function createScreen(files, factory, route, state) {
  let answer;
  const history = new Promise((resolve) => (answer = () => resolve(titles)));
  const calls = { content: 0, badges: 0, draws: 0 };
  // Anything a test does not name is a function that does nothing.
  const internals = new Proxy(
    {
      LayoutPreferences: { get: () => ({}) },
      SearchHistoryStore: { list: () => [] },
      Platform: { isBrowser: () => false },
      Router: { getCurrent: () => route.current },
      ScreenUtils: { show() {} },
      TmdbSettingsStore: { get: () => ({ language: "en" }) },
      TmdbMetadataService: {
        fetchEntityBrowse: async () => {
          calls.content += 1;
          return { header: {}, rails: [{ key: "a", items: titles }] };
        }
      },
      normalizeEntityId: (value) => value,
      catalogRepository: {
        getCatalog: async () => {
          calls.content += 1;
          return { status: "success", data: { items: titles, hasMore: false } };
        }
      },
      mergeCatalogPage: (_items, items) => ({ items, addedCount: 1, nextSkip: 1, hasMore: false }),
      getSidebarProfileState: async () => null,
      watchedItemsRepository: { getAll: () => history },
      watchedTitleStateRepository: { getTitleWatchedItems: async () => titles },
      buildWatchedTitleIdSet: (items) => new Set(items.map((item) => item.id))
    },
    { get: (target, key) => (key in target ? target[key] : () => {}) }
  );
  const screen = {};
  for (const [index, file] of files.entries()) {
    const source = (await readFile(new URL(file, import.meta.url), "utf8"))
      .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
      .replace(/^export /gm, "");
    Object.assign(
      screen,
      new Function("internals", `${source}\nreturn ${factory}0${index + 1}();`)(internals)
    );
  }
  Object.assign(screen, {
    watchedTitleIds: new Set(["other-profile"]),
    captureViewState() {},
    cancelActiveSearchRequests() {},
    render: () => (calls.draws += 1),
    requestRender: () => (calls.draws += 1),
    renderLoading() {},
    updateRenderedWatchedBadges: () => (calls.badges += 1),
    updateResultsView() {
      calls.badges += 1;
      this.watchedBadgesDirty = false;
    },
    ...state(calls)
  });
  return { screen, calls, answer };
}

const cases = [
  {
    name: "Search",
    current: "search",
    files: ["./search/searchScreenMethods-01-get-route-state-key.js"],
    factory: "createSearchScreenMethods",
    params: { query: "dune" },
    state: (calls) => ({
      hydrateFromRouteState() {
        this.mode = "search";
        this.query = "dune";
      },
      searchRows: async () => {
        calls.content += 1;
        return [{ items: titles }];
      }
    })
  },
  {
    name: "Discover",
    current: "discover",
    files: [
      "./search/discoverScreenMethods-01-clear-closing-picker.js",
      "./search/discoverScreenMethods-02-reload-items.js"
    ],
    factory: "createDiscoverScreenMethods",
    state: () => ({
      getSelectedCatalog: () => ({ catalogId: "top" }),
      loadCatalogsAndContent() {
        this.loading = false;
        return this.loadNextPage();
      }
    })
  },
  {
    name: "See All",
    current: "catalogSeeAll",
    files: ["./catalog/catalogSeeAllScreenMethods-01-get-route-state-key.js"],
    factory: "createCatalogSeeAllScreenMethods",
    params: { addonBaseUrl: "https://a", catalogId: "top", type: "movie" },
    state: () => ({})
  },
  {
    name: "TMDB page",
    current: "tmdbEntityBrowse",
    files: ["./tmdb/tmdbEntityBrowseScreenMethods-01-get-route-state-key.js"],
    factory: "createTmdbEntityBrowseScreenMethods",
    params: { entityId: 1 },
    state: () => ({})
  }
];

for (const { name, current, files, factory, params, state } of cases) {
  test(`${name}: a slow watch history only delays the badges`, async () => {
    const { screen, calls, answer } = await createScreen(files, factory, { current }, state);
    await screen.mount(params);
    await tick();
    assert.equal(calls.content, 1);
    assert.equal(screen.watchedTitleIds.size, 0);
    const before = calls.badges + calls.draws;
    answer();
    await tick();
    assert.equal(screen.watchedTitleIds.has("tt1"), true);
    assert.ok(calls.badges + calls.draws > before);
    assert.equal(calls.content, 1);
  });

  test(`${name}: a history that answers after leaving draws nothing`, async () => {
    const route = { current };
    const { screen, calls, answer } = await createScreen(files, factory, route, state);
    await screen.mount(params);
    await tick();
    const before = calls.badges + calls.draws;
    route.current = "home";
    screen.loadToken += 1;
    answer();
    await tick();
    assert.equal(calls.badges + calls.draws, before);
  });
}
