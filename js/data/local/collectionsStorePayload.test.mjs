import assert from "node:assert/strict";
import { test } from "node:test";

globalThis.indexedDB = undefined;
globalThis.localStorage = (() => {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
    key: (index) => [...store.keys()][index],
    get length() {
      return store.size;
    }
  };
})();

const { CollectionsStore } = await import("./collectionsStore.js");
const { isPackedProfileEnvelope, unpackProfileEnvelope } =
  await import("../../core/storage/profileEnvelopePacking.js");

const ADDON_SOURCE = {
  provider: "addon",
  addonId: "https://aiostreams.example/abcdef/manifest.json",
  addonBaseUrl: "https://aiostreams.example/abcdef/manifest.json",
  addonName: "AIOStreams",
  type: "movie",
  catalogId: "filmin",
  catalogName: "Filmin",
  title: "Filmin"
};

const TMDB_SOURCE = {
  provider: "tmdb",
  tmdbSourceType: "DISCOVER",
  title: "Discover",
  tmdbId: null,
  mediaType: "MOVIE",
  sortBy: "popularity.desc",
  filters: {}
};

function collectionsWithSources() {
  return [
    {
      id: "c1",
      title: "Platforms",
      folders: [
        { id: "f1", title: "Filmin", sources: [ADDON_SOURCE] },
        { id: "f2", title: "Discover", sources: [TMDB_SOURCE] }
      ]
    }
  ];
}

test("stored collections keep one copy of the folder sources, deflated", () => {
  CollectionsStore.replace(collectionsWithSources());
  const raw = globalThis.localStorage.getItem("collectionsState");
  const packed = JSON.parse(raw);
  assert.equal(
    isPackedProfileEnvelope(packed),
    true,
    "the shared TV storage keeps the packed form"
  );
  const stored = unpackProfileEnvelope(packed);
  const folder = stored.profiles["1"].collections[0].folders[0];
  assert.equal(folder.sources.length, 1);
  assert.equal(folder.catalogSources, undefined);
  assert.equal(CollectionsStore.getForProfile("1")[0].title, "Platforms");
  assert.equal(CollectionsStore.getForProfile("1")[0].folders[0].sources[0].catalogId, "filmin");
});

test("a missing profile reads empty instead of inheriting the primary collections", () => {
  CollectionsStore.replace(collectionsWithSources());
  assert.deepEqual(CollectionsStore.getForProfile("2"), []);
  assert.equal(CollectionsStore.getForProfile("1").length, 1);
  const stored = unpackProfileEnvelope(
    JSON.parse(globalThis.localStorage.getItem("collectionsState"))
  );
  assert.equal(Object.prototype.hasOwnProperty.call(stored.profiles, "2"), false);
});

test("a legacy plain envelope is repacked on the first read", () => {
  globalThis.localStorage.setItem(
    "collectionsState",
    JSON.stringify({
      __profileScoped: true,
      version: 1,
      profiles: { 1: { collections: collectionsWithSources() } }
    })
  );
  assert.equal(CollectionsStore.getForProfile("1")[0].title, "Platforms");
  const stored = JSON.parse(globalThis.localStorage.getItem("collectionsState"));
  assert.equal(isPackedProfileEnvelope(stored), true);
});

test("the payload leaving the device still carries catalogSources", () => {
  CollectionsStore.replace(collectionsWithSources());
  const payload = CollectionsStore.exportCurrentProfilePayload();
  assert.equal(payload[0].folders[0].catalogSources.length, 1);
  assert.equal(payload[0].folders[0].catalogSources[0].catalogId, "filmin");
  assert.equal(payload[0].folders[1].catalogSources.length, 0);
  assert.equal(CollectionsStore.importFromJson(JSON.stringify(payload)).length, 1);
});
