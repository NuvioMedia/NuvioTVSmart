import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage ||= {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
globalThis.window ||= { addEventListener() {}, removeEventListener() {} };

const { MdbListSettingsStore } = await import("../local/mdbListSettingsStore.js");
const { mdbListRepository } = await import("./mdbListRepository.js");

test("MDBList ratings use the imdbId supplied by catalog mapping when the item id is kitsu:", async (t) => {
  const originalFetch = globalThis.fetch;
  const urls = [];
  MdbListSettingsStore.set({ enabled: true, apiKey: "test-key" }, { silentCredentialSync: true });
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    return {
      ok: true,
      json: async () => ({ ratings: [{ source: "imdb", value: 7.5 }] })
    };
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    MdbListSettingsStore.set({ enabled: false, apiKey: "" }, { silentCredentialSync: true });
  });

  const result = await mdbListRepository.getRatingsForMeta(
    { id: "kitsu:123", imdbId: "tt5550001", apiType: "series" },
    "kitsu:123",
    "series"
  );
  assert.equal(result?.ratings?.imdb, 7.5);
  assert.equal(urls.length, 1);
  assert.match(urls[0], /\/imdb\/show\/tt5550001\?/);
});

test("stored ratings answer at once, for the enabled services and the same key only", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const set = (partial) => MdbListSettingsStore.set(partial, { silentCredentialSync: true });
  set({ enabled: true, apiKey: "first" });
  const { mdbListRepository: writer } = await import("./mdbListRepository.js?writer");
  let requests = 0;
  t.mock.method(globalThis, "fetch", async () => {
    requests += 1;
    return {
      ok: true,
      json: async () => ({
        ratings: [
          { source: "imdb", value: 7.1 },
          { source: "tmdb", value: 66 }
        ]
      })
    };
  });
  const meta = { id: "tt7700001", type: "movie" };
  assert.equal(writer.getCachedRatingsForMeta(meta), null);
  await writer.getRatingsForMeta(meta);
  t.mock.timers.tick(2000);

  // A new start of the app reads what was stored.
  const { mdbListRepository: restarted } = await import("./mdbListRepository.js?restart");
  assert.equal(restarted.getCachedRatingsForMeta(meta).ratings.imdb, 7.1);
  set({ showImdb: false });
  const visible = restarted.getCachedRatingsForMeta(meta);
  assert.deepEqual([visible.ratings.imdb, visible.hasImdbRating], [null, false]);
  set({ showImdb: true, apiKey: "second" });
  assert.equal(restarted.getCachedRatingsForMeta(meta), null);
  set({ enabled: false, apiKey: "first" });
  assert.equal(restarted.getCachedRatingsForMeta(meta), null);
  assert.equal(requests, 1);

  const entries = JSON.parse(globalThis.localStorage.getItem("mdbListRatingsCache"));
  entries.forEach((entry) => (entry[1].expiresAtMs = 1));
  globalThis.localStorage.setItem("mdbListRatingsCache", JSON.stringify(entries));
  set({ enabled: true });
  const { mdbListRepository: later } = await import("./mdbListRepository.js?later");
  assert.equal(later.getCachedRatingsForMeta(meta), null, "old ratings are read again");
  set({ enabled: false, apiKey: "" });
});
