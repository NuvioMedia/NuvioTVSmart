import test from "node:test";
import assert from "node:assert/strict";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => (storage.has(String(key)) ? storage.get(String(key)) : null),
  setItem: (key, value) => storage.set(String(key), String(value)),
  removeItem: (key) => storage.delete(String(key))
};

const { PlayerSettingsStore } = await import("./playerSettingsStore.js");

test("read-only snapshots are frozen, reused between reads and refreshed after writes", () => {
  PlayerSettingsStore.replaceForProfile("1", PlayerSettingsStore.getDefaults(), {
    silentSync: true
  });

  const first = PlayerSettingsStore.getSnapshot();
  const second = PlayerSettingsStore.getSnapshot();
  assert.equal(first, second, "unchanged storage reuses the same frozen snapshot");
  assert.equal(Object.isFrozen(first), true);
  assert.equal(Object.isFrozen(first.subtitleStyle), true);
  assert.throws(() => {
    first.skipIntroEnabled = false;
  }, TypeError);
  assert.throws(() => {
    first.subtitleStyle.fontSize = 1;
  }, TypeError);

  // Once cached, repeated hot reads must not parse or clone the settings JSON.
  const realParse = JSON.parse;
  let parseCalls = 0;
  JSON.parse = (...args) => {
    parseCalls += 1;
    return realParse(...args);
  };
  try {
    for (let index = 0; index < 20; index += 1) {
      assert.equal(PlayerSettingsStore.getSnapshot(), first);
    }
  } finally {
    JSON.parse = realParse;
  }
  assert.equal(parseCalls, 0, "hot snapshot reads perform no JSON clone");

  // Mutating callers of the existing getter still receive independent copies.
  const mutable = PlayerSettingsStore.get();
  assert.equal(Object.isFrozen(mutable), false);
  mutable.subtitleStyle.fontSize = 999;
  const nextMutable = PlayerSettingsStore.get();
  assert.notEqual(nextMutable.subtitleStyle.fontSize, 999);

  // A write invalidates the cached snapshot and returns a fresh frozen view.
  PlayerSettingsStore.set({ skipIntroEnabled: false }, { silentSync: true, profileId: "1" });
  const updated = PlayerSettingsStore.getSnapshot();
  assert.notEqual(updated, first);
  assert.equal(updated.skipIntroEnabled, false);
  assert.equal(Object.isFrozen(updated), true);
});
