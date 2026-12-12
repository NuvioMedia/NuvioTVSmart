import assert from "node:assert/strict";
import { test } from "node:test";

const storage = new Map();
const setCalls = [];
globalThis.localStorage = {
  get length() {
    return storage.size;
  },
  key: (index) => [...storage.keys()][index] ?? null,
  getItem: (key) => storage.get(String(key)) ?? null,
  setItem: (key, value) => {
    setCalls.push(String(key));
    storage.set(String(key), String(value));
  },
  removeItem: (key) => storage.delete(String(key))
};

storage.set(
  "continueWatchingPreferences",
  JSON.stringify({
    1: {
      version: 1,
      dismissedNextUpKeys: ["show-a|1|2", "show-b|3|4"]
    }
  })
);

const { ContinueWatchingPreferences } = await import("./continueWatchingPreferences.js");

test("a progress save with no matching dismissed key does not rewrite preferences", () => {
  const before = storage.get("continueWatchingPreferences");
  setCalls.length = 0;

  const result = ContinueWatchingPreferences.removeDismissedNextUpKeysForContent(
    "unrelated-show",
    "1"
  );

  assert.equal(setCalls.length, 0, "no storage write may happen for a no-op cleanup");
  assert.equal(storage.get("continueWatchingPreferences"), before);
  // Reads normalize legacy "contentId|season|episode" keys in memory only.
  assert.deepEqual(result.dismissedNextUpKeys, ["show-a", "show-b"]);
});

test("a matching dismissed key is still removed and persisted", () => {
  setCalls.length = 0;

  const result = ContinueWatchingPreferences.removeDismissedNextUpKeysForContent("show-a", "1");

  assert.ok(setCalls.includes("continueWatchingPreferences"));
  assert.deepEqual(result.dismissedNextUpKeys, ["show-b"]);
  assert.deepEqual(
    JSON.parse(storage.get("continueWatchingPreferences"))["1"].dismissedNextUpKeys,
    ["show-b"]
  );
});
