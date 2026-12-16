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
