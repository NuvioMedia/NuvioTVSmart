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
    documentElement: { dataset: {}, style: { setProperty() {} } },
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null
  };
}

const { catalogRepository } = await import("../../data/repository/catalogRepository.js");
const { addonRepository } = await import("../../data/repository/addonRepository.js");
const { LayoutPreferences } = await import("../../data/local/layoutPreferences.js");
const { filterReleasedItems, isUnreleased } = await import("./releaseInfoUtils.js");
const { fetchSourceItems, mapTraktEntity } =
  await import("../../ui/screens/collection/folderDetailScreenHelpers-04-map-trakt-entity.js");

test("CatalogRepository.mapMeta preserves meta.released so isUnreleased catches future dates in the current year", () => {
  const mapped = catalogRepository.mapMeta({
    id: "tt1234567",
    name: "Future Show",
    type: "series",
    releaseInfo: "2026-2027",
    released: "2026-12-25T00:00:00.000Z"
  });

  assert.equal(mapped.released, "2026-12-25T00:00:00.000Z");
  const nowMs = Date.parse("2026-12-10T12:00:00.000Z");
  assert.equal(isUnreleased(mapped, nowMs, 2026), true);
  assert.equal(filterReleasedItems([mapped], nowMs, 2026).length, 0);
});

test("mapTraktEntity preserves exact released / first_aired timestamp", () => {
  const futureMovie = mapTraktEntity(
    {
      title: "Upcoming Film",
      year: 2099,
      released: "2099-11-15",
      ids: { imdb: "tt9990001" }
    },
    "movie"
  );
  const futureShow = mapTraktEntity(
    {
      title: "Upcoming Series",
      year: 2099,
      first_aired: "2099-10-01T00:00:00.000Z",
      ids: { imdb: "tt9990002" }
    },
    "show"
  );

  assert.equal(futureMovie.released, "2099-11-15");
  assert.equal(futureShow.released, "2099-10-01T00:00:00.000Z");
});

test("fetchSourceItems filters unreleased items when hideUnreleasedContent is enabled and keeps them when disabled", async () => {
  const origGetInstalledAddons = addonRepository.getInstalledAddons;
  const origGetCatalog = catalogRepository.getCatalog;
  const origHide = LayoutPreferences.get().hideUnreleasedContent;

  const sampleItems = [
    {
      id: "tt0000001",
      type: "series",
      name: "Released Classic",
      releaseInfo: "2020",
      released: "2020-05-01T00:00:00.000Z"
    },
    {
      id: "tt0000002",
      type: "series",
      name: "Future Year Anime",
      releaseInfo: "2099",
      released: "2099-04-01T00:00:00.000Z"
    },
    {
      id: "tt0000003",
      type: "series",
      name: "Same Year Future Date",
      releaseInfo: String(new Date().getFullYear()),
      released: "2099-12-25T00:00:00.000Z"
    }
  ];

  addonRepository.getInstalledAddons = async () => [
    {
      id: "aiom",
      name: "AIOMetadata",
      baseUrl: "https://example.invalid/aiom",
      catalogs: [
        { id: "mal.upcoming", apiType: "series", name: "Upcoming", extra: [{ name: "skip" }] }
      ]
    }
  ];
  catalogRepository.getCatalog = async () => ({
    status: "success",
    data: {
      items: sampleItems,
      hasMore: true,
      supportsSkip: true,
      skipStep: 20,
      nextSkip: 20
    }
  });

  try {
    LayoutPreferences.set({ hideUnreleasedContent: true });
    const hiddenResult = await fetchSourceItems(
      { provider: "addon", addonId: "aiom", catalogId: "mal.upcoming", type: "series" },
      1,
      0
    );
    assert.deepEqual(
      hiddenResult.items.map((item) => item.id),
      ["tt0000001"]
    );
    assert.equal(hiddenResult.nextSkip, 20);

    LayoutPreferences.set({ hideUnreleasedContent: false });
    const visibleResult = await fetchSourceItems(
      { provider: "addon", addonId: "aiom", catalogId: "mal.upcoming", type: "series" },
      1,
      0
    );
    assert.deepEqual(
      visibleResult.items.map((item) => item.id),
      ["tt0000001", "tt0000002", "tt0000003"]
    );
  } finally {
    addonRepository.getInstalledAddons = origGetInstalledAddons;
    catalogRepository.getCatalog = origGetCatalog;
    LayoutPreferences.set({ hideUnreleasedContent: origHide });
  }
});
