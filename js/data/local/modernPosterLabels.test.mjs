import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key)
};
globalThis.window ||= { addEventListener() {}, removeEventListener() {} };

const { LayoutPreferences, posterLabelsEnabledForLayout } = await import("./layoutPreferences.js");

test("Modern poster labels have their own toggle, off by default", () => {
  const prefs = LayoutPreferences.get();
  assert.equal(prefs.modernPosterLabelsEnabled, false);
  assert.equal(posterLabelsEnabledForLayout(prefs, "modern"), false);
  assert.equal(posterLabelsEnabledForLayout(prefs, "classic"), true);
  LayoutPreferences.set({ modernPosterLabelsEnabled: true, posterLabelsEnabled: false });
  const next = LayoutPreferences.get();
  assert.equal(posterLabelsEnabledForLayout(next, "modern"), true);
  assert.equal(posterLabelsEnabledForLayout(next, "grid"), false);
});
