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
const { packProfileEnvelope, unpackProfileEnvelope } =
  await import("../storage/profileEnvelopePacking.js");
const { clearProfileLocalData } = await import("./profileLocalDataReset.js");

test("profile removal also edits a packed profile-scoped envelope", () => {
  store.clear();
  LocalStore.set(
    "collectionsState",
    packProfileEnvelope({
      __profileScoped: true,
      version: 1,
      profiles: { 1: { collections: [{ id: "main" }] }, 2: { collections: [{ id: "old" }] } }
    })
  );
  clearProfileLocalData("2");
  const stored = unpackProfileEnvelope(LocalStore.get("collectionsState", null));
  assert.deepEqual(Object.keys(stored.profiles), ["1"]);
  assert.equal(stored.profiles["1"].collections[0].id, "main");
});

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
