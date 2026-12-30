import assert from "node:assert/strict";
import test from "node:test";

const values = new Map();
globalThis.localStorage = {
  getItem: (key) => (values.has(key) ? values.get(key) : null),
  setItem: (key, value) => values.set(key, String(value)),
  removeItem: (key) => values.delete(key),
  key: (index) => [...values.keys()][index] ?? null,
  get length() {
    return values.size;
  }
};

const { ProfileSettingsSyncService } = await import("./profileSettingsSyncService.js");
const { buildComparableFeaturesFromLocal } =
  await import("./profileSettingsSyncServiceHelpers-05-supported-feature-names.js");
const { LayoutPreferences } = await import("../../data/local/layoutPreferences.js");
const { PlayerSettingsStore } = await import("../../data/local/playerSettingsStore.js");

test("the Home signature carries the same settings as a full export", () => {
  const all = buildComparableFeaturesFromLocal("1");
  const signature = JSON.parse(ProfileSettingsSyncService.getHomeInputSignature("1"));
  const expected = {
    theme: all.theme_settings,
    layout: all.layout_settings,
    experience: all.experience_settings,
    trailer: all.trailer_settings,
    tmdb: all.tmdb_settings,
    mdblist: all.mdblist_settings,
    trakt: all.trakt_settings,
    streamBadges: all.stream_badge_settings
  };
  Object.entries(expected).forEach(([name, value]) => assert.ok(value, name));
  assert.deepEqual(signature, JSON.parse(JSON.stringify(expected)));
});

test("only settings Home renders from change its signature", () => {
  const before = ProfileSettingsSyncService.getHomeInputSignature("1");
  PlayerSettingsStore.set({ subtitleDelayMs: 250 }, { silentSync: true });
  assert.equal(ProfileSettingsSyncService.getHomeInputSignature("1"), before);
  const current = LayoutPreferences.get().focusedPosterBackdropExpandEnabled;
  LayoutPreferences.set({ focusedPosterBackdropExpandEnabled: !current }, { silentSync: true });
  assert.notEqual(ProfileSettingsSyncService.getHomeInputSignature("1"), before);
});
