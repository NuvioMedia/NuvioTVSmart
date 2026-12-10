import test from "node:test";
import assert from "node:assert/strict";

const memoryStorage = new Map();
globalThis.localStorage = {
  getItem(key) {
    return memoryStorage.has(key) ? memoryStorage.get(key) : null;
  },
  setItem(key, value) {
    memoryStorage.set(String(key), String(value));
  },
  removeItem(key) {
    memoryStorage.delete(String(key));
  },
  clear() {
    memoryStorage.clear();
  }
};

const { ContinueWatchingPreferences } = await import("./continueWatchingPreferences.js");

test("ContinueWatchingPreferences normalizes legacy contentId|season|episode dismissed Next Up keys (Android parity)", () => {
  memoryStorage.clear();

  // Simulate legacy keys synced from older Android builds
  memoryStorage.set(
    "continueWatchingPreferences",
    JSON.stringify({
      1: {
        version: 1,
        dismissedNextUpKeys: ["tt8174330|2|6", "tt8174330", " tt34675596 | 1 | 3 "]
      }
    })
  );

  assert.deepEqual(ContinueWatchingPreferences.getDismissedNextUpKeys("1"), [
    "tt8174330",
    "tt34675596"
  ]);

  ContinueWatchingPreferences.addDismissedNextUpKey("tt1234567|1|1", "1");
  assert.deepEqual(ContinueWatchingPreferences.getDismissedNextUpKeys("1"), [
    "tt1234567",
    "tt8174330",
    "tt34675596"
  ]);

  ContinueWatchingPreferences.replaceDismissedNextUpKeys(["tt9999999|3|1", "tt9999999|3|2"], "1", {
    silentSync: true
  });
  assert.deepEqual(ContinueWatchingPreferences.getDismissedNextUpKeys("1"), ["tt9999999"]);

  ContinueWatchingPreferences.removeDismissedNextUpKeysForContent("tt9999999|3|1", "1");
  assert.deepEqual(ContinueWatchingPreferences.getDismissedNextUpKeys("1"), []);
});
