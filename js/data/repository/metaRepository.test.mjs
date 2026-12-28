import assert from "node:assert/strict";
import { test } from "node:test";

if (!globalThis.localStorage) {
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key)
  };
}

const [{ metaRepository }, { MetaApi }, { addonRepository }] = await Promise.all([
  import("./metaRepository.js"),
  import("../remote/api/metaApi.js"),
  import("./addonRepository.js")
]);

test("the meta cache keeps only the most recently used entries", async (t) => {
  metaRepository.clearCache();
  const originalGetInstalledAddons = addonRepository.getInstalledAddons;
  const originalGetMeta = MetaApi.getMeta;
  addonRepository.getInstalledAddons = async () => [];
  MetaApi.getMeta = async (url) => ({
    meta: {
      id: String(url).split("/").at(-1).replace(".json", ""),
      type: "movie",
      name: "Test"
    }
  });
  t.after(() => {
    addonRepository.getInstalledAddons = originalGetInstalledAddons;
    MetaApi.getMeta = originalGetMeta;
    metaRepository.clearCache();
  });

  for (let index = 0; index < 201; index += 1) {
    const result = await metaRepository.getMeta(
      "https://example.test/addon",
      "movie",
      `tt${index}`
    );
    assert.equal(result.status, "success");
  }

  const cacheKey = (id) =>
    `${addonRepository.canonicalizeUrl("https://example.test/addon")}:movie:${id}`;
  assert.equal(metaRepository.metaCache.size, 200);
  assert.equal(metaRepository.metaCache.has(cacheKey("tt0")), false);
  assert.equal(metaRepository.metaCache.has(cacheKey("tt200")), true);
});

test("a series meta without episodes takes them from the next addon", async (t) => {
  metaRepository.clearCache();
  const saved = {
    getInstalledAddons: addonRepository.getInstalledAddons,
    resolveResourceRequestType: addonRepository.resolveResourceRequestType,
    getResourceIdPrefixes: addonRepository.getResourceIdPrefixes,
    getMeta: metaRepository.getMeta
  };
  addonRepository.getInstalledAddons = async () => [
    { baseUrl: "https://first.test" },
    { baseUrl: "https://second.test" }
  ];
  addonRepository.resolveResourceRequestType = () => "series";
  addonRepository.getResourceIdPrefixes = () => [];
  metaRepository.getMeta = async (baseUrl) =>
    baseUrl === "https://first.test"
      ? {
          status: "success",
          data: {
            id: "tt1",
            type: "series",
            name: "Show",
            poster: "first.jpg",
            description: "",
            videos: []
          }
        }
      : {
          status: "success",
          data: {
            id: "tt1",
            type: "series",
            name: "Other",
            description: "From second",
            videos: [{ id: "tt1:1:1", season: 1, episode: 1 }]
          }
        };
  t.after(() => {
    Object.assign(addonRepository, {
      getInstalledAddons: saved.getInstalledAddons,
      resolveResourceRequestType: saved.resolveResourceRequestType,
      getResourceIdPrefixes: saved.getResourceIdPrefixes
    });
    metaRepository.getMeta = saved.getMeta;
    metaRepository.clearCache();
  });

  const result = await metaRepository.getMetaFromAllAddons("series", "tt1");
  assert.equal(result.status, "success");
  assert.equal(result.data.name, "Show");
  assert.equal(result.data.poster, "first.jpg");
  assert.equal(result.data.description, "From second");
  assert.equal(result.data.videos.length, 1);
});

test("a failed lookup reports the addons it asked and why they failed", async (t) => {
  metaRepository.clearCache();
  t.mock.method(addonRepository, "getInstalledAddons", async () => [
    { baseUrl: "https://first.test", name: "First", displayName: "Renamed" },
    { baseUrl: "https://second.test", name: "Second" }
  ]);
  t.mock.method(addonRepository, "resolveResourceRequestType", () => "movie");
  t.mock.method(metaRepository, "getMeta", async (baseUrl) =>
    baseUrl === "https://first.test"
      ? { status: "error", message: "Meta not found", code: 404 }
      : { status: "error", message: "Request timed out", code: null }
  );
  const result = await metaRepository.getMetaFromAllAddons("movie", "tt1");
  assert.equal(result.code, 500);
  assert.deepEqual(result.attemptedAddonNames, ["Renamed", "Second"]);
  assert.deepEqual(result.failures, [{ addonName: "Second", detail: "Request timed out" }]);
});

test("the source addon check does not wait for a full lookup already in flight, nor answers it", async (t) => {
  metaRepository.clearCache();
  t.after(() => metaRepository.clearCache());
  t.mock.method(addonRepository, "getInstalledAddons", async () => [
    { baseUrl: "https://first.test", name: "First" },
    { baseUrl: "https://second.test", name: "Second" }
  ]);
  t.mock.method(addonRepository, "resolveResourceRequestType", () => "movie");
  let answer;
  const getMeta = t.mock.method(
    metaRepository,
    "getMeta",
    () => new Promise((resolve) => (answer = resolve))
  );
  const lookup = (source) => metaRepository.getMetaFromAllAddons("movie", "tt1", source);

  const sourced = lookup("https://first.test");
  const full = lookup();
  assert.equal((await sourced).status, "source-sufficient");
  assert.equal((await lookup("https://first.test")).status, "source-sufficient");
  assert.equal(getMeta.mock.callCount(), 1);
  answer({ status: "success", data: { id: "tt1", name: "Full" } });
  assert.equal((await full).data.name, "Full");
});
