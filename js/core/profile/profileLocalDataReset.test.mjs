import assert from "node:assert/strict";
import test from "node:test";

const store = new Map();
globalThis.localStorage = {
  get length() {
    return store.size;
  },
  key: (index) => [...store.keys()][index] ?? null,
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key),
  clear: () => store.clear()
};

const { LocalStore } = await import("../storage/localStore.js");
const { clearProfileLocalData } = await import("./profileLocalDataReset.js");

test("profile removal clears premiere, badge and Continue Watching seed maps for that profile only", () => {
  store.clear();
  const values = { 1: { keep: "main" }, 2: { secret: "old" }, 3: { keep: "other" } };
  const keys = [
    "homeLibraryPremieres",
    "libraryBadgeIndex",
    "homeContinueWatchingNoNextUpSeeds",
    "homeContinueWatchingOlderSeedChecks"
  ];
  for (const key of keys) {
    LocalStore.set(key, values);
  }
  LocalStore.set("homeContinueWatchingEnrichmentCache", {
    "movie:tt1::": { title: "Shared metadata" }
  });
  clearProfileLocalData("2");
  for (const key of keys) {
    assert.deepEqual(LocalStore.get(key, null), { 1: values[1], 3: values[3] }, key);
  }
  assert.deepEqual(LocalStore.get("homeContinueWatchingEnrichmentCache", null), {
    "movie:tt1::": { title: "Shared metadata" }
  });
});
