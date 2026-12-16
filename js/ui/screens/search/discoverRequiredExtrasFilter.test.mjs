import test from "node:test";
import assert from "node:assert/strict";

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(String(key), String(value));
    },
    removeItem(key) {
      map.delete(String(key));
    },
    clear() {
      map.clear();
    }
  };
}

if (!globalThis.localStorage) {
  globalThis.localStorage = createMemoryStorage();
}
if (!globalThis.window) {
  globalThis.window = {
    location: { protocol: "http:", hostname: "127.0.0.1", port: "3000" },
    addEventListener() {},
    removeEventListener() {}
  };
}
if (!globalThis.document) {
  globalThis.document = {
    documentElement: { style: { setProperty() {} } },
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null
  };
}

const { DiscoverScreen } = await import("./discoverScreen.js");
const { addonRepository } = await import("../../../data/repository/addonRepository.js");

test("DiscoverScreen.loadCatalogsAndContent skips catalogs requiring unsupported extras while keeping browsable ones", async () => {
  const origGetInstalledAddons = addonRepository.getInstalledAddons;
  const origUpdateCatalogOptions = DiscoverScreen.updateCatalogOptions;
  const origReloadItems = DiscoverScreen.reloadItems;
  const origCatalogs = DiscoverScreen.catalogs;
  const origLoadToken = DiscoverScreen.loadToken;

  addonRepository.getInstalledAddons = async () => [
    {
      id: "aiom",
      name: "AIOMetadata",
      displayName: "AIOMetadata",
      baseUrl: "https://example.invalid/aiom",
      catalogs: [
        {
          id: "search.movie",
          apiType: "movie",
          name: "Search Movies",
          extra: [{ name: "search", isRequired: true }]
        },
        {
          id: "calendar-videos",
          apiType: "series",
          name: "Calendar",
          extra: [{ name: "calendarVideosIds", isRequired: true }]
        },
        {
          id: "aiom.similar",
          apiType: "movie",
          name: "Similar Movies",
          extra: [{ name: "similar", isRequired: true }]
        },
        {
          id: "tmdb.top",
          apiType: "movie",
          name: "Popular Movies",
          extra: [
            { name: "genre", isRequired: true, options: ["Action", "Comedy"] },
            { name: "skip", isRequired: false }
          ]
        },
        {
          id: "tmdb.trending",
          apiType: "series",
          name: "Trending Series",
          extra: [
            { name: "search", isRequired: false },
            { name: "skip", isRequired: true }
          ]
        },
        {
          id: "plain.list",
          apiType: "movie",
          name: "Plain List",
          extra: []
        }
      ]
    }
  ];
  DiscoverScreen.updateCatalogOptions = () => {};
  DiscoverScreen.reloadItems = async () => {};
  DiscoverScreen.loadToken = 1;

  try {
    await DiscoverScreen.loadCatalogsAndContent();
    const loadedIds = DiscoverScreen.catalogs.map((entry) => `${entry.type}:${entry.catalogId}`);
    assert.deepEqual(loadedIds, ["movie:tmdb.top", "series:tmdb.trending", "movie:plain.list"]);
  } finally {
    addonRepository.getInstalledAddons = origGetInstalledAddons;
    DiscoverScreen.updateCatalogOptions = origUpdateCatalogOptions;
    DiscoverScreen.reloadItems = origReloadItems;
    DiscoverScreen.catalogs = origCatalogs;
    DiscoverScreen.loadToken = origLoadToken;
  }
});

test("Discover scrolls only the open picker when the focused option leaves its viewport", (t) => {
  const previous = globalThis.HTMLElement;
  globalThis.HTMLElement = class {};
  t.after(() => {
    if (previous === undefined) delete globalThis.HTMLElement;
    else globalThis.HTMLElement = previous;
  });
  const option = Object.assign(new HTMLElement(), { offsetTop: 240, offsetHeight: 80 });
  const menu = Object.assign(new HTMLElement(), {
    style: {},
    scrollTop: 0,
    clientHeight: 240,
    scrollHeight: 640,
    querySelector: () => option
  });
  const container = { scrollTop: 37, querySelector: () => menu };
  const sync = () => DiscoverScreen.syncOpenPickerScroll.call({ container });
  sync();
  assert.equal(menu.scrollTop, 80);
  option.offsetTop = 160;
  sync();
  assert.equal(menu.scrollTop, 80);
  option.offsetTop = 0;
  sync();
  assert.equal(menu.scrollTop, 0);
  assert.equal(container.scrollTop, 37);
});
