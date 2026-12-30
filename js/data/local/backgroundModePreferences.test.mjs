import assert from "node:assert/strict";
import test from "node:test";

const values = new Map();
globalThis.localStorage = {
  getItem: (key) => (values.has(key) ? values.get(key) : null),
  setItem: (key, value) => values.set(key, String(value)),
  removeItem: (key) => values.delete(key)
};
const { LayoutPreferences } = await import("./layoutPreferences.js");
const { layout_settings: sync } =
  await import("../../core/profile/profileSettingsSyncFeature-layout-settings.js");

test("the background modes are separate per page and per profile and sync with Android's keys", () => {
  // A profile starts as a copy of the first one, so both exist before the change.
  assert.equal(LayoutPreferences.getForProfile("1").homeBackgroundMode, "NORMAL");
  LayoutPreferences.setForProfile("2", {});
  LayoutPreferences.setForProfile("1", {
    homeBackgroundMode: "CINEMATIC",
    detailBackgroundMode: "DOMINANT_COLOR"
  });
  assert.equal(LayoutPreferences.getForProfile("2").homeBackgroundMode, "NORMAL");
  const exported = sync.export("1");
  assert.equal(exported.home_background_mode, "CINEMATIC");
  assert.equal(exported.detail_background_mode, "DOMINANT_COLOR");
  assert.equal(sync.project(exported).home_background_mode, "CINEMATIC");
  sync.import("2", { home_background_mode: "DOMINANT_COLOR", detail_background_mode: "FUTURE" });
  assert.equal(LayoutPreferences.getForProfile("2").homeBackgroundMode, "DOMINANT_COLOR");
  assert.equal(LayoutPreferences.getForProfile("2").detailBackgroundMode, "NORMAL");
});
