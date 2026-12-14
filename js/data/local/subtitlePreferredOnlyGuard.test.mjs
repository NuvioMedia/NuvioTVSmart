import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
globalThis.window ||= { addEventListener() {}, removeEventListener() {} };

const { PlayerSettingsStore, hasPreferredSubtitleLanguage } =
  await import("./playerSettingsStore.js");

test("show only preferred languages needs a preferred or secondary language", () => {
  assert.equal(
    hasPreferredSubtitleLanguage({ preferredLanguage: "off", secondaryPreferredLanguage: "off" }),
    false
  );
  assert.equal(
    hasPreferredSubtitleLanguage({ preferredLanguage: "off", secondaryPreferredLanguage: "it" }),
    true
  );

  const style = PlayerSettingsStore.get().subtitleStyle;
  PlayerSettingsStore.set({
    subtitleStyle: {
      ...style,
      preferredLanguage: "en",
      secondaryPreferredLanguage: "off",
      showOnlyPreferredLanguages: true
    }
  });
  assert.equal(PlayerSettingsStore.get().subtitleStyle.showOnlyPreferredLanguages, true);

  PlayerSettingsStore.set({
    subtitleStyle: { ...PlayerSettingsStore.get().subtitleStyle, preferredLanguage: "off" }
  });
  assert.equal(PlayerSettingsStore.get().subtitleStyle.showOnlyPreferredLanguages, false);
});
