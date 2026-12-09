import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

// Mirrors Tizen: the whole origin shares a small Web Storage area and setItem
// throws once the next value does not fit.
function makeQuotaStorage(maxChars) {
  const store = new Map();
  const used = () => [...store.values()].reduce((total, value) => total + String(value).length, 0);
  return {
    getItem: (key) => (store.has(String(key)) ? store.get(String(key)) : null),
    setItem: (key, value) => {
      const next = String(value);
      const previous = store.has(String(key)) ? store.get(String(key)).length : 0;
      if (used() - previous + next.length > maxChars) {
        const error = new Error(
          "Failed to execute 'setItem' on 'Storage': Setting the value exceeded the quota."
        );
        error.name = "QuotaExceededError";
        throw error;
      }
      store.set(String(key), next);
    },
    removeItem: (key) => store.delete(String(key)),
    clear: () => store.clear(),
    key: (index) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    }
  };
}

globalThis.indexedDB = undefined;
globalThis.localStorage = makeQuotaStorage(120);

const { LocalStore } = await import("./localStore.js");

beforeEach(() => {
  globalThis.localStorage.clear();
});

test("a durable write evicts the largest rebuildable payload instead of failing", () => {
  const storage = globalThis.localStorage;
  storage.setItem("addonManifestCacheV2", "m".repeat(80));
  storage.setItem("streamLinkCache", "s".repeat(30));

  LocalStore.set("collectionsState", "c".repeat(60));

  assert.equal(storage.getItem("collectionsState"), JSON.stringify("c".repeat(60)));
  assert.equal(storage.getItem("addonManifestCacheV2"), null);
  assert.equal(storage.getItem("streamLinkCache"), "s".repeat(30));
});

test("a durable write still fails when no rebuildable payload is stored", () => {
  const storage = globalThis.localStorage;
  const originalError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args);
  try {
    LocalStore.set("collectionsState", "c".repeat(200));
  } finally {
    console.error = originalError;
  }

  assert.equal(storage.getItem("collectionsState"), null);
  assert.equal(logged.length, 1);
  assert.match(String(logged[0][0]), /LocalStore set error/);
});
